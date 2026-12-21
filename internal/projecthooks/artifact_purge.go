package projecthooks

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"
	"time"
)

const (
	artifactRecordLimit      = 64 * 1024
	artifactEntryLimit       = 512
	MaxArtifactRetentionDays = 3650
)

var errArtifactPurgePathRejected = errors.New("artifact purge path rejected")

type artifactRetentionRecord struct {
	SessionID  string    `json:"sessionId"`
	TaskIDs    []string  `json:"taskIds"`
	PurgeAfter time.Time `json:"purgeAfter"`
}

type artifactManifest struct {
	TaskID        string `json:"taskId"`
	RootSessionID string `json:"rootSessionId"`
}

func PurgeSessionArtifacts(ctx context.Context, projectPath, sessionID string, retentionDays int) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !ValidWorktreeID(sessionID) {
		return ErrInvalidWorktreeID
	}
	if retentionDays < 0 || retentionDays > MaxArtifactRetentionDays {
		return fmt.Errorf("artifact retention days must be between 0 and %d", MaxArtifactRetentionDays)
	}
	projectRoot, err := os.OpenRoot(projectPath)
	if err != nil {
		return fmt.Errorf("open project root for artifact purge: %w", err)
	}
	defer projectRoot.Close()

	webchatRoot, err := openArtifactDirectory(projectRoot, []string{".omo", "webchat"}, false)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer webchatRoot.Close()

	retentionRoot, err := openArtifactDirectory(webchatRoot, []string{"retained-artifacts"}, true)
	if err != nil {
		return err
	}
	defer retentionRoot.Close()
	if err := purgeExpiredArtifactRetention(ctx, webchatRoot, retentionRoot, time.Now()); err != nil {
		return err
	}

	taskIDs, err := sessionArtifactTaskIDs(ctx, webchatRoot, sessionID)
	if err != nil {
		return err
	}
	if retentionDays > 0 {
		return writeArtifactRetention(retentionRoot, artifactRetentionRecord{
			SessionID:  sessionID,
			TaskIDs:    taskIDs,
			PurgeAfter: time.Now().AddDate(0, 0, retentionDays),
		})
	}
	if err := removeSessionArtifactPaths(ctx, webchatRoot, sessionID, taskIDs); err != nil {
		return err
	}
	if err := retentionRoot.Remove(sessionID + ".json"); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("remove artifact retention record: %w", err)
	}
	return nil
}

func openArtifactDirectory(root *os.Root, segments []string, create bool) (*os.Root, error) {
	current := root
	owned := false
	for _, segment := range segments {
		info, err := current.Lstat(segment)
		if errors.Is(err, os.ErrNotExist) && create {
			if err := current.Mkdir(segment, 0o700); err != nil && !errors.Is(err, os.ErrExist) {
				if owned {
					_ = current.Close()
				}
				return nil, fmt.Errorf("create artifact state directory: %w", err)
			}
			info, err = current.Lstat(segment)
		}
		if err != nil {
			if owned {
				_ = current.Close()
			}
			return nil, err
		}
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			if owned {
				_ = current.Close()
			}
			return nil, errArtifactPurgePathRejected
		}
		next, err := current.OpenRoot(segment)
		if owned {
			_ = current.Close()
		}
		if err != nil {
			return nil, fmt.Errorf("open artifact state directory: %w", err)
		}
		current = next
		owned = true
	}
	return current, nil
}

func artifactDirectoryEntries(root *os.Root) ([]os.DirEntry, error) {
	directory, err := root.Open(".")
	if err != nil {
		return nil, err
	}
	defer directory.Close()
	entries, err := directory.ReadDir(artifactEntryLimit + 1)
	if errors.Is(err, io.EOF) {
		return entries, nil
	}
	return entries, err
}

func readArtifactBytes(root *os.Root, name string, maxBytes int64) ([]byte, error) {
	segments := strings.Split(name, "/")
	if len(segments) == 0 {
		return nil, errArtifactPurgePathRejected
	}
	for _, segment := range segments {
		if segment == "" || segment == "." || segment == ".." || strings.Contains(segment, "\\") {
			return nil, errArtifactPurgePathRejected
		}
	}
	parent := root
	ownedParent := false
	if len(segments) > 1 {
		var err error
		parent, err = openArtifactDirectory(root, segments[:len(segments)-1], false)
		if err != nil {
			return nil, err
		}
		ownedParent = true
	}
	if ownedParent {
		defer parent.Close()
	}
	leaf := segments[len(segments)-1]
	info, err := parent.Lstat(leaf)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 || info.Size() > maxBytes {
		return nil, errArtifactPurgePathRejected
	}
	file, err := parent.Open(leaf)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !os.SameFile(info, opened) || !opened.Mode().IsRegular() || opened.Size() > maxBytes {
		return nil, errArtifactPurgePathRejected
	}
	content, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(content)) > maxBytes {
		return nil, errArtifactPurgePathRejected
	}
	return content, nil
}

func readArtifactJSON(root *os.Root, name string, target any) error {
	content, err := readArtifactBytes(root, name, artifactRecordLimit)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(content, target); err != nil {
		return fmt.Errorf("decode artifact state record: %w", err)
	}
	return nil
}

func sessionArtifactTaskIDs(ctx context.Context, webchatRoot *os.Root, sessionID string) ([]string, error) {
	artifactsRoot, err := openArtifactDirectory(webchatRoot, []string{"artifacts"}, false)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer artifactsRoot.Close()
	entries, err := artifactDirectoryEntries(artifactsRoot)
	if err != nil {
		return nil, fmt.Errorf("list session artifacts: %w", err)
	}
	if len(entries) > artifactEntryLimit {
		return nil, errors.New("session artifact scan limit exceeded")
	}
	var taskIDs []string
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if !entry.IsDir() || !safeArtifactTaskID(entry.Name()) {
			continue
		}
		taskRoot, err := openArtifactDirectory(artifactsRoot, []string{entry.Name()}, false)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		var manifest artifactManifest
		err = readArtifactJSON(taskRoot, "manifest.json", &manifest)
		_ = taskRoot.Close()
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("read artifact manifest for %s: %w", entry.Name(), err)
		}
		if manifest.TaskID == entry.Name() && manifest.RootSessionID == sessionID {
			taskIDs = append(taskIDs, entry.Name())
		}
	}
	sort.Strings(taskIDs)
	return taskIDs, nil
}

func safeArtifactTaskID(value string) bool {
	if len(value) == 0 || len(value) > 128 || !isASCIIAlphanumeric(value[0]) {
		return false
	}
	for index := 0; index < len(value); index++ {
		char := value[index]
		if !isASCIIAlphanumeric(char) && char != '.' && char != '_' && char != '-' {
			return false
		}
	}
	return true
}

func isASCIIAlphanumeric(value byte) bool {
	return value >= 'a' && value <= 'z' || value >= 'A' && value <= 'Z' || value >= '0' && value <= '9'
}

func removeSessionArtifactPaths(ctx context.Context, webchatRoot *os.Root, sessionID string, taskIDs []string) error {
	artifactsRoot, err := openArtifactDirectory(webchatRoot, []string{"artifacts"}, false)
	if err == nil {
		for _, taskID := range taskIDs {
			if err := ctx.Err(); err != nil {
				_ = artifactsRoot.Close()
				return err
			}
			if !safeArtifactTaskID(taskID) {
				_ = artifactsRoot.Close()
				return errArtifactPurgePathRejected
			}
			if err := validateArtifactDirectory(artifactsRoot, taskID); err != nil {
				_ = artifactsRoot.Close()
				return err
			}
		}
		exportsRoot, exportsErr := openArtifactDirectory(webchatRoot, []string{"exports"}, false)
		if exportsErr == nil {
			if err := validateArtifactDirectory(exportsRoot, sessionID); err != nil {
				_ = exportsRoot.Close()
				_ = artifactsRoot.Close()
				return err
			}
			_ = exportsRoot.Close()
		} else if !errors.Is(exportsErr, os.ErrNotExist) {
			_ = artifactsRoot.Close()
			return exportsErr
		}
		for _, taskID := range taskIDs {
			if err := removeArtifactDirectory(artifactsRoot, taskID); err != nil {
				_ = artifactsRoot.Close()
				return err
			}
		}
		if err := artifactsRoot.Close(); err != nil {
			return err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	exportsRoot, err := openArtifactDirectory(webchatRoot, []string{"exports"}, false)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer exportsRoot.Close()
	return removeArtifactDirectory(exportsRoot, sessionID)
}

func validateArtifactDirectory(root *os.Root, name string) error {
	info, err := root.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errArtifactPurgePathRejected
	}
	return nil
}

func removeArtifactDirectory(root *os.Root, name string) error {
	info, err := root.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errArtifactPurgePathRejected
	}
	if err := root.RemoveAll(name); err != nil {
		return fmt.Errorf("remove session artifact directory: %w", err)
	}
	return nil
}

func purgeExpiredArtifactRetention(ctx context.Context, webchatRoot, retentionRoot *os.Root, now time.Time) error {
	entries, err := artifactDirectoryEntries(retentionRoot)
	if err != nil {
		return fmt.Errorf("list retained artifact records: %w", err)
	}
	if len(entries) > artifactEntryLimit {
		return errors.New("artifact retention scan limit exceeded")
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		sessionID, ok := strings.CutSuffix(entry.Name(), ".json")
		if !entry.Type().IsRegular() || !ok || !ValidWorktreeID(sessionID) {
			continue
		}
		var record artifactRetentionRecord
		if err := readArtifactJSON(retentionRoot, entry.Name(), &record); err != nil {
			return fmt.Errorf("read artifact retention record %s: %w", entry.Name(), err)
		}
		if record.SessionID != sessionID || record.PurgeAfter.IsZero() {
			return fmt.Errorf("invalid artifact retention record %s", entry.Name())
		}
		if len(record.TaskIDs) > artifactEntryLimit {
			return fmt.Errorf("artifact retention task limit exceeded in %s", entry.Name())
		}
		if !record.PurgeAfter.After(now) {
			if err := removeSessionArtifactPaths(ctx, webchatRoot, sessionID, record.TaskIDs); err != nil {
				return err
			}
			if err := retentionRoot.Remove(entry.Name()); err != nil {
				return fmt.Errorf("remove expired artifact retention record: %w", err)
			}
		}
	}
	return nil
}

func writeArtifactRetention(root *os.Root, record artifactRetentionRecord) error {
	if !ValidWorktreeID(record.SessionID) || record.PurgeAfter.IsZero() {
		return errArtifactPurgePathRejected
	}
	for _, taskID := range record.TaskIDs {
		if !safeArtifactTaskID(taskID) {
			return errArtifactPurgePathRejected
		}
	}
	content, err := json.MarshalIndent(record, "", "  ")
	if err != nil {
		return err
	}
	return writeRootFileAtomic(root, record.SessionID+".json", content, 0o600)
}

func writeRootFileAtomic(root *os.Root, name string, content []byte, mode os.FileMode) error {
	var suffix [8]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		return fmt.Errorf("generate temporary file name: %w", err)
	}
	temporary := fmt.Sprintf(".%s.%s.tmp", name, hex.EncodeToString(suffix[:]))
	file, err := root.OpenFile(temporary, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return fmt.Errorf("create temporary file: %w", err)
	}
	if _, err := file.Write(content); err != nil {
		_ = file.Close()
		_ = root.Remove(temporary)
		return fmt.Errorf("write temporary file: %w", err)
	}
	if err := file.Sync(); err != nil {
		_ = file.Close()
		_ = root.Remove(temporary)
		return fmt.Errorf("sync temporary file: %w", err)
	}
	if err := file.Close(); err != nil {
		_ = root.Remove(temporary)
		return fmt.Errorf("close temporary file: %w", err)
	}
	if err := root.Rename(temporary, name); err != nil {
		_ = root.Remove(temporary)
		return fmt.Errorf("publish file atomically: %w", err)
	}
	return nil
}

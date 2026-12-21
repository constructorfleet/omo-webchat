package projecthooks

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	archiveEntryLimit           = 512
	archiveFileLimit            = 8 * 1024 * 1024
	archiveTotalLimit           = 64 * 1024 * 1024
	archiveDirectoryDepth       = 8
	archiveManifestLimit        = 2 * 1024 * 1024
	DefaultArchiveRetentionDays = 30
)

var archiveRecordDirectories = []string{
	"handoffs",
	"decisions",
	"checkpoints",
	"reconciliations",
	"digests",
	"costs",
	"snapshots",
	"baselines",
	"final-quality",
	"architecture-drift",
	"retrospectives",
	"assignments",
	"retained-artifacts",
}

type archiveFileRecord struct {
	Path   string `json:"path"`
	Size   int    `json:"size"`
	SHA256 string `json:"sha256"`
}

type sessionArchiveManifest struct {
	Version            int                 `json:"version"`
	SessionID          string              `json:"sessionId"`
	ArchivedAt         time.Time           `json:"archivedAt"`
	ExpiresAt          time.Time           `json:"expiresAt"`
	TranscriptIncluded bool                `json:"transcriptIncluded"`
	Files              []archiveFileRecord `json:"files"`
}

type archiveRecordOwner struct {
	RootSessionID   string `json:"rootSessionId"`
	SessionID       string `json:"sessionId"`
	ParentSessionID string `json:"parentSessionId"`
	Status          string `json:"status"`
}

type archiveCopyState struct {
	files []archiveFileRecord
	bytes int64
}

func ArchiveSessionData(ctx context.Context, projectPath, sessionID string, retentionDays int) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !ValidWorktreeID(sessionID) {
		return ErrInvalidWorktreeID
	}
	if retentionDays < 0 || retentionDays > MaxArtifactRetentionDays {
		return fmt.Errorf("archive retention days must be between 0 and %d", MaxArtifactRetentionDays)
	}
	projectRoot, err := os.OpenRoot(projectPath)
	if err != nil {
		return fmt.Errorf("open project root for pre-delete archive: %w", err)
	}
	defer projectRoot.Close()
	webchatRoot, err := openArtifactDirectory(projectRoot, []string{".omo", "webchat"}, true)
	if err != nil {
		return err
	}
	defer webchatRoot.Close()
	archivesRoot, err := openArtifactDirectory(webchatRoot, []string{"archives"}, true)
	if err != nil {
		return err
	}
	defer archivesRoot.Close()
	if err := purgeExpiredSessionArchives(ctx, archivesRoot, time.Now()); err != nil {
		return err
	}
	if retentionDays == 0 {
		return nil
	}
	archiveRoot, err := openArtifactDirectory(archivesRoot, []string{sessionID}, true)
	if err != nil {
		return err
	}
	defer archiveRoot.Close()

	state := archiveCopyState{}
	for _, directoryName := range archiveRecordDirectories {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := archiveSessionRecords(ctx, webchatRoot, archiveRoot, directoryName, sessionID, &state); err != nil {
			return err
		}
	}
	taskIDs, err := sessionArtifactTaskIDs(ctx, webchatRoot, sessionID)
	if err != nil {
		return err
	}
	for _, taskID := range taskIDs {
		if err := copyArchiveTree(ctx, webchatRoot, archiveRoot,
			"artifacts/"+taskID, "artifacts/"+taskID, 0, &state); err != nil {
			return err
		}
	}
	transcriptIncluded := false
	if err := copyArchiveTree(ctx, webchatRoot, archiveRoot,
		"exports/"+sessionID, "exports/"+sessionID, 0, &state); err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return err
		}
	} else {
		for _, file := range state.files {
			if file.Path == "exports/"+sessionID+"/transcript.jsonl" {
				transcriptIncluded = true
				break
			}
		}
	}
	sort.Slice(state.files, func(i, j int) bool { return state.files[i].Path < state.files[j].Path })
	now := time.Now()
	manifest := sessionArchiveManifest{
		Version:            1,
		SessionID:          sessionID,
		ArchivedAt:         now,
		ExpiresAt:          now.AddDate(0, 0, retentionDays),
		TranscriptIncluded: transcriptIncluded,
		Files:              state.files,
	}
	content, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return err
	}
	return writeRootFileAtomic(archiveRoot, "manifest.json", content, 0o600)
}

func purgeExpiredSessionArchives(ctx context.Context, archivesRoot *os.Root, now time.Time) error {
	entries, err := artifactDirectoryEntries(archivesRoot)
	if err != nil {
		return fmt.Errorf("list session archives: %w", err)
	}
	if len(entries) > archiveEntryLimit {
		return errors.New("session archive scan limit exceeded")
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		if !entry.IsDir() || !ValidWorktreeID(entry.Name()) {
			continue
		}
		archiveRoot, err := openArtifactDirectory(archivesRoot, []string{entry.Name()}, false)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		content, readErr := readArtifactBytes(archiveRoot, "manifest.json", archiveManifestLimit)
		_ = archiveRoot.Close()
		if errors.Is(readErr, os.ErrNotExist) {
			continue
		}
		var manifest sessionArchiveManifest
		if readErr != nil || json.Unmarshal(content, &manifest) != nil ||
			manifest.SessionID != entry.Name() || manifest.ExpiresAt.IsZero() {
			continue
		}
		if !manifest.ExpiresAt.After(now) {
			if err := archivesRoot.RemoveAll(entry.Name()); err != nil {
				return fmt.Errorf("remove expired session archive: %w", err)
			}
		}
	}
	return nil
}

func archiveSessionRecords(
	ctx context.Context,
	webchatRoot, archiveRoot *os.Root,
	directoryName, sessionID string,
	state *archiveCopyState,
) error {
	sourceRoot, err := openArtifactDirectory(webchatRoot, []string{directoryName}, false)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer sourceRoot.Close()
	entries, err := artifactDirectoryEntries(sourceRoot)
	if err != nil {
		return fmt.Errorf("list session records in %s: %w", directoryName, err)
	}
	if len(entries) > archiveEntryLimit {
		return fmt.Errorf("session archive scan limit exceeded in %s", directoryName)
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		if !entry.Type().IsRegular() || filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		var record map[string]any
		if err := readArtifactJSON(sourceRoot, entry.Name(), &record); err != nil {
			var syntaxError *json.SyntaxError
			if errors.As(err, &syntaxError) || errors.Is(err, os.ErrNotExist) {
				continue
			}
			return fmt.Errorf("read session archive record %s/%s: %w", directoryName, entry.Name(), err)
		}
		if !archiveRecordBelongsToSession(directoryName, record, sessionID) {
			continue
		}
		sourcePath := directoryName + "/" + entry.Name()
		targetPath := "records/" + sourcePath
		if err := copyArchiveFile(ctx, webchatRoot, archiveRoot, sourcePath, targetPath, state); err != nil {
			return err
		}
	}
	return nil
}

func archiveRecordBelongsToSession(directoryName string, record map[string]any, sessionID string) bool {
	if record["rootSessionId"] == sessionID || record["sessionId"] == sessionID {
		return true
	}
	if directoryName == "assignments" {
		status, _ := record["status"].(string)
		if status != "pending" && status != "active" {
			return false
		}
		return record["parentSessionId"] == sessionID
	}
	return directoryName == "retained-artifacts" && record["sessionId"] == sessionID
}

func copyArchiveTree(
	ctx context.Context,
	webchatRoot, archiveRoot *os.Root,
	sourcePath, targetPath string,
	depth int,
	state *archiveCopyState,
) error {
	if depth >= archiveDirectoryDepth {
		return errors.New("session archive directory depth limit exceeded")
	}
	sourceRoot, err := openArtifactDirectory(webchatRoot, strings.Split(sourcePath, "/"), false)
	if errors.Is(err, os.ErrNotExist) {
		return os.ErrNotExist
	}
	if err != nil {
		return err
	}
	defer sourceRoot.Close()
	entries, err := artifactDirectoryEntries(sourceRoot)
	if err != nil {
		return fmt.Errorf("list session archive source %s: %w", sourcePath, err)
	}
	if len(entries) > archiveEntryLimit {
		return fmt.Errorf("session archive entry limit exceeded in %s", sourcePath)
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("%w: symlink in archive source %s/%s", errArtifactPurgePathRejected, sourcePath, entry.Name())
		}
		from := sourcePath + "/" + entry.Name()
		to := targetPath + "/" + entry.Name()
		switch {
		case entry.IsDir():
			if err := copyArchiveTree(ctx, webchatRoot, archiveRoot, from, to, depth+1, state); err != nil {
				return err
			}
		case entry.Type().IsRegular():
			if err := copyArchiveFile(ctx, webchatRoot, archiveRoot, from, to, state); err != nil {
				return err
			}
		}
	}
	return nil
}

func copyArchiveFile(
	ctx context.Context,
	webchatRoot, archiveRoot *os.Root,
	sourcePath, targetPath string,
	state *archiveCopyState,
) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if len(state.files) >= archiveEntryLimit {
		return errors.New("session archive file limit exceeded")
	}
	content, err := readArtifactBytes(webchatRoot, sourcePath, archiveFileLimit)
	if err != nil {
		return fmt.Errorf("read archive source %s: %w", sourcePath, err)
	}
	if state.bytes+int64(len(content)) > archiveTotalLimit {
		return errors.New("session archive byte limit exceeded")
	}
	segments := strings.Split(targetPath, "/")
	parent, err := openArtifactDirectory(archiveRoot, segments[:len(segments)-1], true)
	if err != nil {
		return err
	}
	name := segments[len(segments)-1]
	err = writeRootFileAtomic(parent, name, content, 0o600)
	closeErr := parent.Close()
	if err != nil {
		return fmt.Errorf("write archive file %s: %w", targetPath, err)
	}
	if closeErr != nil {
		return fmt.Errorf("close archive directory for %s: %w", targetPath, closeErr)
	}
	digest := sha256.Sum256(content)
	state.files = append(state.files, archiveFileRecord{
		Path: targetPath, Size: len(content), SHA256: hex.EncodeToString(digest[:]),
	})
	state.bytes += int64(len(content))
	return nil
}

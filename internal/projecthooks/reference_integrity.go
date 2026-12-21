package projecthooks

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const referenceRecordLimit = 512

var ErrSessionArtifactsReferenced = errors.New("session artifacts are referenced by another session")

var referenceDirectories = []string{
	"handoffs",
	"decisions",
	"checkpoints",
	"reconciliations",
	"digests",
	"retrospectives",
	"retained-artifacts",
}

type artifactReferenceOwner struct {
	RootSessionID string    `json:"rootSessionId"`
	SessionID     string    `json:"sessionId"`
	TaskIDs       []string  `json:"taskIds"`
	PurgeAfter    time.Time `json:"purgeAfter"`
}

func CheckSessionArtifactReferences(ctx context.Context, projectPath, sessionID string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !ValidWorktreeID(sessionID) {
		return ErrInvalidWorktreeID
	}
	projectRoot, err := os.OpenRoot(projectPath)
	if err != nil {
		return fmt.Errorf("open project root for reference integrity: %w", err)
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

	taskIDs, err := sessionArtifactTaskIDs(ctx, webchatRoot, sessionID)
	if err != nil {
		return err
	}
	targets := map[string]bool{
		".omo/webchat/exports/" + sessionID: true,
	}
	for _, taskID := range taskIDs {
		targets[".omo/webchat/artifacts/"+taskID] = true
	}

	var references []string
	for _, directoryName := range referenceDirectories {
		directory, err := openArtifactDirectory(webchatRoot, []string{directoryName}, false)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		entries, err := artifactDirectoryEntries(directory)
		if err != nil {
			_ = directory.Close()
			return fmt.Errorf("list artifact references in %s: %w", directoryName, err)
		}
		if len(entries) > referenceRecordLimit {
			_ = directory.Close()
			return fmt.Errorf("artifact reference scan limit exceeded in %s", directoryName)
		}
		for _, entry := range entries {
			if err := ctx.Err(); err != nil {
				_ = directory.Close()
				return err
			}
			if !entry.Type().IsRegular() || filepath.Ext(entry.Name()) != ".json" {
				continue
			}
			var record map[string]any
			if err := readArtifactJSON(directory, entry.Name(), &record); err != nil {
				var syntaxError *json.SyntaxError
				if errors.As(err, &syntaxError) || errors.Is(err, os.ErrNotExist) {
					continue
				}
				_ = directory.Close()
				return fmt.Errorf("read artifact reference %s/%s: %w", directoryName, entry.Name(), err)
			}
			if record["rootSessionId"] == sessionID || record["sessionId"] == sessionID {
				continue
			}
			recordPath := filepath.ToSlash(filepath.Join(".omo", "webchat", directoryName, entry.Name()))
			collectArtifactPathReferences(projectPath, recordPath, record, "", targets, &references)
			if directoryName == "retained-artifacts" {
				var owner artifactReferenceOwner
				if err := readArtifactJSON(directory, entry.Name(), &owner); err != nil {
					continue
				}
				if owner.SessionID != sessionID && owner.PurgeAfter.After(time.Now()) {
					for _, taskID := range owner.TaskIDs {
						if targets[".omo/webchat/artifacts/"+taskID] {
							references = append(references, recordPath+" -> task "+taskID)
						}
					}
				}
			}
		}
		if err := directory.Close(); err != nil {
			return fmt.Errorf("close artifact reference directory %s: %w", directoryName, err)
		}
	}
	if len(references) == 0 {
		return nil
	}
	sort.Strings(references)
	unique := references[:0]
	for _, reference := range references {
		if len(unique) == 0 || unique[len(unique)-1] != reference {
			unique = append(unique, reference)
		}
	}
	references = unique
	if len(references) > 16 {
		references = references[:16]
	}
	return fmt.Errorf("%w: %s", ErrSessionArtifactsReferenced, strings.Join(references, ", "))
}

func collectArtifactPathReferences(
	projectRoot, recordPath string,
	value any,
	key string,
	targets map[string]bool,
	references *[]string,
) {
	switch current := value.(type) {
	case map[string]any:
		for childKey, child := range current {
			collectArtifactPathReferences(projectRoot, recordPath, child, strings.ToLower(childKey), targets, references)
		}
	case []any:
		for _, child := range current {
			collectArtifactPathReferences(projectRoot, recordPath, child, key, targets, references)
		}
	case string:
		if !artifactPathField(key) {
			return
		}
		path := normalizeArtifactReference(projectRoot, current)
		for target := range targets {
			if path == target || strings.HasPrefix(path, target+"/") {
				*references = append(*references, recordPath+" -> "+path)
			}
		}
	}
}

func artifactPathField(key string) bool {
	switch key {
	case "path", "artifactpath", "exportpath", "manifestpath", "patchpath", "summarypath", "sourcepath":
		return true
	default:
		return false
	}
}

func normalizeArtifactReference(projectRoot, value string) string {
	value = strings.ReplaceAll(value, "\\", "/")
	if filepath.IsAbs(value) {
		relative, err := filepath.Rel(projectRoot, filepath.Clean(value))
		if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
			return ""
		}
		value = filepath.ToSlash(relative)
	}
	value = strings.TrimPrefix(value, "./")
	return strings.TrimPrefix(filepath.ToSlash(filepath.Clean(value)), "./")
}

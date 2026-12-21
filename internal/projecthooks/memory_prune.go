package projecthooks

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

const memoryRecordLimit = 512

var sessionMemoryDirectories = []string{
	"handoffs",
	"decisions",
	"checkpoints",
	"reconciliations",
	"digests",
}

type sessionMemoryRecord struct {
	RootSessionID   string `json:"rootSessionId"`
	SessionID       string `json:"sessionId"`
	ParentSessionID string `json:"parentSessionId"`
	Status          string `json:"status"`
}

type sessionMemoryFile struct {
	directory string
	name      string
}

func PruneSessionMemory(ctx context.Context, projectPath, sessionID string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !ValidWorktreeID(sessionID) {
		return ErrInvalidWorktreeID
	}
	projectRoot, err := os.OpenRoot(projectPath)
	if err != nil {
		return fmt.Errorf("open project root for memory pruning: %w", err)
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

	var remove []sessionMemoryFile
	for _, directoryName := range sessionMemoryDirectories {
		files, err := sessionMemoryFiles(ctx, webchatRoot, directoryName, sessionID, false)
		if err != nil {
			return err
		}
		remove = append(remove, files...)
	}
	// Pending and active dedup claims belong to this session; completed
	// fingerprints keep their separate agent-dedup retention policy.
	assignments, err := sessionMemoryFiles(ctx, webchatRoot, "assignments", sessionID, true)
	if err != nil {
		return err
	}
	remove = append(remove, assignments...)

	for _, record := range remove {
		if err := ctx.Err(); err != nil {
			return err
		}
		directory, err := openArtifactDirectory(webchatRoot, []string{record.directory}, false)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return err
		}
		err = directory.Remove(record.name)
		closeErr := directory.Close()
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("remove session memory record %s/%s: %w", record.directory, record.name, err)
		}
		if closeErr != nil {
			return fmt.Errorf("close session memory directory %s: %w", record.directory, closeErr)
		}
	}
	// Retrospectives and promoted project memory remain available across sessions.
	return nil
}

func sessionMemoryFiles(
	ctx context.Context,
	webchatRoot *os.Root,
	directoryName string,
	sessionID string,
	assignments bool,
) ([]sessionMemoryFile, error) {
	directory, err := openArtifactDirectory(webchatRoot, []string{directoryName}, false)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer directory.Close()
	entries, err := artifactDirectoryEntries(directory)
	if err != nil {
		return nil, fmt.Errorf("list session memory directory %s: %w", directoryName, err)
	}
	if len(entries) > artifactEntryLimit {
		return nil, fmt.Errorf("session memory scan limit exceeded in %s", directoryName)
	}
	var files []sessionMemoryFile
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if !entry.Type().IsRegular() || filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		var record sessionMemoryRecord
		if err := readArtifactJSON(directory, entry.Name(), &record); err != nil {
			var syntaxError *json.SyntaxError
			if errors.As(err, &syntaxError) {
				continue
			}
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return nil, fmt.Errorf("read session memory record %s/%s: %w", directoryName, entry.Name(), err)
		}
		owned := record.RootSessionID == sessionID
		if assignments {
			owned = (record.Status == "pending" || record.Status == "active") &&
				(record.SessionID == sessionID || record.ParentSessionID == sessionID)
		}
		if owned {
			files = append(files, sessionMemoryFile{directory: directoryName, name: entry.Name()})
		}
	}
	return files, nil
}

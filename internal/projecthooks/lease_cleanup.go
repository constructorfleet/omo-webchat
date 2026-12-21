package projecthooks

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const leaseFileLimit = 512

var leaseSessionIDPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$`)

type taskLeaseRecord struct {
	Version       int    `json:"version"`
	ResourceHash  string `json:"resourceHash"`
	SessionID     string `json:"sessionId"`
	RootSessionID string `json:"rootSessionId"`
}

type childLeaseOwner struct {
	RootSessionID string `json:"rootSessionId"`
	SessionID     string `json:"sessionId"`
}

func CleanupSessionLeases(ctx context.Context, projectPath, rootSessionID string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !ValidWorktreeID(rootSessionID) {
		return ErrInvalidWorktreeID
	}
	projectRoot, err := os.OpenRoot(projectPath)
	if err != nil {
		return fmt.Errorf("open project root for lease cleanup: %w", err)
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

	childSessionIDs, err := childLeaseSessionIDs(ctx, webchatRoot, rootSessionID)
	if err != nil {
		return err
	}
	leaseRoot, err := openArtifactDirectory(webchatRoot, []string{"leases"}, false)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer leaseRoot.Close()
	entries, err := artifactDirectoryEntries(leaseRoot)
	if err != nil {
		return fmt.Errorf("list project leases: %w", err)
	}
	if len(entries) > leaseFileLimit {
		return errors.New("project lease scan limit exceeded")
	}
	var remove []string
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		hash, ok := strings.CutSuffix(entry.Name(), ".json")
		if !entry.Type().IsRegular() || !ok || len(hash) != 64 {
			continue
		}
		if _, err := hex.DecodeString(hash); err != nil {
			continue
		}
		var record taskLeaseRecord
		if err := readArtifactJSON(leaseRoot, entry.Name(), &record); err != nil {
			var syntaxError *json.SyntaxError
			if errors.As(err, &syntaxError) || errors.Is(err, os.ErrNotExist) {
				continue
			}
			return fmt.Errorf("read project lease %s: %w", entry.Name(), err)
		}
		if record.Version != 1 || record.ResourceHash != hash || !leaseSessionIDPattern.MatchString(record.SessionID) {
			continue
		}
		owned := record.SessionID == rootSessionID || record.RootSessionID == rootSessionID
		if record.RootSessionID == "" && childSessionIDs[record.SessionID] {
			owned = true
		}
		if owned {
			remove = append(remove, entry.Name())
		}
	}
	for _, name := range remove {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := leaseRoot.Remove(name); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("remove project lease %s: %w", name, err)
		}
	}
	// Child resource reservations are in-memory extension state; session
	// shutdown releases them before this deletion hook runs. No reservation
	// files exist to sweep.
	return nil
}

func childLeaseSessionIDs(ctx context.Context, webchatRoot *os.Root, rootSessionID string) (map[string]bool, error) {
	children := map[string]bool{}
	for _, directoryName := range []string{"handoffs", "checkpoints"} {
		directory, err := openArtifactDirectory(webchatRoot, []string{directoryName}, false)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		entries, err := artifactDirectoryEntries(directory)
		if err != nil {
			_ = directory.Close()
			return nil, fmt.Errorf("list child lease owners in %s: %w", directoryName, err)
		}
		if len(entries) > artifactEntryLimit {
			_ = directory.Close()
			return nil, fmt.Errorf("child lease owner scan limit exceeded in %s", directoryName)
		}
		for _, entry := range entries {
			if err := ctx.Err(); err != nil {
				_ = directory.Close()
				return nil, err
			}
			if !entry.Type().IsRegular() || filepath.Ext(entry.Name()) != ".json" {
				continue
			}
			var owner childLeaseOwner
			if err := readArtifactJSON(directory, entry.Name(), &owner); err != nil {
				var syntaxError *json.SyntaxError
				if errors.As(err, &syntaxError) || errors.Is(err, os.ErrNotExist) {
					continue
				}
				_ = directory.Close()
				return nil, fmt.Errorf("read child lease owner %s/%s: %w", directoryName, entry.Name(), err)
			}
			if owner.RootSessionID == rootSessionID && leaseSessionIDPattern.MatchString(owner.SessionID) &&
				owner.SessionID != rootSessionID {
				children[owner.SessionID] = true
			}
		}
		if err := directory.Close(); err != nil {
			return nil, fmt.Errorf("close child lease directory %s: %w", directoryName, err)
		}
	}
	return children, nil
}

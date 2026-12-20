package projecthooks

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestArchiveSessionDataCopiesSessionRecordsAndArtifactsButNotProjectKnowledge(t *testing.T) {
	root := t.TempDir()
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	writeArtifactFixture(t, root, "task-archive", sessionID)
	writeFileFixture(t, filepath.Join(root, ".omo", "webchat", "exports", sessionID, "transcript.jsonl"), `{"role":"user"}`)
	writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", "handoffs", "task-archive.json"), map[string]any{
		"rootSessionId": sessionID, "sessionId": "chat-1123456789abcdef0123456789abcdef", "taskId": "task-archive",
		"summary": "Child handoff.",
	})
	writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", "decisions", "task-archive.json"), map[string]any{
		"rootSessionId": sessionID, "taskId": "task-archive", "decisions": []any{},
	})
	knowledge := filepath.Join(root, ".omo", "memory", "decision.md")
	writeFileFixture(t, knowledge, "Preserve project memory.")

	if err := ArchiveSessionData(context.Background(), root, sessionID, 30); err != nil {
		t.Fatalf("ArchiveSessionData() error = %v", err)
	}

	archive := filepath.Join(root, ".omo", "webchat", "archives", sessionID)
	for _, path := range []string{
		filepath.Join(archive, "artifacts", "task-archive", "summary.md"),
		filepath.Join(archive, "exports", sessionID, "transcript.jsonl"),
		filepath.Join(archive, "records", "handoffs", "task-archive.json"),
		filepath.Join(archive, "records", "decisions", "task-archive.json"),
	} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("archive file %q missing: %v", path, err)
		}
	}
	manifestBytes, err := os.ReadFile(filepath.Join(archive, "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var manifest struct {
		SessionID string    `json:"sessionId"`
		ExpiresAt time.Time `json:"expiresAt"`
		Files     []struct {
			Path string `json:"path"`
		} `json:"files"`
	}
	if err := json.Unmarshal(manifestBytes, &manifest); err != nil {
		t.Fatal(err)
	}
	if manifest.SessionID != sessionID || !manifest.ExpiresAt.After(time.Now()) || len(manifest.Files) < 4 {
		t.Fatalf("archive manifest = %+v, want session, future expiry, and copied files", manifest)
	}
	for _, file := range manifest.Files {
		if file.Path == ".omo/memory/decision.md" || file.Path == "docs/decisions/architecture.md" {
			t.Fatalf("project knowledge was copied into the session archive: %s", file.Path)
		}
	}
	if _, err := os.Stat(knowledge); err != nil {
		t.Fatalf("project memory was changed by archival: %v", err)
	}
}

func TestArchiveSessionDataPurgesExpiredArchiveBeforeSavingCurrentSession(t *testing.T) {
	root := t.TempDir()
	expiredSessionID := "chat-1123456789abcdef0123456789abcdef"
	currentSessionID := "chat-2123456789abcdef0123456789abcdef"
	oldArchive := filepath.Join(root, ".omo", "webchat", "archives", expiredSessionID)
	writeFileFixture(t, filepath.Join(oldArchive, "manifest.json"), `{"sessionId":"`+expiredSessionID+`","expiresAt":"2000-01-01T00:00:00Z","files":[]}`)
	writeFileFixture(t, filepath.Join(oldArchive, "transcript.jsonl"), "{}")

	if err := ArchiveSessionData(context.Background(), root, currentSessionID, 1); err != nil {
		t.Fatalf("ArchiveSessionData() error = %v", err)
	}
	if _, err := os.Lstat(oldArchive); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expired archive survived retention sweep: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, ".omo", "webchat", "archives", currentSessionID, "manifest.json")); err != nil {
		t.Fatalf("current archive was not published: %v", err)
	}
}

func TestArchiveSessionDataSkipsCurrentArchiveWhenPolicyForbidsRetention(t *testing.T) {
	root := t.TempDir()
	sessionID := "chat-3123456789abcdef0123456789abcdef"
	writeArtifactFixture(t, root, "task-no-retention", sessionID)

	if err := ArchiveSessionData(context.Background(), root, sessionID, 0); err != nil {
		t.Fatalf("ArchiveSessionData(no retention) error = %v", err)
	}
	if _, err := os.Lstat(filepath.Join(root, ".omo", "webchat", "archives", sessionID)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("archive exists despite a zero-day retention policy: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, ".omo", "webchat", "artifacts", "task-no-retention", "summary.md")); err != nil {
		t.Fatalf("source artifact was changed by the archive skip: %v", err)
	}
}

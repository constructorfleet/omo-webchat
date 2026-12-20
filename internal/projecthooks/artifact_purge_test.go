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

func TestPurgeSessionArtifacts_removesOwnedArtifactsAndPreservesProjectKnowledge(t *testing.T) {
	root := t.TempDir()
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	otherSessionID := "chat-1123456789abcdef0123456789abcdef"
	writeArtifactFixture(t, root, "task-owned", sessionID)
	writeArtifactFixture(t, root, "task-other", otherSessionID)
	writeFileFixture(t, filepath.Join(root, ".omo", "webchat", "exports", sessionID, "transcript.jsonl"), "{}")
	writeFileFixture(t, filepath.Join(root, ".omo", "webchat", "exports", otherSessionID, "transcript.jsonl"), "{}")
	knowledge := filepath.Join(root, ".omo", "memory", "decision.md")
	writeFileFixture(t, knowledge, "Keep this project knowledge.")

	if err := PurgeSessionArtifacts(context.Background(), root, sessionID, 0); err != nil {
		t.Fatalf("PurgeSessionArtifacts() error = %v", err)
	}

	for _, path := range []string{
		filepath.Join(root, ".omo", "webchat", "artifacts", "task-owned"),
		filepath.Join(root, ".omo", "webchat", "exports", sessionID),
	} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("session-owned artifact path %q survived purge: %v", path, err)
		}
	}
	for _, path := range []string{
		filepath.Join(root, ".omo", "webchat", "artifacts", "task-other"),
		filepath.Join(root, ".omo", "webchat", "exports", otherSessionID),
		knowledge,
	} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("unowned project data %q was removed: %v", path, err)
		}
	}
}

func TestPurgeSessionArtifacts_appliesRetentionAndPurgesExpiredArchives(t *testing.T) {
	root := t.TempDir()
	sessionID := "chat-2123456789abcdef0123456789abcdef"
	writeArtifactFixture(t, root, "task-retained", sessionID)
	writeFileFixture(t, filepath.Join(root, ".omo", "webchat", "exports", sessionID, "transcript.jsonl"), "{}")

	if err := PurgeSessionArtifacts(context.Background(), root, sessionID, 2); err != nil {
		t.Fatalf("PurgeSessionArtifacts(retained) error = %v", err)
	}
	artifact := filepath.Join(root, ".omo", "webchat", "artifacts", "task-retained")
	if _, err := os.Stat(artifact); err != nil {
		t.Fatalf("retained artifact was removed before expiry: %v", err)
	}
	retentionPath := filepath.Join(root, ".omo", "webchat", "retained-artifacts", sessionID+".json")
	var retention struct {
		SessionID  string    `json:"sessionId"`
		TaskIDs    []string  `json:"taskIds"`
		PurgeAfter time.Time `json:"purgeAfter"`
	}
	content, err := os.ReadFile(retentionPath)
	if err != nil {
		t.Fatalf("read retention record: %v", err)
	}
	if err := json.Unmarshal(content, &retention); err != nil {
		t.Fatalf("decode retention record: %v", err)
	}
	if retention.SessionID != sessionID || len(retention.TaskIDs) != 1 || retention.TaskIDs[0] != "task-retained" ||
		!retention.PurgeAfter.After(time.Now()) {
		t.Fatalf("retention record = %+v, want current session task and a future purge time", retention)
	}

	retention.PurgeAfter = time.Now().Add(-time.Second)
	content, err = json.Marshal(retention)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(retentionPath, content, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := PurgeSessionArtifacts(context.Background(), root, "chat-3123456789abcdef0123456789abcdef", 0); err != nil {
		t.Fatalf("PurgeSessionArtifacts(expired sweep) error = %v", err)
	}
	if _, err := os.Lstat(artifact); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expired retained artifact survived sweep: %v", err)
	}
	if _, err := os.Lstat(retentionPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expired retention record survived sweep: %v", err)
	}
}

func TestPurgeSessionArtifacts_rejectsSymlinkedExportBeforeDeletingArtifacts(t *testing.T) {
	root := t.TempDir()
	sessionID := "chat-4123456789abcdef0123456789abcdef"
	writeArtifactFixture(t, root, "task-owned", sessionID)
	external := filepath.Join(t.TempDir(), "external")
	if err := os.MkdirAll(external, 0o700); err != nil {
		t.Fatal(err)
	}
	externalFile := filepath.Join(external, "keep.txt")
	if err := os.WriteFile(externalFile, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	exports := filepath.Join(root, ".omo", "webchat", "exports")
	if err := os.MkdirAll(exports, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(external, filepath.Join(exports, sessionID)); err != nil {
		t.Skipf("create test symlink: %v", err)
	}

	if err := PurgeSessionArtifacts(context.Background(), root, sessionID, 0); !errors.Is(err, errArtifactPurgePathRejected) {
		t.Fatalf("PurgeSessionArtifacts(symlink) error = %v, want a rejected path", err)
	}
	if _, err := os.Stat(filepath.Join(root, ".omo", "webchat", "artifacts", "task-owned")); err != nil {
		t.Fatalf("artifact removal started before path validation completed: %v", err)
	}
	if _, err := os.Stat(externalFile); err != nil {
		t.Fatalf("external symlink target was changed: %v", err)
	}
}

func writeArtifactFixture(t *testing.T, root, taskID, sessionID string) {
	t.Helper()
	manifest := filepath.Join(root, ".omo", "webchat", "artifacts", taskID, "manifest.json")
	content := []byte(`{"version":1,"taskId":"` + taskID + `","rootSessionId":"` + sessionID + `"}`)
	writeFileFixture(t, manifest, string(content))
	writeFileFixture(t, filepath.Join(filepath.Dir(manifest), "summary.md"), "Generated artifact.")
}

func writeFileFixture(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

package projecthooks

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestPruneSessionMemoryRemovesSessionRecordsAndPreservesProjectKnowledge(t *testing.T) {
	root := t.TempDir()
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	otherSessionID := "chat-1123456789abcdef0123456789abcdef"
	for _, directory := range []string{"handoffs", "decisions", "checkpoints", "reconciliations", "digests", "retrospectives", "assignments"} {
		if err := os.MkdirAll(filepath.Join(root, ".omo", "webchat", directory), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	for _, directory := range []string{"handoffs", "decisions", "checkpoints", "reconciliations"} {
		writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", directory, "task-owned.json"), map[string]any{
			"taskId": "task-owned", "rootSessionId": sessionID,
		})
		writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", directory, "task-other.json"), map[string]any{
			"taskId": "task-other", "rootSessionId": otherSessionID,
		})
	}
	writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", "digests", sessionID+".json"), map[string]any{
		"sessionId": sessionID, "rootSessionId": sessionID,
	})
	writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", "retrospectives", sessionID+".json"), map[string]any{
		"sessionId": sessionID, "rootSessionId": sessionID, "failures": []any{},
	})
	writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", "assignments", "pending.json"), map[string]any{
		"status": "pending", "sessionId": sessionID,
	})
	writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", "assignments", "active.json"), map[string]any{
		"status": "active", "parentSessionId": sessionID,
	})
	writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", "assignments", "completed.json"), map[string]any{
		"status": "completed", "sessionId": sessionID,
	})
	knowledge := filepath.Join(root, ".omo", "memory", "decision.md")
	projectDecision := filepath.Join(root, "docs", "decisions", "architecture.md")
	if err := os.MkdirAll(filepath.Dir(knowledge), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(projectDecision), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(knowledge, []byte("Promoted project memory."), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(projectDecision, []byte("Validated project decision."), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := PruneSessionMemory(context.Background(), root, sessionID); err != nil {
		t.Fatalf("PruneSessionMemory() error = %v", err)
	}

	for _, path := range []string{
		filepath.Join(root, ".omo", "webchat", "handoffs", "task-owned.json"),
		filepath.Join(root, ".omo", "webchat", "decisions", "task-owned.json"),
		filepath.Join(root, ".omo", "webchat", "checkpoints", "task-owned.json"),
		filepath.Join(root, ".omo", "webchat", "reconciliations", "task-owned.json"),
		filepath.Join(root, ".omo", "webchat", "digests", sessionID+".json"),
		filepath.Join(root, ".omo", "webchat", "assignments", "pending.json"),
		filepath.Join(root, ".omo", "webchat", "assignments", "active.json"),
	} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("session memory %q survived prune: %v", path, err)
		}
	}
	for _, path := range []string{
		filepath.Join(root, ".omo", "webchat", "handoffs", "task-other.json"),
		filepath.Join(root, ".omo", "webchat", "decisions", "task-other.json"),
		filepath.Join(root, ".omo", "webchat", "checkpoints", "task-other.json"),
		filepath.Join(root, ".omo", "webchat", "reconciliations", "task-other.json"),
		filepath.Join(root, ".omo", "webchat", "retrospectives", sessionID+".json"),
		filepath.Join(root, ".omo", "webchat", "assignments", "completed.json"),
		knowledge,
		projectDecision,
	} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("retained project or harness knowledge %q was removed: %v", path, err)
		}
	}
}

func writeMemoryRecord(t *testing.T, path string, record any) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	content, err := json.Marshal(record)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}
}

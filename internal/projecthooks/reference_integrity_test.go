package projecthooks

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestCheckSessionArtifactReferencesBlocksReferencesFromAnotherSession(t *testing.T) {
	root := t.TempDir()
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	otherSessionID := "chat-1123456789abcdef0123456789abcdef"
	writeArtifactFixture(t, root, "task-owned", sessionID)
	handoff := filepath.Join(root, ".omo", "webchat", "handoffs", "task-other.json")
	writeMemoryRecord(t, handoff, map[string]any{
		"taskId":        "task-other",
		"rootSessionId": otherSessionID,
		"artifacts": map[string]any{
			"items": []any{map[string]any{"path": ".omo/webchat/artifacts/task-owned/summary.md"}},
		},
	})

	err := CheckSessionArtifactReferences(context.Background(), root, sessionID)
	if !errors.Is(err, ErrSessionArtifactsReferenced) {
		t.Fatalf("CheckSessionArtifactReferences() error = %v, want ErrSessionArtifactsReferenced", err)
	}
}

func TestCheckSessionArtifactReferencesIgnoresSameSessionAndUnrelatedRecords(t *testing.T) {
	root := t.TempDir()
	sessionID := "chat-2123456789abcdef0123456789abcdef"
	otherSessionID := "chat-3123456789abcdef0123456789abcdef"
	writeArtifactFixture(t, root, "task-owned", sessionID)
	writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", "handoffs", "same-session.json"), map[string]any{
		"rootSessionId": sessionID,
		"artifacts": map[string]any{
			"items": []any{map[string]any{"path": ".omo/webchat/artifacts/task-owned/summary.md"}},
		},
	})
	writeMemoryRecord(t, filepath.Join(root, ".omo", "webchat", "handoffs", "unrelated.json"), map[string]any{
		"rootSessionId": otherSessionID,
		"artifacts": map[string]any{
			"items": []any{map[string]any{"path": ".omo/webchat/artifacts/task-other/summary.md"}},
		},
	})

	if err := CheckSessionArtifactReferences(context.Background(), root, sessionID); err != nil {
		t.Fatalf("CheckSessionArtifactReferences() error = %v, want no cross-session references", err)
	}
	if _, err := os.Stat(filepath.Join(root, ".omo", "webchat", "artifacts", "task-owned", "summary.md")); err != nil {
		t.Fatalf("reference guard modified artifact data: %v", err)
	}
}

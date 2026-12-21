package projecthooks

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func TestRecordSessionDeletionAuditWritesPrivateOutcomeAndEffects(t *testing.T) {
	root := t.TempDir()
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	audit := SessionDeletionAudit{
		SessionID:   sessionID,
		WorkspaceID: "ws-example",
		Outcome:     "blocked",
		Hooks: []DeletionHookOutcome{
			{
				HookID: "reference-integrity",
				Status: "blocked",
				Reason: "cross_session_reference",
				Effects: []DeletionResourceEffect{{
					Resource: ".omo/webchat/artifacts/task-owned",
					Status:   "protected",
				}},
			},
		},
		RecordedAt: time.Now(),
	}
	if err := RecordSessionDeletionAudit(context.Background(), root, audit); err != nil {
		t.Fatalf("RecordSessionDeletionAudit() error = %v", err)
	}
	path := filepath.Join(root, ".omo", "webchat", "deletion-audit", sessionID+".json")
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var saved SessionDeletionAudit
	if err := json.Unmarshal(content, &saved); err != nil {
		t.Fatal(err)
	}
	if saved.Outcome != "blocked" || len(saved.Hooks) != 1 ||
		saved.Hooks[0].Reason != "cross_session_reference" ||
		len(saved.Hooks[0].Effects) != 1 || saved.Hooks[0].Effects[0].Status != "protected" {
		t.Fatalf("saved deletion audit = %+v", saved)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("deletion audit permissions = %v; want 0600", info.Mode().Perm())
	}
}

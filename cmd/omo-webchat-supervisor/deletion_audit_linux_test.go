//go:build linux

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func TestRunProjectDeletionAuditAs_writesPrivateOwnerScopedRecord(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	fx.makeHome(t, alice)
	project := filepath.Join(fx.root, "app")
	if err := os.Mkdir(project, 0o700); err != nil {
		t.Fatal(err)
	}
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	if err := os.Chown(project, testUIDs[alice], testUIDs[alice]); err != nil {
		t.Fatal(err)
	}
	audit := projecthooks.SessionDeletionAudit{
		SessionID: sessionID, WorkspaceID: "ws-audit", Outcome: "deleted",
		Hooks: []projecthooks.DeletionHookOutcome{{
			HookID: "artifact-purge", Status: "completed",
			Effects: []projecthooks.DeletionResourceEffect{{
				Resource: ".omo/webchat/artifacts", Status: "removed",
			}},
		}},
		RecordedAt: time.Now(),
	}
	raw := fx.ok(t, privproto.OpRunProjectHooksAs, privproto.RunProjectHooksAsArgs{
		Username: alice, Path: project,
		SessionID: sessionID, SessionAction: privproto.ProjectDeletionAudit, DeletionAudit: &audit,
	})
	var result projecthooks.Result
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(project, ".omo", "webchat", "deletion-audit", sessionID+".json")
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var saved projecthooks.SessionDeletionAudit
	if err := json.Unmarshal(content, &saved); err != nil {
		t.Fatal(err)
	}
	if saved.Outcome != "deleted" || saved.Hooks[0].Effects[0].Status != "removed" {
		t.Fatalf("saved audit = %+v", saved)
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("audit permissions = %v, %v; want 0600", info, err)
	}
}

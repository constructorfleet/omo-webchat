//go:build linux

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func TestRunProjectPreDeleteArchiveAs_archivesSessionDataForDroppedOwner(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	fx.makeHome(t, alice)
	project := filepath.Join(fx.root, "app")
	if err := os.Mkdir(project, 0o700); err != nil {
		t.Fatal(err)
	}
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	taskID := "task-archive"
	write := func(path, content string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(project, ".omo", "webchat", "artifacts", taskID, "manifest.json"),
		`{"taskId":"`+taskID+`","rootSessionId":"`+sessionID+`"}`)
	write(filepath.Join(project, ".omo", "webchat", "artifacts", taskID, "summary.md"), "archive me")
	if err := filepath.Walk(project, func(path string, _ os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		return os.Chown(path, testUIDs[alice], testUIDs[alice])
	}); err != nil {
		t.Fatal(err)
	}

	raw := fx.ok(t, privproto.OpRunProjectHooksAs, privproto.RunProjectHooksAsArgs{
		Username: alice, Path: project, SessionID: sessionID,
		SessionAction: privproto.ProjectPreDeleteArchive, RetentionDays: 30,
	})
	var result projecthooks.Result
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	if result.WorktreePath != "" || result.WorktreeCreated || len(result.Messages) != 0 || len(result.Failed) != 0 {
		t.Fatalf("pre-delete archive result = %+v, want an empty successful result", result)
	}
	if _, err := os.Stat(filepath.Join(project, ".omo", "webchat", "archives", sessionID, "artifacts", taskID, "summary.md")); err != nil {
		t.Fatalf("owner-scoped archive did not preserve the task artifact: %v", err)
	}
}

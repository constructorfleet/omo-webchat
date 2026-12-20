//go:build linux

package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func TestRunProjectArtifactPurgeAs_removesOnlyTheDroppedOwnersSessionArtifacts(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	fx.makeHome(t, alice)
	project := filepath.Join(fx.root, "app")
	if err := os.Mkdir(project, 0o700); err != nil {
		t.Fatal(err)
	}
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	otherSessionID := "chat-1123456789abcdef0123456789abcdef"
	write := func(path, content string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(project, ".omo", "webchat", "artifacts", "task-owned", "manifest.json"),
		`{"taskId":"task-owned","rootSessionId":"`+sessionID+`"}`)
	write(filepath.Join(project, ".omo", "webchat", "artifacts", "task-owned", "summary.md"), "owned")
	write(filepath.Join(project, ".omo", "webchat", "artifacts", "task-other", "manifest.json"),
		`{"taskId":"task-other","rootSessionId":"`+otherSessionID+`"}`)
	write(filepath.Join(project, ".omo", "webchat", "artifacts", "task-other", "summary.md"), "other")
	write(filepath.Join(project, ".omo", "webchat", "exports", sessionID, "transcript.jsonl"), "{}")
	if err := filepath.Walk(project, func(path string, _ os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		return os.Chown(path, testUIDs[alice], testUIDs[alice])
	}); err != nil {
		t.Fatal(err)
	}

	raw := fx.ok(t, privproto.OpRunProjectHooksAs, privproto.RunProjectHooksAsArgs{
		Username: alice, Path: project, SessionID: sessionID, SessionAction: privproto.ProjectArtifactPurge,
	})
	var result projecthooks.Result
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	if result.WorktreePath != "" || result.WorktreeCreated || len(result.Messages) != 0 || len(result.Failed) != 0 {
		t.Fatalf("artifact purge result = %+v, want an empty successful result", result)
	}
	for _, path := range []string{
		filepath.Join(project, ".omo", "webchat", "artifacts", "task-owned"),
		filepath.Join(project, ".omo", "webchat", "exports", sessionID),
	} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("owned artifact path %q survived supervisor purge: %v", path, err)
		}
	}
	if _, err := os.Stat(filepath.Join(project, ".omo", "webchat", "artifacts", "task-other", "summary.md")); err != nil {
		t.Fatalf("another session's artifact was removed: %v", err)
	}
}

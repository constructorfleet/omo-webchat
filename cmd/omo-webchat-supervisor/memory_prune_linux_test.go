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

func TestRunProjectMemoryPruneAs_removesSessionRecordsAndKeepsProjectMemory(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	fx.makeHome(t, alice)
	project := filepath.Join(fx.root, "app")
	if err := os.Mkdir(project, 0o700); err != nil {
		t.Fatal(err)
	}
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	write := func(path, content string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	handoff := filepath.Join(project, ".omo", "webchat", "handoffs", "task-one.json")
	memory := filepath.Join(project, ".omo", "memory", "decision.md")
	write(handoff, `{"taskId":"task-one","rootSessionId":"`+sessionID+`"}`)
	write(memory, "Promoted project knowledge.")
	if err := filepath.Walk(project, func(path string, _ os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		return os.Chown(path, testUIDs[alice], testUIDs[alice])
	}); err != nil {
		t.Fatal(err)
	}

	raw := fx.ok(t, privproto.OpRunProjectHooksAs, privproto.RunProjectHooksAsArgs{
		Username: alice, Path: project, SessionID: sessionID, SessionAction: privproto.ProjectMemoryPrune,
	})
	var result projecthooks.Result
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	if result.WorktreePath != "" || result.WorktreeCreated || len(result.Messages) != 0 || len(result.Failed) != 0 {
		t.Fatalf("memory-prune result = %+v, want an empty successful result", result)
	}
	if _, err := os.Lstat(handoff); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("session handoff survived owner-scoped prune: %v", err)
	}
	if _, err := os.Stat(memory); err != nil {
		t.Fatalf("promoted project memory was removed: %v", err)
	}
}

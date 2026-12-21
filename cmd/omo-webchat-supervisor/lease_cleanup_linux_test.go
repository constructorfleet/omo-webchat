//go:build linux

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func TestRunProjectLeaseCleanupAs_removesOnlyTheDroppedOwnersLocks(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	fx.makeHome(t, alice)
	project := filepath.Join(fx.root, "app")
	if err := os.Mkdir(project, 0o700); err != nil {
		t.Fatal(err)
	}
	rootSessionID := "chat-0123456789abcdef0123456789abcdef"
	childSessionID := "chat-1123456789abcdef0123456789abcdef"
	otherSessionID := "chat-2123456789abcdef0123456789abcdef"
	leases := filepath.Join(project, ".omo", "webchat", "leases")
	writeLease := func(resource, sessionID, rootID string) string {
		t.Helper()
		hash := sha256.Sum256([]byte(resource))
		hashText := hex.EncodeToString(hash[:])
		record := map[string]any{
			"version": 1, "resourceHash": hashText, "sessionId": sessionID,
			"rootSessionId": rootID, "acquiredAt": "2026-12-18T00:00:00Z",
		}
		content, err := json.Marshal(record)
		if err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(leases, hashText+".json")
		writeFileFixture(t, path, string(content))
		return path
	}
	rootLease := writeLease("root-resource", rootSessionID, rootSessionID)
	childLease := writeLease("child-resource", childSessionID, "")
	otherLease := writeLease("other-resource", otherSessionID, otherSessionID)
	handoff := filepath.Join(project, ".omo", "webchat", "handoffs", "task-child.json")
	writeFileFixture(t, handoff, `{"rootSessionId":"`+rootSessionID+`","sessionId":"`+childSessionID+`"}`)
	if err := filepath.Walk(project, func(path string, _ os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		return os.Chown(path, testUIDs[alice], testUIDs[alice])
	}); err != nil {
		t.Fatal(err)
	}

	raw := fx.ok(t, privproto.OpRunProjectHooksAs, privproto.RunProjectHooksAsArgs{
		Username: alice, Path: project, SessionID: rootSessionID, SessionAction: privproto.ProjectLeaseCleanup,
	})
	var result projecthooks.Result
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	if result.WorktreePath != "" || result.WorktreeCreated || len(result.Messages) != 0 || len(result.Failed) != 0 {
		t.Fatalf("lease-cleanup result = %+v, want an empty successful result", result)
	}
	for _, path := range []string{rootLease, childLease} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("session-owned lease %q survived owner-scoped cleanup: %v", path, err)
		}
	}
	if _, err := os.Stat(otherLease); err != nil {
		t.Fatalf("another session's lease was removed: %v", err)
	}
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

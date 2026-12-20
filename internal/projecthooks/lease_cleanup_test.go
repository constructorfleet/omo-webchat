package projecthooks

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestCleanupSessionLeasesRemovesRootAndChildLocksOnly(t *testing.T) {
	root := t.TempDir()
	rootSessionID := "chat-0123456789abcdef0123456789abcdef"
	childSessionID := "chat-1123456789abcdef0123456789abcdef"
	otherSessionID := "chat-2123456789abcdef0123456789abcdef"
	leases := filepath.Join(root, ".omo", "webchat", "leases")
	writeLeaseFixture(t, leases, "root-resource", rootSessionID, rootSessionID)
	writeLeaseFixture(t, leases, "child-resource", childSessionID, rootSessionID)
	writeLeaseFixture(t, leases, "legacy-child-resource", childSessionID, "")
	writeLeaseFixture(t, leases, "other-resource", otherSessionID, otherSessionID)
	handoff := filepath.Join(root, ".omo", "webchat", "handoffs", "task-child.json")
	writeLeaseJSONFixture(t, handoff, map[string]any{
		"rootSessionId": rootSessionID,
		"sessionId":     childSessionID,
		"taskId":        "task-child",
	})

	if err := CleanupSessionLeases(context.Background(), root, rootSessionID); err != nil {
		t.Fatalf("CleanupSessionLeases() error = %v", err)
	}
	for _, resource := range []string{"root-resource", "child-resource", "legacy-child-resource"} {
		hash := sha256.Sum256([]byte(resource))
		path := filepath.Join(leases, hex.EncodeToString(hash[:])+".json")
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("session-owned lease %q survived cleanup: %v", resource, err)
		}
	}
	otherHash := sha256.Sum256([]byte("other-resource"))
	if _, err := os.Stat(filepath.Join(leases, hex.EncodeToString(otherHash[:])+".json")); err != nil {
		t.Fatalf("another session's lease was removed: %v", err)
	}
}

func writeLeaseFixture(t *testing.T, directory, resource, sessionID, rootSessionID string) {
	t.Helper()
	hash := sha256.Sum256([]byte(resource))
	record := map[string]any{
		"version":      1,
		"resourceHash": hex.EncodeToString(hash[:]),
		"sessionId":    sessionID,
		"acquiredAt":   "2026-12-18T00:00:00Z",
	}
	if rootSessionID != "" {
		record["rootSessionId"] = rootSessionID
	}
	writeLeaseJSONFixture(t, filepath.Join(directory, hex.EncodeToString(hash[:])+".json"), record)
}

func writeLeaseJSONFixture(t *testing.T, path string, record any) {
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

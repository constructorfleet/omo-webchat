//go:build !linux

package workspaceruntime

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestEnsure_rejects_unsupported_platform_before_registry_creation(t *testing.T) {
	registry := filepath.Join(t.TempDir(), "registry")
	record, err := New(registry, LocalBackend{}).Ensure(context.Background(), Request{
		WorkspaceID:   "ws",
		WorkspaceRoot: t.TempDir(),
		ChatID:        "chat",
		Owner:         "local",
		OwnerKey:      "local",
		AgentDir:      t.TempDir(),
		Mode:          "isolated",
	})
	if !errors.Is(err, ErrUnsupported) || record.Profile.ChatID != "" {
		t.Fatalf("unsupported runtime = %+v, %v", record, err)
	}
	if _, err := os.Stat(registry); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("unsupported runtime created registry: %v", err)
	}
}

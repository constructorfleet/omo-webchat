//go:build linux

package workspaceruntime_test

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	runtime "github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestRuntimeNonGit_ignores_ambient_git_administration(t *testing.T) {
	// Given: an unborn source and unrelated caller Git environment.
	service, req := fixture(t, "unborn")
	t.Setenv("GIT_DIR", filepath.Join(t.TempDir(), "not-the-source"))
	// When
	_, err := service.Ensure(t.Context(), req)
	// Then: fixed Git operations use only the registered repository paths.
	if err != nil {
		t.Fatal(err)
	}
}

func TestRuntimeCreate_retains_failed_snapshot_without_retrying(t *testing.T) {
	// Given: a source symlink escaping the contained snapshot.
	service, req := fixture(t, "empty")
	outside := t.TempDir()
	put(t, filepath.Join(outside, "private.txt"), "outside")
	if err := os.Symlink(outside, filepath.Join(req.WorkspaceRoot, "escape")); err != nil {
		t.Fatal(err)
	}
	// When
	_, err := service.Ensure(t.Context(), req)
	// Then: failed work is registered and never blindly replaced on reopen.
	if !errors.Is(err, runtime.ErrInvalid) {
		t.Fatalf("snapshot admission=%v", err)
	}
	record, err := service.Lookup(req.ChatID)
	if err != nil || record.Status != runtime.Failed {
		t.Fatalf("retained registration=%+v %v", record, err)
	}
	if _, err := service.Ensure(t.Context(), req); !errors.Is(err, runtime.ErrRetained) {
		t.Fatalf("unsafe retry=%v", err)
	}
	if data, err := os.ReadFile(filepath.Join(outside, "private.txt")); err != nil || string(data) != "outside" {
		t.Fatalf("outside changed=%q %v", data, err)
	}
}

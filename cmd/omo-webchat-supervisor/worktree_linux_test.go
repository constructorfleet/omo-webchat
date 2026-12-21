//go:build linux

package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func TestRunProjectWorktreeAs_creates_worktree_for_dropped_owner(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	fx.makeHome(t, alice)
	project := filepath.Join(fx.root, "app")
	if err := os.Mkdir(project, 0o700); err != nil {
		t.Fatal(err)
	}
	runGit := func(args ...string) {
		t.Helper()
		command := exec.CommandContext(t.Context(), "git", args...)
		command.Dir = project
		output, err := command.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v: %s", args, err, output)
		}
	}
	runGit("init", "-b", "main")
	if err := os.WriteFile(filepath.Join(project, "tracked.txt"), []byte("tracked"), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit("add", "tracked.txt")
	runGit("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "base")
	if err := filepath.Walk(project, func(path string, _ os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		return os.Chown(path, testUIDs[alice], testUIDs[alice])
	}); err != nil {
		t.Fatal(err)
	}
	gitPath, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	fx.server.tools.git = gitPath
	sessionID := "chat-0123456789abcdef0123456789abcdef"

	raw := fx.ok(t, privproto.OpRunProjectHooksAs, privproto.RunProjectHooksAsArgs{
		Username: alice, Path: project, WorktreeID: sessionID, WorktreeAction: privproto.ProjectWorktreeCreate,
	})
	var result projecthooks.Result
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	wantPath := filepath.Join(project, ".omo", "worktrees", sessionID)
	if result.WorktreePath != wantPath || !result.WorktreeCreated {
		t.Fatalf("worktree result = %+v, want owner worktree at %q", result, wantPath)
	}
	info, err := os.Stat(wantPath)
	if err != nil {
		t.Fatal(err)
	}
	owner, ok := info.Sys().(*syscall.Stat_t)
	if !ok || int(owner.Uid) != testUIDs[alice] {
		t.Fatalf("worktree owner = %+v, want uid %d", info.Sys(), testUIDs[alice])
	}
	if data, err := os.ReadFile(filepath.Join(wantPath, "tracked.txt")); err != nil || string(data) != "tracked" {
		t.Fatalf("worktree tracked file = %q, %v", data, err)
	}
}

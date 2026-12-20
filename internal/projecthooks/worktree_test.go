package projecthooks

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestCreateWorktree_recovers_existing_session(t *testing.T) {
	root := t.TempDir()
	initWorktreeTestRepo(t, root)
	sessionID := "chat-0123456789abcdef0123456789abcdef"

	created, err := CreateWorktree(t.Context(), "git", root, sessionID, false)
	if err != nil {
		t.Fatal(err)
	}
	if !created.Created || created.Path != filepath.Join(root, ".omo", "worktrees", sessionID) {
		t.Fatalf("CreateWorktree() = %+v, want a new session worktree beneath .omo/worktrees", created)
	}
	recovered, err := CreateWorktree(t.Context(), "git", root, sessionID, false)
	if err != nil {
		t.Fatal(err)
	}
	if recovered.Created || recovered.Path != created.Path {
		t.Fatalf("CreateWorktree(existing) = %+v, want recovery of %q", recovered, created.Path)
	}
}

func TestContainsWorktreeAcceptsCRLFOutput(t *testing.T) {
	path := filepath.Join(t.TempDir(), "session-worktree")
	if !containsWorktree("worktree "+path+"\r\n", path) {
		t.Fatal("containsWorktree() rejected Git's CRLF-terminated worktree output")
	}
}

func TestContainsWorktreeAcceptsEquivalentRegisteredDirectory(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "session-worktree")
	alias := filepath.Join(root, "registered-worktree")
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(path, alias); err != nil {
		t.Skipf("directory symlinks are unavailable: %v", err)
	}
	if !containsWorktree("worktree "+alias+"\n", path) {
		t.Fatal("containsWorktree() rejected a registered path to the same directory")
	}
}

func TestRemoveWorktree_preserves_dirty_session(t *testing.T) {
	root := t.TempDir()
	initWorktreeTestRepo(t, root)
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	worktree, err := CreateWorktree(t.Context(), "git", root, sessionID, false)
	if err != nil {
		t.Fatal(err)
	}

	dirtyFile := filepath.Join(worktree.Path, "session-change.txt")
	if err := os.WriteFile(dirtyFile, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := RemoveWorktree(t.Context(), "git", root, sessionID, false); err == nil {
		t.Fatal("RemoveWorktree() removed a dirty session")
	}
	if _, err := os.Stat(dirtyFile); err != nil {
		t.Fatalf("dirty session content was not preserved: %v", err)
	}
}

func TestRemoveWorktree_removes_clean_session(t *testing.T) {
	root := t.TempDir()
	initWorktreeTestRepo(t, root)
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	worktree, err := CreateWorktree(t.Context(), "git", root, sessionID, false)
	if err != nil {
		t.Fatal(err)
	}

	if err := RemoveWorktree(t.Context(), "git", root, sessionID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(worktree.Path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("clean session worktree still exists: %v", err)
	}
}

func TestCreateWorktree_accepts_project_that_is_already_a_linked_worktree(t *testing.T) {
	parent := t.TempDir()
	main := filepath.Join(parent, "main")
	project := filepath.Join(parent, "project")
	if err := os.Mkdir(main, 0o700); err != nil {
		t.Fatal(err)
	}
	initWorktreeTestRepo(t, main)
	runWorktreeTestGit(t, main, "worktree", "add", "--detach", project, "HEAD")

	created, err := CreateWorktree(t.Context(), "git", project, "chat-fedcba9876543210fedcba9876543210", false)
	if err != nil {
		t.Fatal(err)
	}
	if !created.Created || created.Path != filepath.Join(project, ".omo", "worktrees", "chat-fedcba9876543210fedcba9876543210") {
		t.Fatalf("CreateWorktree() = %+v, want worktree nested beneath the linked project", created)
	}
}

func TestCreateWorktree_shares_project_hooks_and_rules(t *testing.T) {
	root := t.TempDir()
	initWorktreeTestRepo(t, root)
	if err := os.WriteFile(filepath.Join(root, ".gitignore"), []byte(".omo/\n.senpi/\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runWorktreeTestGit(t, root, "add", ".gitignore")
	runWorktreeTestGit(t, root, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "ignore project metadata")
	hooksPath := filepath.Join(root, ".senpi", "hooks.json")
	rulesPath := filepath.Join(root, ".omo", "rules", "CONVENTIONS.md")
	if err := os.MkdirAll(filepath.Dir(hooksPath), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(rulesPath), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(hooksPath, []byte(`{"webchat":{"enabledHooks":["environment-preflight"]}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(rulesPath, []byte("before"), 0o600); err != nil {
		t.Fatal(err)
	}

	worktree, err := CreateWorktree(t.Context(), "git", root, "chat-0123456789abcdef0123456789abcdef", false)
	if err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(hooksPath, []byte(`{"webchat":{"enabledHooks":["context-bootstrap"]}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(rulesPath, []byte("after"), 0o600); err != nil {
		t.Fatal(err)
	}
	if contents, err := os.ReadFile(filepath.Join(worktree.Path, ".senpi", "hooks.json")); err != nil || string(contents) != `{"webchat":{"enabledHooks":["context-bootstrap"]}}` {
		t.Fatalf("session hooks config = %q, %v", contents, err)
	}
	if contents, err := os.ReadFile(filepath.Join(worktree.Path, ".omo", "rules", "CONVENTIONS.md")); err != nil || string(contents) != "after" {
		t.Fatalf("session project rule = %q, %v", contents, err)
	}
	checkpointPath := filepath.Join(root, ".omo", "webchat", "checkpoints", "task-previous.json")
	if err := os.MkdirAll(filepath.Dir(checkpointPath), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(checkpointPath, []byte(`{"status":"partial"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if contents, err := os.ReadFile(filepath.Join(worktree.Path, ".omo", "webchat", "checkpoints", "task-previous.json")); err != nil || string(contents) != `{"status":"partial"}` {
		t.Fatalf("session checkpoint = %q, %v", contents, err)
	}
}

func initWorktreeTestRepo(t *testing.T, root string) {
	t.Helper()
	runWorktreeTestGit(t, root, "init", "-b", "main")
	if err := os.WriteFile(filepath.Join(root, "tracked.txt"), []byte("base"), 0o600); err != nil {
		t.Fatal(err)
	}
	runWorktreeTestGit(t, root, "add", "tracked.txt")
	runWorktreeTestGit(t, root, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "base")
}

func runWorktreeTestGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	command := exec.CommandContext(t.Context(), "git", args...)
	command.Dir = dir
	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v: %s", args, err, output)
	}
}

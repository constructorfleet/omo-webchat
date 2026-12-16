package projecthooks

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func setupClone(t *testing.T) (origin, seed, clone string, git func(string, ...string) string) {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	git = func(cwd string, args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-c", "user.name=Test", "-c", "user.email=test@example.org"}, args...)...)
		cmd.Dir = cwd
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	origin = filepath.Join(dir, "origin.git")
	seed = filepath.Join(dir, "seed")
	clone = filepath.Join(dir, "clone")
	git(dir, "init", "--bare", "-b", "stable", origin)
	git(dir, "init", "-b", "stable", seed)
	git(seed, "commit", "--allow-empty", "-m", "base")
	git(seed, "push", origin, "stable")
	git(dir, "clone", origin, clone)
	git(clone, "switch", "-c", "local")
	return origin, seed, clone, git
}

func TestFetchDefaultBranch(t *testing.T) {
	origin, seed, clone, git := setupClone(t)
	head := git(clone, "rev-parse", "HEAD")
	if err := os.WriteFile(filepath.Join(clone, "dirty"), []byte("local edits"), 0o600); err != nil {
		t.Fatal(err)
	}
	git(clone, "add", "dirty")
	for _, mode := range []string{"symbolic-ref", "remote show"} {
		t.Run(mode, func(t *testing.T) {
			if mode == "remote show" {
				git(clone, "remote", "set-head", "origin", "-d")
			}
			git(seed, "commit", "--allow-empty", "-m", mode)
			git(seed, "push", origin, "stable")
			t.Run("ignore inherited repository", func(t *testing.T) {
				t.Setenv("GIT_COMMON_DIR", filepath.Join(seed, ".git"))
				ctx, cancel := context.WithTimeout(t.Context(), Timeout)
				defer cancel()
				if result, err := Run(ctx, "git", clone, false, []string{"fetchDefaultBranch"}); err != nil || len(result.Failed) != 0 {
					t.Fatalf("fetch: %+v, %v", result, err)
				}
			})
			if git(clone, "rev-parse", "refs/remotes/origin/stable") != git(seed, "rev-parse", "HEAD") {
				t.Fatal("origin/stable did not advance")
			}
			if git(clone, "rev-parse", "HEAD") != head || git(clone, "branch", "--show-current") != "local" ||
				git(clone, "status", "--porcelain") != "A  dirty" || git(clone, "show", ":dirty") != "local edits" {
				t.Fatal("fetch changed local HEAD, index or work tree")
			}
		})
	}
}

func TestNewSessionHooks(t *testing.T) {
	origin, seed, clone, git := setupClone(t)
	check := func(ids []string, want ...Message) {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), Timeout)
		defer cancel()
		got, err := Run(ctx, "git", clone, false, ids)
		if err != nil || len(got.Failed) != 0 || !slices.Equal(got.Messages, want) {
			t.Fatalf("%v: %+v, %v; want %v", ids, got, err, want)
		}
	}
	write := func(dir, name string) {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("test"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	check([]string{"uncommittedChanges", "dependencyChanges"})
	write(clone, "staged")
	git(clone, "add", "staged")
	write(clone, "nested/untracked")
	write(clone, "nested/another")
	check([]string{"uncommittedChanges"}, Message{"uncommittedChanges", "Changed: 1, untracked: 2"})
	for _, subject := range []string{"one", "two", "three", "four", "five"} {
		git(clone, "commit", "--allow-empty", "-m", subject)
	}
	check([]string{"recentCommits"}, Message{"recentCommits", "• five\n• four\n• three\n• two\n• one"})
	for _, name := range []string{"go.mod", "nested/web/package.json", "nested/requirements-dev.txt", "README.md", "notgo.mod"} {
		write(seed, name)
	}
	git(seed, "add", ".")
	git(seed, "commit", "-m", "upstream")
	git(seed, "push", origin, "stable")
	check([]string{"dependencyChanges", "branchDivergence", "fetchDefaultBranch"},
		Message{"branchDivergence", "local: 5 ahead, 1 behind origin/stable"},
		Message{"dependencyChanges", "go.mod\nnested/requirements-dev.txt\nnested/web/package.json"})
	git(clone, "switch", "--detach")
	check([]string{"branchDivergence"}, Message{"branchDivergence", "Detached HEAD: 5 ahead, 1 behind origin/stable"})
}

func TestHookAllowlist(t *testing.T) {
	for _, ids := range [][]string{nil, {"status"}, {"recentCommits", "recentCommits"}} {
		if _, err := Run(t.Context(), "git", t.TempDir(), false, ids); err == nil {
			t.Fatalf("accepted %v", ids)
		}
	}
	for _, result := range []Result{
		{Failed: []string{"unknown"}},
		{Messages: []Message{{"recentCommits", strings.Repeat("x", maxMessage+1)}}},
		{Failed: []string{"recentCommits"}, Messages: []Message{{"recentCommits", "unexpected"}}},
	} {
		if result.ValidFor(IDs()) {
			t.Fatal("accepted invalid worker result")
		}
	}
}

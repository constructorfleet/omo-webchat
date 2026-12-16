//go:build linux

package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestRuntimeNamespace_excludes_runtime_when_source_is_linked_worktree(t *testing.T) {
	// Given: a real unborn linked worktree with private Git administration in a sibling.
	fx, project := runtimeFixture(t)
	runtimeGit(t, project, "init", "-q")
	linked := filepath.Join(fx.root, "linked")
	runtimeGit(t, project, "worktree", "add", "--orphan", "-b", "fixture", linked)
	// When: a runtime is provisioned in the linked checkout.
	fx.ok(t, privproto.OpProvisionRuntime, runtimeRequest(linked))
	// Then: Git's common exclude is honored without creating a source commit.
	runtimeGit(t, linked, "check-ignore", "-q", ".omo/webchat-runtime/v1/")
	if got := runtimeGit(t, project, "status", "--porcelain"); got != "?? .omo/\n" && got != "" {
		t.Fatalf("source files changed: %s", got)
	}
}

func TestRuntimeNamespace_remains_nongit_when_source_is_nongit(t *testing.T) {
	// Given: a non-Git workspace with ordinary source content.
	fx, project := runtimeFixture(t)
	if err := os.WriteFile(filepath.Join(project, "source.txt"), []byte("source"), 0o644); err != nil {
		t.Fatal(err)
	}
	// When: private directories are provisioned.
	fx.ok(t, privproto.OpProvisionRuntime, runtimeRequest(project))
	// Then: the source is not initialized or rewritten.
	if _, err := os.Lstat(filepath.Join(project, ".git")); !os.IsNotExist(err) {
		t.Fatalf("source Git created: %v", err)
	}
	data, err := os.ReadFile(filepath.Join(project, "source.txt"))
	if err != nil || string(data) != "source" {
		t.Fatalf("source changed: %q %v", data, err)
	}
}

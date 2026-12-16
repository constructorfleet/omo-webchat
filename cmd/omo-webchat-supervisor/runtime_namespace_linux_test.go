//go:build linux

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

func runtimeTestAccount() privproto.RuntimeAccount {
	uid, gid := os.Getuid(), os.Getgid()
	if uid == 0 {
		uid, gid = testUIDs[alice], testUIDs[alice]
	}
	return privproto.RuntimeAccount{Username: alice, UID: uid, GID: gid}
}

func runtimeFixture(t *testing.T) (*fixture, string) {
	t.Helper()
	fx := newFixture(t)
	owner := runtimeTestAccount()
	fx.accounts.users[alice] = account{Name: alice, UID: owner.UID, GID: owner.GID}
	fx.server.cfg.UIDMin = min(fx.server.cfg.UIDMin, owner.UID)
	fx.server.cfg.UIDMax = max(fx.server.cfg.UIDMax, owner.UID)
	fx.server.run = execRunner{}
	project := filepath.Join(fx.root, "project")
	for _, dir := range []string{filepath.Join(project, ".omo"), filepath.Join(fx.homes, alice, ".omo", "agent", "sessions")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return fx, project
}

func runtimeRequest(project string) map[string]any {
	owner := runtimeTestAccount()
	return map[string]any{"path": project, "username": alice, "uid": owner.UID, "gid": owner.GID, "chatId": "chat-1", "generation": "gen-1"}
}

func runtimePaths(fx *fixture, project string) []string {
	owner := fmt.Sprintf("%s-%d", alice, runtimeTestAccount().UID)
	chat := filepath.Join(project, ".omo", "webchat-runtime", "v1", owner, "chat-1")
	paths := []string{filepath.Join(chat, "state"), filepath.Join(fx.homes, alice, ".omo", "agent", "sessions", "webchat-private", owner, "chat-1")}
	for _, name := range []string{"repo.git", "worktrees", "tmp", "evidence", "scripts"} {
		paths = append(paths, filepath.Join(chat, "generations", "gen-1", name))
	}
	return paths
}

func assertPrivateRoots(t *testing.T, paths []string) {
	t.Helper()
	for _, path := range paths {
		var stat unix.Stat_t
		if err := unix.Stat(path, &stat); err != nil {
			t.Fatal(err)
		}
		if stat.Mode&0o7777 != 0o700 || int(stat.Uid) != runtimeTestAccount().UID || int(stat.Gid) != runtimeTestAccount().GID {
			t.Errorf("%s mode/owner = %o %d:%d", path, stat.Mode, stat.Uid, stat.Gid)
		}
		if acl := getfacl(t, path); acl != "user::rwx\ngroup::---\nother::---\n\n" {
			t.Errorf("%s ACL = %s", path, acl)
		}
	}
}

func runtimeGit(t *testing.T, project string, args ...string) string {
	t.Helper()
	cmd := exec.Command("/usr/bin/git", append([]string{"-C", project}, args...)...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v: %s", args, err, out)
	}
	return string(out)
}

func TestRuntimeNamespace_provisions_private_roots_when_project_has_inherited_acls(t *testing.T) {
	// Given: the project already has group/default ACLs.
	fx, project := runtimeFixture(t)
	fx.ok(t, privproto.OpApplyACL, aclArgs(project, true, true))
	// When: provisioning creates one runtime generation and durable history.
	fx.ok(t, privproto.Op("provision-runtime"), runtimeRequest(project))
	// Then: every returned-use root has private effective permissions.
	assertPrivateRoots(t, runtimePaths(fx, project))
}

func TestRuntimeNamespace_preserves_git_and_config_when_reprovisioned(t *testing.T) {
	// Given: real source Git, tracked ignore and unrelated .omo config.
	fx, project := runtimeFixture(t)
	runtimeGit(t, project, "init", "-q")
	config := filepath.Join(project, ".omo", "omo.jsonc")
	if err := os.WriteFile(config, []byte("{\"keep\":true}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(project, ".gitignore"), []byte("keep-this\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runtimeGit(t, project, "add", ".gitignore")
	exclude := filepath.Join(project, ".git", "info", "exclude")
	if err := os.WriteFile(exclude, []byte("custom-pattern"), 0o644); err != nil {
		t.Fatal(err)
	}
	fx.ok(t, privproto.Op("provision-runtime"), runtimeRequest(project))
	// When: the same request is replayed.
	fx.ok(t, privproto.Op("provision-runtime"), runtimeRequest(project))
	// Then: exclusion is effective/idempotent and source config stays byte-identical.
	data, err := os.ReadFile(exclude)
	if err != nil || string(data) != "custom-pattern\n.omo/\n" {
		t.Fatalf("exclude = %q, %v", data, err)
	}
	data, err = os.ReadFile(config)
	if err != nil || string(data) != "{\"keep\":true}" {
		t.Fatalf("config = %q, %v", data, err)
	}
	if got := runtimeGit(t, project, "diff", "--", ".gitignore"); got != "" {
		t.Fatalf("tracked ignore changed: %s", got)
	}
	runtimeGit(t, project, "check-ignore", "-q", ".omo/webchat-runtime/v1/")
}

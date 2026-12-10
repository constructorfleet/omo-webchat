//go:build linux

package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func Test_ensure_user_adds_fixed_subordinate_ranges_once(t *testing.T) {
	requireRoot(t)
	const user = "omo-u-nnnnnnnnnn"
	fx := newFixture(t)
	fx.accounts.mu.Lock()
	fx.accounts.groups[user] = 21001
	fx.accounts.mu.Unlock()
	args := privproto.EnsureUserArgs{Username: user, UID: 21001, GID: 21001, Home: filepath.Join(fx.homes, user)}

	fx.ok(t, privproto.OpEnsureUser, args)
	want := []string{"/usr/sbin/usermod", "--add-subuids", "1376321536-1376387071", "--add-subgids", "1376321536-1376387071", user}
	commands := fx.runner.recorded()
	if len(commands) != 2 || !slices.Equal(append([]string{commands[1].Path}, commands[1].Args...), want) {
		t.Fatalf("commands = %+v, want useradd then %q", commands, want)
	}

	// Given both entries on disk, a re-run (container restart) adds nothing.
	entry := []byte(user + ":1376321536:65536\n")
	for _, name := range []string{"subuid", "subgid"} {
		if err := os.WriteFile(filepath.Join(fx.server.subIDDir, name), entry, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	fx.accounts.addUser(user, 21001)
	fx.ok(t, privproto.OpEnsureUser, args)
	if got := fx.runner.recorded(); len(got) != 2 {
		t.Fatalf("re-run commands = %+v, want none added", got[2:])
	}
}

func Test_subordinate_ranges_are_skipped_when_uids_could_collide(t *testing.T) {
	fx := newFixture(t)
	if span, ok := fx.server.subIDRange(20001); !ok || span != "1310785536-1310851071" {
		t.Fatalf("range = %q, %v", span, ok)
	}
	fx.server.cfg.UIDMax = subIDCount - 1
	if _, ok := fx.server.subIDRange(20001); ok {
		t.Fatal("range assigned although managed uids can reach 65535")
	}
}

func Test_runtime_dir_is_private_to_the_engine_user(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	dir, err := fx.server.ensureRuntimeDir(20001, 20001)
	if err != nil || dir != filepath.Join(fx.server.runtimeRoot, "20001") {
		t.Fatalf("runtime dir = %q, %v", dir, err)
	}
	info, err := os.Stat(dir)
	if err != nil || info.Mode().Perm() != 0o700 || ownerUID(t, dir) != 20001 {
		t.Fatalf("runtime dir = %v, %v", info, err)
	}
	fx.server.runtimeRoot = filepath.Join(fx.base, "absent")
	if dir, err := fx.server.ensureRuntimeDir(20001, 20001); err != nil || dir != "" {
		t.Fatalf("absent root = %q, %v; want no runtime dir", dir, err)
	}
}

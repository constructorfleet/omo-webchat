//go:build runtimeqa && linux

package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

func TestRuntimePrivacyReplayKeepsRealUIDsOutOfPrivateBoundaries(t *testing.T) {
	if os.Geteuid() != 0 {
		t.Fatal("two-user ACL proof must run as root inside the contained guest")
	}
	aliceUID, err := strconv.Atoi(os.Getenv("QA_ALICE"))
	if err != nil || aliceUID <= 0 {
		t.Fatalf("invalid QA_ALICE %q", os.Getenv("QA_ALICE"))
	}
	bobUID, err := strconv.Atoi(os.Getenv("QA_BOB"))
	if err != nil || bobUID <= 0 || bobUID == aliceUID {
		t.Fatalf("invalid QA_BOB %q", os.Getenv("QA_BOB"))
	}
	artifacts := os.Getenv("QA_ARTIFACTS")
	if artifacts == "" {
		t.Fatal("QA_ARTIFACTS is required")
	}

	for _, scenario := range []struct {
		name    string
		path    func(*fixture, string) string
		root    func(*fixture, string) string
		control func(*fixture, string) string
	}{
		{
			name: "project-runtime",
			path: func(fx *fixture, _ string) string {
				return filepath.Join(fx.root, "project", ".omo", "webchat-runtime")
			},
			root:    func(fx *fixture, _ string) string { return filepath.Join(fx.root, "project") },
			control: func(fx *fixture, _ string) string { return filepath.Join(fx.root, "project", "shared-control") },
		},
		{
			name: "private-history",
			path: func(fx *fixture, home string) string {
				return filepath.Join(home, ".omo", "agent", "sessions", "webchat-private")
			},
			root: func(_ *fixture, home string) string { return home },
			control: func(_ *fixture, home string) string {
				return filepath.Join(home, ".omo", "agent", "sessions", "shared-control")
			},
		},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			fx := newFixture(t)
			fx.server.run = execRunner{}
			var filesystem unix.Statfs_t
			if err := unix.Statfs(fx.root, &filesystem); err != nil {
				t.Fatal(err)
			}
			if filesystem.Type != 0xef53 {
				t.Fatalf("fixture filesystem type = %#x, want ext4", filesystem.Type)
			}

			home := fx.makeHome(t, alice)
			private := scenario.path(fx, home)
			if err := os.MkdirAll(private, 0o700); err != nil {
				t.Fatal(err)
			}
			parents := []string{filepath.Dir(private)}
			if scenario.name == "project-runtime" {
				parents = append(parents, filepath.Dir(parents[0]))
			}
			for _, parent := range parents {
				if err := os.Chown(parent, aliceUID, aliceUID); err != nil {
					t.Fatal(err)
				}
				if err := os.Chmod(parent, 0o711); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.Chown(private, aliceUID, aliceUID); err != nil {
				t.Fatal(err)
			}
			secret := filepath.Join(private, "canary")
			if err := os.WriteFile(secret, []byte("alice-private-canary"), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.Chown(secret, aliceUID, aliceUID); err != nil {
				t.Fatal(err)
			}
			control := scenario.control(fx, home)
			if err := os.WriteFile(control, []byte("shared-project-control"), 0o600); err != nil {
				t.Fatal(err)
			}
			privateACL, privateFileACL := getfacl(t, private), getfacl(t, secret)

			if got, err := readAsUID(t, bobUID, control); err == nil || !strings.Contains(got, "Permission denied") {
				t.Fatalf("Bob read shared control before ACL replay = %q, %v; want kernel permission denial", got, err)
			}
			fx.ok(t, privproto.OpApplyACL, realUIDACLArgs(scenario.root(fx, home), bobUID))

			if got, err := readAsUID(t, bobUID, control); err != nil || got != "shared-project-control" {
				t.Fatalf("Bob's shared project read = %q, %v", got, err)
			}
			if got, err := readAsUID(t, aliceUID, secret); err != nil || got != "alice-private-canary" {
				t.Fatalf("Alice's private read = %q, %v", got, err)
			}
			if got, err := readAsUID(t, bobUID, secret); err == nil || !strings.Contains(got, "Permission denied") {
				t.Fatalf("Bob read private canary = %q, %v; want kernel permission denial", got, err)
			}
			if got := getfacl(t, private); got != privateACL {
				t.Fatalf("private boundary ACL changed: before=%s after=%s", privateACL, got)
			}
			if got := getfacl(t, secret); got != privateFileACL {
				t.Fatalf("private canary ACL changed: before=%s after=%s", privateFileACL, got)
			}
			record := map[string]any{
				"scenario": scenario.name, "filesystem": "ext4", "aliceUID": aliceUID, "bobUID": bobUID,
				"controlPath": control, "controlReadableByBob": true,
				"privatePath": secret, "privateReadableByAlice": true, "privateDeniedForBob": true,
			}
			raw, err := json.Marshal(record)
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(artifacts, "acl-"+scenario.name+".json"), append(raw, '\n'), 0o600); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func realUIDACLArgs(root string, bobUID int) privproto.ApplyACLArgs {
	return privproto.ApplyACLArgs{
		Path: root, Recursive: true, Default: true,
		Entries: []privproto.ACLEntry{
			{Kind: privproto.ACLUser, Perms: "rwx"},
			{Kind: privproto.ACLGroup, Perms: "---"},
			{Kind: privproto.ACLUser, ID: &bobUID, Perms: "r-x"},
			{Kind: privproto.ACLMask, Perms: "rwx"},
			{Kind: privproto.ACLOther, Perms: "---"},
		},
	}
}

func readAsUID(t *testing.T, uid int, path string) (string, error) {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), "/bin/cat", path)
	cmd.SysProcAttr = &syscall.SysProcAttr{Credential: &syscall.Credential{Uid: uint32(uid), Gid: uint32(uid)}}
	output, err := cmd.CombinedOutput()
	return string(output), err
}

//go:build linux

package main

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func runtimeSocketClient(t *testing.T, fx *fixture) *privhelper.SocketClient {
	t.Helper()
	// Keep the Unix address short even when QA's evidence/fixture root is long.
	dir, err := os.MkdirTemp(os.Getenv("TEMP"), "w-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.RemoveAll(dir); err != nil {
			t.Error(err)
		}
	})
	socket := filepath.Join(dir, "s")
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: socket, Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- fx.server.Serve(ctx, listener) }()
	client := privhelper.NewClient(socket)
	t.Cleanup(func() {
		if err := client.Close(); err != nil {
			t.Error(err)
		}
		cancel()
		select {
		case err := <-done:
			if err != nil {
				t.Error(err)
			}
		case <-time.After(10 * time.Second):
			t.Error("supervisor did not shut down")
		}
	})
	return client
}

func TestRuntimeNamespace_provisioning_surface(t *testing.T) {
	// Given: actual Unix transport, filesystem, ACL executables and source Git.
	// Only account lookup uses the current UID fixture; this is NOT two-UID proof.
	if root := os.Getenv("WORKSPACE_RUNTIME_QA_ROOT"); root != "" {
		t.Setenv("TMPDIR", root)
	}
	fx, project := runtimeFixture(t)
	runtimeGit(t, project, "init", "-q")
	if err := os.WriteFile(filepath.Join(project, ".gitignore"), []byte("preserved\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runtimeGit(t, project, "add", ".gitignore")
	if err := os.WriteFile(filepath.Join(project, ".omo", "config.jsonc"), []byte("{\"keep\":true}"), 0o644); err != nil {
		t.Fatal(err)
	}
	client := runtimeSocketClient(t, fx)
	args := privproto.ProvisionRuntimeArgs{RuntimeAccount: runtimeTestAccount(), Path: project, ChatID: "chat-1", Generation: "gen-1"}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	// When: the service reserves and replays one session through its real client.
	first, err := client.ProvisionRuntime(ctx, args)
	if err != nil {
		t.Fatal(err)
	}
	second, err := client.ProvisionRuntime(ctx, args)
	if err != nil {
		t.Fatal(err)
	}
	// Then: real roots are stable/private; Git ignores only generated data.
	if first != second || first.StateRoot != runtimePaths(fx, project)[0] || first.SessionDir != runtimePaths(fx, project)[1] || first.ArtifactRoot == "" {
		t.Fatalf("runtime roots: %+v -> %+v", first, second)
	}
	assertPrivateRoots(t, runtimePaths(fx, project))
	runtimeGit(t, project, "check-ignore", "-q", ".omo/webchat-runtime/v1/")
	if diff := runtimeGit(t, project, "diff", "--", ".gitignore"); diff != "" {
		t.Fatalf("tracked ignore changed: %s", diff)
	}
	data, err := os.ReadFile(filepath.Join(project, ".omo", "config.jsonc"))
	if err != nil || string(data) != "{\"keep\":true}" {
		t.Fatalf("config changed: %q %v", data, err)
	}
	t.Logf("provisioned over Unix RPC: %+v; effective ACLs verified with getfacl; tracked ignore unchanged", first)
}

func TestRuntimeNamespace_replay_surface(t *testing.T) {
	// Given: provisioned runtime and durable history on the actual service.
	fx, project := runtimeFixture(t)
	client := runtimeSocketClient(t, fx)
	args := privproto.ProvisionRuntimeArgs{RuntimeAccount: runtimeTestAccount(), Path: project, ChatID: "chat-1", Generation: "gen-1"}
	if _, err := client.ProvisionRuntime(t.Context(), args); err != nil {
		t.Fatal(err)
	}
	// When: both broad project and account ACLs are replayed.
	if err := client.ApplyACL(t.Context(), aclArgs(project, true, true)); err != nil {
		t.Fatal(err)
	}
	if err := client.ApplyACL(t.Context(), aclArgs(filepath.Join(fx.homes, alice, ".omo", "agent", "sessions"), true, true)); err != nil {
		t.Fatal(err)
	}
	// Then: neither private namespace changes its effective access/default ACLs.
	assertPrivateRoots(t, runtimePaths(fx, project))
}

func TestRuntimeNamespace_refuses_collision_on_real_socket(t *testing.T) {
	// Given: a user-created namespace and a connected typed client.
	fx, project := runtimeFixture(t)
	if err := os.Mkdir(filepath.Join(project, ".omo", "webchat-runtime"), 0o711); err != nil {
		t.Fatal(err)
	}
	client := runtimeSocketClient(t, fx)
	// When: it asks to reserve the collision.
	_, err := client.ProvisionRuntime(t.Context(), privproto.ProvisionRuntimeArgs{Path: project})
	// Then: rejection survives the wire as a typed error, not success.
	if !errors.Is(err, privhelper.ErrRejected) {
		t.Fatalf("collision result: %v", err)
	}
}

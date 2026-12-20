//go:build linux

package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestPrivateSessionNamespace_keeps_history_when_runtime_generation_changes(t *testing.T) {
	// Given: durable credentials and an existing private session generation.
	fx, project := runtimeFixture(t)
	home := filepath.Join(fx.homes, alice)
	identity := filepath.Join(home, "provider-auth.json")
	if err := os.WriteFile(identity, []byte("durable-identity"), 0o600); err != nil {
		t.Fatal(err)
	}
	args := runtimeRequest(project)
	var first privproto.ProvisionRuntimeResult
	decode(t, fx.ok(t, privproto.OpProvisionRuntime, args), &first)
	transcript := filepath.Join(first.SessionDir, "history.jsonl")
	if err := os.WriteFile(transcript, []byte("durable-transcript"), 0o600); err != nil {
		t.Fatal(err)
	}
	args["generation"] = "gen-2"
	// When: a fresh artifact generation is provisioned.
	var next privproto.ProvisionRuntimeResult
	decode(t, fx.ok(t, privproto.OpProvisionRuntime, args), &next)
	// Then: history/state identity stays stable, only generation artifacts move.
	if first.SessionDir != next.SessionDir || first.StateRoot != next.StateRoot || first.ArtifactRoot == next.ArtifactRoot {
		t.Fatalf("unstable roots: %+v -> %+v", first, next)
	}
	for path, want := range map[string]string{identity: "durable-identity", transcript: "durable-transcript"} {
		data, err := os.ReadFile(path)
		if err != nil || string(data) != want {
			t.Fatalf("durable file %s: %q %v", path, data, err)
		}
	}
}

func TestPrivateSessionNamespace_refuses_history_collision(t *testing.T) {
	for _, kind := range []string{"symlink", "directory"} {
		t.Run(kind, func(t *testing.T) {
			// Given: a pre-existing object under HOME's reserved session name.
			fx, project := runtimeFixture(t)
			path := filepath.Join(fx.homes, alice, ".omo", "agent", "sessions", "webchat-private")
			var err error
			switch kind {
			case "symlink":
				err = os.Symlink(fx.outside, path)
			case "directory":
				err = os.Mkdir(path, 0o700)
			default:
				t.Fatal(kind)
			}
			if err != nil {
				t.Fatal(err)
			}
			// When: provisioning encounters it.
			_, rpcErr := fx.call(t, privproto.OpProvisionRuntime, runtimeRequest(project))
			// Then: no marker or matching mode authorizes adoption.
			if rpcErr == nil {
				t.Fatal("private history collision adopted")
			}
		})
	}
}

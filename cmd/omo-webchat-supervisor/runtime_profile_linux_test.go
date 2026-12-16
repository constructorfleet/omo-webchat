//go:build linux

package main

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestRuntimeOpen_history_matches_sealed_engine_profile(t *testing.T) {
	// Given: the owner/account and real supervisor socket used for provisioning.
	fx, project := runtimeFixture(t)
	// When: provisioning the history directory returned to open_session.
	response := fx.ok(t, privproto.OpProvisionRuntime, runtimeRequest(project))
	var roots privproto.ProvisionRuntimeResult
	if err := json.Unmarshal(response, &roots); err != nil {
		t.Fatal(err)
	}
	// Then: the directory is the sealed engine's owner-private namespace.
	owner := fmt.Sprintf("%s-%d", alice, runtimeTestAccount().UID)
	want := filepath.Join(fx.homes, alice, ".omo", "agent", "sessions", "webchat-private", owner, "chat-1")
	if roots.SessionDir != want {
		t.Fatalf("durable history = %q; sealed engine requires %q", roots.SessionDir, want)
	}
	assertPrivateRoots(t, []string{want})
}

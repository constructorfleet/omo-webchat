package omorpc

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestRuntimeContractEnsureRefusesCustomLauncherBeforeReuse(t *testing.T) {
	// Given: a reachable stock daemon and a launcher pretending to point at OmO.
	daemon := newMockDaemon(t)
	root := t.TempDir()
	launcher := filepath.Join(root, "custom-omo")
	marker := filepath.Join(root, "invoked")
	if err := os.WriteFile(launcher, []byte("#!/bin/sh\n# entry: /misleading/bin/omo.js\ntouch "+marker+"\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	// When: production admission probes an existing endpoint.
	ensured, err := EnsureDaemon(t.Context(), EnsureConfig{RequireApprovedRuntime: true, BinaryPath: launcher, SocketPath: daemon.SocketPath(), AgentDir: root})
	if ensured != nil {
		ensured.Close()
	}
	// Then: typed refusal, no publication, no command/installer execution.
	var refusal *ErrRuntimeContract
	if !errors.As(err, &refusal) {
		t.Fatalf("custom launcher accepted: %v", err)
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("launcher invoked: %v", err)
	}
}

func TestRuntimeContractEnsureReusesOnlyApprovedEpoch(t *testing.T) {
	// Given: an approved selected installation but a stock reachable daemon.
	daemon := newMockDaemon(t)
	contract := runtimeFixture(t)
	// When: reuse is requested through Ensure, not standalone handshake.
	ensured, err := EnsureDaemon(t.Context(), EnsureConfig{RuntimeContract: contract, SocketPath: daemon.SocketPath(), AgentDir: t.TempDir()})
	if ensured != nil {
		ensured.Close()
	}
	// Then: stock reuse fails before an ensured client escapes.
	var refusal *ErrRuntimeContract
	var incompatible *ErrIncompatibleDaemon
	if !errors.As(err, &refusal) && !errors.As(err, &incompatible) {
		t.Fatalf("stock reused: %v", err)
	}
}

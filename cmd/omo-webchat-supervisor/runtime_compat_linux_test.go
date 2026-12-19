//go:build linux

package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestRuntimeNamespace_preserves_version_operation_when_runtime_is_provisioned(t *testing.T) {
	// Given: an installation manifest (no executable engine or package manager).
	fx, project := runtimeFixture(t)
	root := filepath.Join(fx.outside, "lib", "node_modules", "omo-ai")
	entry := filepath.Join(root, "bin", "omo.js")
	if err := os.MkdirAll(filepath.Dir(entry), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(entry, []byte("#!/bin/sh\nexit 99\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "package.json"), []byte(`{"name":"omo-ai","version":"5.1.108"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	fx.server.cfg.OmoBinary = entry
	client := runtimeSocketClient(t, fx)
	if _, err := client.ProvisionRuntime(t.Context(), privproto.ProvisionRuntimeArgs{Path: project}); err != nil {
		t.Fatal(err)
	}
	// When: #152's version operation is used on the same service.
	version, err := client.InstallationVersion(t.Context())
	// Then: the configured installation is still selected.
	if err != nil || version != "5.1.108" {
		t.Fatalf("version = %q, %v", version, err)
	}
}

func TestRuntimeNamespace_preserves_update_dispatch_when_installation_is_unsupported(t *testing.T) {
	// Given: the configured helper is not an OMO installation; npm must never run.
	fx, project := runtimeFixture(t)
	client := runtimeSocketClient(t, fx)
	if _, err := client.ProvisionRuntime(t.Context(), privproto.ProvisionRuntimeArgs{Path: project}); err != nil {
		t.Fatal(err)
	}
	// When: the fixed-purpose updater is called with no caller-controlled args.
	err := client.UpdateInstallation(t.Context())
	// Then: it reaches the updater's installation refusal, not a dropped op.
	var remote *privhelper.RemoteError
	if !errors.As(err, &remote) || remote.Code != privproto.CodeFailed {
		t.Fatalf("update dispatch = %v", err)
	}
}

func TestRuntimeNamespace_rejects_update_arguments_when_caller_supplies_runtime_fields(t *testing.T) {
	for _, op := range []privproto.Op{privproto.OpUpdateInstallation, privproto.OpInstallationVersion} {
		t.Run(string(op), func(t *testing.T) {
			// Given: an allowlisted update-family operation.
			fx := newFixture(t)
			// When: a caller attempts to repurpose it with a runtime path.
			_, rpcErr := fx.call(t, op, map[string]string{"path": fx.root})
			// Then: its empty-argument contract still fails closed.
			mustCode(t, rpcErr, privproto.CodeRejected)
		})
	}
}

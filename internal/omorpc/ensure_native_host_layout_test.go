//go:build unix || darwin || linux

package omorpc

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNodeFallbackUsesSenpiPackageBin(t *testing.T) {
	launcher, root, legacyNative := writeRecognizedLauncherInstall(t, "5.1.108")
	if err := os.Remove(legacyNative); err != nil {
		t.Fatal(err)
	}

	senpiRoot := filepath.Join(root, "node_modules", "@code-yeongyu", "senpi")
	native := filepath.Join(senpiRoot, "dist", "bundle", "cli.js")
	if err := os.MkdirAll(filepath.Dir(native), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(senpiRoot, "package.json"), []byte(`{"bin":{"senpi":"dist/bundle/cli.js"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(native, []byte("#!/bin/sh\nexit 0\n"), 0o700); err != nil {
		t.Fatal(err)
	}

	cfg := EnsureConfig{
		BinaryPath: launcher,
		StateDir:   t.TempDir(),
		Env:        []string{"PATH=/usr/bin:/bin"},
	}
	_, _, adapter, err := nodeFallbackContext(cfg, launcher, nil)
	if err != nil {
		t.Fatalf("nodeFallbackContext with package-declared Senpi executable: %v", err)
	}
	defer os.Remove(adapter)
	wrapper, err := os.ReadFile(adapter)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(wrapper), native) {
		t.Fatalf("fallback adapter does not launch declared Senpi executable %q: %s", native, wrapper)
	}
}

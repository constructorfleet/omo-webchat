//go:build unix

package cutover_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
)

func buildCutoverServer(t *testing.T, repo, binary string) (string, omorpc.RuntimeIdentity) {
	t.Helper()
	root := t.TempDir()
	engineRoot := filepath.Join(root, "engine")
	entry := filepath.Join(engineRoot, "bin", "omo.js")
	if err := os.MkdirAll(filepath.Dir(entry), 0o755); err != nil {
		t.Fatal(err)
	}
	entryBytes := []byte("#!/bin/sh\nexit 1\n")
	if err := os.WriteFile(entry, entryBytes, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(entry, 0o755); err != nil {
		t.Fatal(err)
	}
	entryHash := sha256.Sum256(entryBytes)
	identity := omorpc.RuntimeIdentity{
		ArtifactID:     "cutover-test-artifact-v1",
		ProfileVersion: 1,
		OmoVersion:     "5.1.108",
		OmoSource:      "cutover-test-omo",
		SenpiVersion:   "2026.12.12",
		SenpiSource:    "cutover-test-senpi",
	}
	manifest, err := json.Marshal(struct {
		Files map[string]struct {
			SHA256 string `json:"sha256"`
			Mode   uint32 `json:"mode"`
		} `json:"files"`
	}{Files: map[string]struct {
		SHA256 string `json:"sha256"`
		Mode   uint32 `json:"mode"`
	}{"bin/omo.js": {SHA256: hex.EncodeToString(entryHash[:]), Mode: 0o755}}})
	if err != nil {
		t.Fatal(err)
	}
	manifestHash := sha256.Sum256(manifest)
	if err := os.WriteFile(filepath.Join(engineRoot, "engine-manifest.json"), manifest, 0o644); err != nil {
		t.Fatal(err)
	}
	target := runtime.GOOS + "-" + runtime.GOARCH
	if runtime.GOARCH == "amd64" {
		target = runtime.GOOS + "-x64"
	}
	policy, err := json.Marshal(struct {
		ManifestSHA256 string                 `json:"manifestSha256"`
		Target         string                 `json:"target"`
		Identity       omorpc.RuntimeIdentity `json:"identity"`
	}{ManifestSHA256: hex.EncodeToString(manifestHash[:]), Target: target, Identity: identity})
	if err != nil {
		t.Fatal(err)
	}
	policyPath := filepath.Join(root, "approved-runtime.json")
	if err := os.WriteFile(policyPath, policy, 0o600); err != nil {
		t.Fatal(err)
	}
	overlay, err := json.Marshal(struct {
		Replace map[string]string `json:"Replace"`
	}{Replace: map[string]string{
		filepath.Join(repo, "internal", "omorpc", "approved_runtime.json"): policyPath,
	}})
	if err != nil {
		t.Fatal(err)
	}
	overlayPath := filepath.Join(root, "overlay.json")
	if err := os.WriteFile(overlayPath, overlay, 0o600); err != nil {
		t.Fatal(err)
	}
	build := exec.Command("go", "build", "-overlay="+overlayPath, "-o", binary, "./cmd/server")
	build.Dir = repo
	if output, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build server with sealed cutover fixture: %v\n%s", err, output)
	}
	return entry, identity
}

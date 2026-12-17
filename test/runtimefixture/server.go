package runtimefixture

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

// BuildServer embeds a one-file test approval and returns an inert launcher
// path. Callers must pre-start omorpctest with the returned identity; the
// launcher itself is never executed by these server-boundary tests.
func BuildServer(t *testing.T, repo, binary string) (string, omorpc.RuntimeIdentity) {
	t.Helper()
	root := t.TempDir()
	engineRoot := filepath.Join(root, "engine")
	entry := filepath.Join(engineRoot, "bin", "omo.js")
	if err := os.MkdirAll(filepath.Dir(entry), 0o755); err != nil {
		t.Fatal(err)
	}
	entryBytes := []byte("test-only sealed engine entry\n")
	if err := os.WriteFile(entry, entryBytes, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(entry, 0o755); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(entry)
	if err != nil {
		t.Fatal(err)
	}
	entryHash := sha256.Sum256(entryBytes)
	identity := omorpc.RuntimeIdentity{
		ArtifactID:     "server-boundary-test-artifact-v1",
		ProfileVersion: 1,
		OmoVersion:     "5.1.108",
		OmoSource:      "server-boundary-test-omo",
		SenpiVersion:   "2026.12.12",
		SenpiSource:    "server-boundary-test-senpi",
	}
	manifest, err := json.Marshal(struct {
		Files map[string]struct {
			SHA256 string `json:"sha256"`
			Mode   uint32 `json:"mode"`
		} `json:"files"`
	}{Files: map[string]struct {
		SHA256 string `json:"sha256"`
		Mode   uint32 `json:"mode"`
	}{"bin/omo.js": {SHA256: hex.EncodeToString(entryHash[:]), Mode: uint32(info.Mode().Perm())}}})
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
		t.Fatalf("build server with sealed test fixture: %v\n%s", err, output)
	}
	return entry, identity
}

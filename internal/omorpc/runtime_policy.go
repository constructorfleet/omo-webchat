package omorpc

import (
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
)

//go:embed approved_runtime.json
var approvedRuntimePolicy []byte

// LoadApprovedRuntime selects only a launcher belonging to the pinned release.
// Loading policy never executes a launcher, installer or mutable verification JS.
// Admission subsequently hashes the complete installation on every epoch.
func LoadApprovedRuntime(command string) (*RuntimeContract, error) {
	if command == "" {
		command = "omo"
	}
	selected, err := resolveOmoBinary(command)
	if err != nil {
		return nil, &ErrRuntimeContract{Reason: "launcher_unavailable", Path: command, Cause: err}
	}
	entry, err := filepath.EvalSymlinks(selected)
	if err != nil {
		return nil, &ErrRuntimeContract{Reason: "launcher_unavailable", Path: command, Cause: err}
	}
	if filepath.Base(entry) != "omo.js" {
		if err := launcherForwarderIdentity(selected); err != nil {
			return nil, &ErrRuntimeContract{Reason: "unapproved_launcher", Path: command, Cause: err}
		}
		installation, _, err := resolveLauncherInstallation(selected, os.Environ())
		if err != nil {
			return nil, &ErrRuntimeContract{Reason: "unapproved_launcher", Path: command, Cause: err}
		}
		entry, err = filepath.EvalSymlinks(installation.entry)
		if err != nil {
			return nil, &ErrRuntimeContract{Reason: "unapproved_launcher", Path: command, Cause: err}
		}
	}
	entry, err = filepath.Abs(entry)
	if err != nil {
		return nil, err
	}
	root := filepath.Dir(filepath.Dir(entry))
	if entry != filepath.Join(root, "bin", "omo.js") {
		return nil, &ErrRuntimeContract{Reason: "unapproved_launcher", Path: entry}
	}
	var policy struct {
		ManifestSHA256 string          `json:"manifestSha256"`
		Target         string          `json:"target"`
		Identity       RuntimeIdentity `json:"identity"`
	}
	if err := json.Unmarshal(approvedRuntimePolicy, &policy); err != nil {
		return nil, err
	}
	target := runtime.GOOS + "-" + runtime.GOARCH
	if runtime.GOARCH == "amd64" {
		target = runtime.GOOS + "-x64"
	}
	if target != policy.Target {
		return nil, &ErrRuntimeContract{Reason: "unsupported_target", Path: target}
	}
	raw, err := os.ReadFile(filepath.Join(root, "engine-manifest.json"))
	if err != nil {
		return nil, &ErrRuntimeContract{Reason: "manifest_unavailable", Path: root, Cause: err}
	}
	digest := sha256.Sum256(raw)
	if hex.EncodeToString(digest[:]) != policy.ManifestSHA256 {
		return nil, &ErrRuntimeContract{Reason: "unapproved_manifest", Path: root}
	}
	var manifest struct {
		Files map[string]sealedRuntimeFile `json:"files"`
	}
	if err := json.Unmarshal(raw, &manifest); err != nil {
		return nil, &ErrRuntimeContract{Reason: "invalid_manifest", Path: root, Cause: err}
	}
	return &RuntimeContract{root: root, manifestDigest: policy.ManifestSHA256, identity: policy.Identity, files: manifest.Files}, nil
}

// RuntimeContract returns the immutable selection used by this client so
// dedicated attachments and per-account clients can inherit the same policy.
func (c *Client) RuntimeContract() *RuntimeContract { return c.cfg.RuntimeContract }

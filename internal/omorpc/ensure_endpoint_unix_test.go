//go:build darwin || linux

package omorpc

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The native host supervisor keeps its per-socket state under
// <agentDir>/rpc-host-daemon/<hash>/ and fails to start when the shared parent
// is missing, so a fresh agent directory must hold it when the supervisor launches.
func TestEnsureDaemonCreatesHostDaemonParentBeforeLaunch(t *testing.T) {
	dir := shortEnsureTempDir(t)
	hostDaemonDir := filepath.Join(dir, "rpc-host-daemon")
	marker := filepath.Join(dir, "host-daemon-dir")
	script := writeFakeSupervisor(t, fmt.Sprintf(
		"if [ -d %q ]; then echo present > %q; else echo absent > %q; fi\nexit 99",
		hostDaemonDir, marker, marker))

	ensured, err := EnsureDaemon(context.Background(), EnsureConfig{
		AgentDir:     dir,
		BinaryPath:   script,
		ReadyTimeout: testAwaitTimeout,
		LockTimeout:  testAwaitTimeout,
	})
	if ensured != nil {
		_ = ensured.Close()
		t.Fatal("exiting supervisor returned a handle")
	}
	if err == nil {
		t.Fatal("EnsureDaemon succeeded with an exiting supervisor")
	}
	seen, readErr := os.ReadFile(marker)
	if readErr != nil {
		t.Fatalf("supervisor did not launch: %v (EnsureDaemon: %v)", readErr, err)
	}
	if got := strings.TrimSpace(string(seen)); got != "present" {
		t.Fatalf("%s at supervisor launch: %s", hostDaemonDir, got)
	}
	info, err := os.Stat(hostDaemonDir)
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm&0o077 != 0 {
		t.Fatalf("%s mode = %v, want owner-only", hostDaemonDir, perm)
	}
}

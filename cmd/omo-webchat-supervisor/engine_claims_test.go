package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func Test_clearStaleSessionClaims_removes_only_this_engines_claims(t *testing.T) {
	agentDir := filepath.Join(t.TempDir(), ".omo", "agent")
	daemon := filepath.Join(agentDir, "rpc-host-daemon")
	writeFile := func(path, content string) string {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	endpoint := func(socket string) string {
		t.Helper()
		data, err := json.Marshal(map[string]any{"layout": 2, "endpoint_kind": "rpc_host", "socket": socket})
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	writeFile(filepath.Join(daemon, "engine", "endpoint.json"), endpoint(filepath.Join(agentDir, "rpc", "rpc.sock")))
	stale := writeFile(filepath.Join(daemon, "engine", "reservations", "81bdf57c0faac615.json"), `{"pid":813}`)
	staging := writeFile(filepath.Join(daemon, "engine", "reservations", "81bdf57c0faac615.json.813.tmp"), `{}`)
	writeFile(filepath.Join(daemon, "other", "endpoint.json"), endpoint(filepath.Join(agentDir, ".tmp", "oe-1", "fallback.sock")))
	foreign := writeFile(filepath.Join(daemon, "other", "reservations", "7cd9b27b59e855f2.json"), `{"pid":161677}`)
	unidentified := writeFile(filepath.Join(daemon, "unknown", "reservations", "3c2639af6cd10de5.json"), `{"pid":1}`)

	if err := clearStaleSessionClaims(agentDir); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Fatalf("claim on the engine's socket survived: %v", err)
	}
	for _, kept := range []string{staging, foreign, unidentified} {
		if _, err := os.Stat(kept); err != nil {
			t.Fatalf("%s was removed: %v", kept, err)
		}
	}
}

func Test_clearStaleSessionClaims_accepts_an_agent_dir_without_daemon_state(t *testing.T) {
	if err := clearStaleSessionClaims(filepath.Join(t.TempDir(), ".omo", "agent")); err != nil {
		t.Fatal(err)
	}
}

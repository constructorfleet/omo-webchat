//go:build runtimeqa && linux

package omorpc

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRuntimeContractAdmissionQA(t *testing.T) {
	engine, evidence := os.Getenv("OMORPC_RUNTIME_QA_ENGINE"), os.Getenv("OMORPC_RUNTIME_QA_EVIDENCE")
	if engine == "" || evidence == "" {
		t.Fatal("contained real admission QA environment required")
	}
	root := qaRuntimeRoot(t)
	if err := os.MkdirAll(filepath.Join(root, "h"), 0o700); err != nil {
		t.Fatal(err)
	}
	command := filepath.Join(engine, "bin", "omo.js")
	contract, err := LoadApprovedRuntime(command)
	if err != nil {
		t.Fatal(err)
	}
	cfg := EnsureConfig{RequireApprovedRuntime: true, BinaryPath: command, AgentDir: filepath.Join(root, "a"), StateDir: filepath.Join(root, "s"), WorkingDir: root, Env: qaRuntimeEnv(root), ReadyTimeout: 17 * time.Second}
	var daemon *EnsuredDaemon
	t.Run("approved-spawn", func(t *testing.T) {
		// Given: no prestarted engine or alternate launcher.
		start := time.Now()
		// When: production Ensure selects and starts the approved sealed bundle.
		daemon, err = EnsureDaemon(t.Context(), cfg)
		// Then: the cold epoch is negotiated, owned and compiled from the pinned identity.
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("default cold startup=%s command=%s", time.Since(start), daemon.command)
		if !daemon.Owned || daemon.Client.ProtocolInfo().RuntimeIdentity == nil || *daemon.Client.ProtocolInfo().RuntimeIdentity != contract.identity {
			t.Fatal("approved epoch not published")
		}
	})
	if daemon == nil {
		t.Fatal("cold startup failed")
	}
	t.Cleanup(func() {
		if err := daemon.StopBounded(8 * time.Second); err != nil {
			t.Error(err)
		}
	})
	socket := daemon.Client.SocketPath()
	t.Run("reuse", func(t *testing.T) {
		reused, err := EnsureDaemon(t.Context(), cfg)
		if err != nil {
			t.Fatal(err)
		}
		defer reused.Close()
		if reused.Owned || reused.Client.ProtocolInfo().RuntimeIdentity.ArtifactID != contract.identity.ArtifactID {
			t.Fatal("bad reuse")
		}
	})
	t.Run("dedicated-attach", func(t *testing.T) {
		attached, err := DialWithConfig(t.Context(), socket, Config{RuntimeContract: contract, NoReconnect: true})
		if err != nil {
			t.Fatal(err)
		}
		defer attached.Close()
		if attached.ProtocolInfo().RuntimeIdentity.ArtifactID != contract.identity.ArtifactID {
			t.Fatal("bad attach")
		}
	})
	t.Run("reconnect", func(t *testing.T) {
		old, _ := daemon.Client.CurrentEpoch()
		daemon.Client.FenceEpoch(old)
		if err := daemon.Client.EnsureConnected(t.Context()); err != nil {
			t.Fatal(err)
		}
		next, _ := daemon.Client.CurrentEpoch()
		if next == old || !daemon.Client.EpochCurrent(next) {
			t.Fatal("reconnect not published")
		}
	})
	t.Run("per-user-dial", func(t *testing.T) {
		start := time.Now()
		userSocket := qaBareRuntime(t, engine, root, "per-user-cold")
		if elapsed := time.Since(start); elapsed >= 17*time.Second {
			t.Fatalf("per-user cold readiness exceeded production budget: %s", elapsed)
		}
		t.Logf("actual supervisor-helper cold startup=%s", time.Since(start))
		launcher := qaPerUserLauncher(t, contract, userSocket, filepath.Join(root, "h"))
		client, err := launcher.Ensure(t.Context(), qaRuntimeAccount(filepath.Join(root, "h")))
		if err != nil {
			t.Fatal(err)
		}
		attached, err := launcher.DialAttach(t.Context(), qaRuntimeAccount(filepath.Join(root, "h")))
		if err != nil {
			t.Fatal(err)
		}
		defer attached.Close()
		if client.ProtocolInfo().RuntimeIdentity.ArtifactID != contract.identity.ArtifactID {
			t.Fatal("unapproved per-user epoch")
		}
	})
	t.Run("stock-same-version", func(t *testing.T) {
		stock := os.Getenv("OMORPC_RUNTIME_QA_STOCK")
		if stock == "" {
			t.Fatal("stock fixture required")
		}
		stockSocket := qaBareRuntime(t, stock, root, "stock")
		raw, err := DialWithConfig(t.Context(), stockSocket, Config{NoReconnect: true})
		if err != nil {
			t.Fatal(err)
		}
		version := raw.ServerVersion()
		raw.Close()
		if version != daemon.Client.ServerVersion() {
			t.Fatalf("not same-version: stock=%s approved=%s", version, daemon.Client.ServerVersion())
		}
		rejected, err := DialWithConfig(t.Context(), stockSocket, Config{RuntimeContract: contract})
		if rejected != nil {
			rejected.Close()
		}
		qaRuntimeRefusal(t, err)
	})
	// Own one independent payload copy. Never mutate or hardlink the approved distribution.
	clone := filepath.Join(root, "clone")
	if out, err := exec.Command("cp", "-a", "--reflink=auto", engine, clone).CombinedOutput(); err != nil {
		t.Fatalf("copy fixture: %v: %s", err, out)
	}
	copied, err := LoadApprovedRuntime(filepath.Join(clone, "bin", "omo.js"))
	if err != nil {
		t.Fatal(err)
	}
	t.Run("stale-loaded-daemon", func(t *testing.T) {
		var module string
		matches, err := filepath.Glob(filepath.Join(clone, "node_modules", "@code-yeongyu", "senpi", "dist", "bundle", "chunks", "multi-session-host-*.js"))
		if err != nil {
			t.Fatal(err)
		}
		for _, path := range matches {
			raw, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			if bytes.Contains(raw, []byte(contract.identity.ArtifactID)) {
				module = path
				break
			}
		}
		if module == "" {
			t.Fatal("compiled identity module missing")
		}
		stale := strings.Repeat("0", 64)
		restore := qaChangeRuntime(t, module, func(raw []byte) []byte {
			return bytes.ReplaceAll(raw, []byte(contract.identity.ArtifactID), []byte(stale))
		})
		staleSocket := qaBareRuntime(t, clone, root, "stale")
		raw, err := DialWithConfig(t.Context(), staleSocket, Config{NoReconnect: true})
		if err != nil {
			t.Fatal(err)
		}
		if raw.ProtocolInfo().RuntimeIdentity == nil || raw.ProtocolInfo().RuntimeIdentity.ArtifactID != stale {
			t.Fatal("stale code did not load")
		}
		raw.Close()
		restore()
		if err := copied.verify(t.Context()); err != nil {
			t.Fatalf("installation not restored: %v", err)
		}
		rejected, err := DialWithConfig(t.Context(), staleSocket, Config{RuntimeContract: copied})
		if rejected != nil {
			rejected.Close()
		}
		qaRuntimeRefusal(t, err)
		var refusal *ErrRuntimeContract
		if !errors.As(err, &refusal) || refusal.Reason != "loaded_runtime_mismatch" {
			t.Fatalf("wrong stale failure %v", err)
		}
	})
	bundle := filepath.Join(clone, "node_modules", "@code-yeongyu", "senpi", "dist", "bundle", "cli.js")
	dependencies, err := filepath.Glob(filepath.Join(clone, ".dependencies", "fast-sha256@*", "sha256.js"))
	if err != nil || len(dependencies) != 1 {
		t.Fatalf("dependency fixture missing: %v %v", dependencies, err)
	}
	dependency := dependencies[0]
	for _, scenario := range []struct{ name, path string }{{"modified-dependency", dependency}, {"modified-bundle", bundle}, {"reconnect-drift", dependency}, {"per-user-drift", bundle}} {
		t.Run(scenario.name, func(t *testing.T) {
			var connected *Client
			if scenario.name == "reconnect-drift" {
				connected, err = DialWithConfig(t.Context(), socket, Config{RuntimeContract: copied})
				if err != nil {
					t.Fatal(err)
				}
				defer connected.Close()
			}
			restore := qaChangeRuntime(t, scenario.path, func(raw []byte) []byte { return append(raw, []byte("\n// modified QA fixture\n")...) })
			defer restore()
			switch scenario.name {
			case "reconnect-drift":
				old, _ := connected.CurrentEpoch()
				connected.FenceEpoch(old)
				err = connected.EnsureConnected(t.Context())
			case "per-user-drift":
				launcher := qaPerUserLauncher(t, copied, socket, filepath.Join(root, "h"))
				_, err = launcher.Ensure(t.Context(), qaRuntimeAccount(filepath.Join(root, "h")))
			default:
				rejected, dialErr := DialWithConfig(t.Context(), socket, Config{RuntimeContract: copied})
				if rejected != nil {
					rejected.Close()
				}
				err = dialErr
			}
			qaRuntimeRefusal(t, err)
			var refusal *ErrRuntimeContract
			if !errors.As(err, &refusal) || refusal.Cause == nil || !strings.Contains(refusal.Cause.Error(), "digest mismatch") {
				t.Fatalf("corruption was not detected by content: %v", err)
			}
		})
	}
	for _, scenario := range []string{"misleading-custom-launcher", "wrong-custom-launcher"} {
		t.Run(scenario, func(t *testing.T) {
			marker := filepath.Join(root, "installer-invoked")
			launcher := filepath.Join(root, scenario)
			body := "#!/bin/sh\n# entry: " + command + "\nexec touch " + marker + "\n"
			if err := os.WriteFile(launcher, []byte(body), 0o700); err != nil {
				t.Fatal(err)
			}
			custom := cfg
			custom.BinaryPath = launcher
			if scenario == "wrong-custom-launcher" {
				custom.Env = setEnv(custom.Env, "OMO_BIN", command)
			}
			rejected, err := EnsureDaemon(t.Context(), custom)
			if rejected != nil {
				rejected.Close()
			}
			qaRuntimeRefusal(t, err)
			if _, err := os.Stat(marker); !os.IsNotExist(err) {
				t.Fatalf("installer executed: %v", err)
			}
		})
	}
	if err := copied.verify(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Logf("all fixtures restored; selected artifact=%s", contract.identity.ArtifactID)
}

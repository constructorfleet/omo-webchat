package omorpc

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
)

func runtimeFixture(t *testing.T) *RuntimeContract {
	t.Helper()
	root := t.TempDir()
	payload := []byte("sealed executable fixture")
	if err := os.WriteFile(filepath.Join(root, "bundle.js"), payload, 0o600); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(root, "bundle.js"))
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(payload)
	return &RuntimeContract{root: root, identity: RuntimeIdentity{ArtifactID: "approved", ProfileVersion: 1, OmoSource: "omo", SenpiSource: "senpi"}, files: map[string]sealedRuntimeFile{"bundle.js": {SHA256: hex.EncodeToString(digest[:]), Mode: uint32(info.Mode().Perm())}}}
}

// The wire peer speaks the real handshake; only the independently supplied
// compile-time identity is varied. Transport close is the synchronization event.
func runtimeWire(t *testing.T, info func() ProtocolInfo) func(context.Context) (net.Conn, error) {
	t.Helper()
	return func(context.Context) (net.Conn, error) {
		client, server := net.Pipe()
		t.Cleanup(func() { server.Close() })
		go func() {
			defer server.Close()
			scanner := bufio.NewScanner(server)
			for scanner.Scan() {
				var request struct {
					ID   string `json:"id"`
					Type string `json:"type"`
				}
				if json.Unmarshal(scanner.Bytes(), &request) != nil {
					return
				}
				var data any = map[string]any{}
				if request.Type == CmdGetProtocolInfo {
					data = info()
				}
				if json.NewEncoder(server).Encode(map[string]any{"id": request.ID, "type": "response", "command": request.Type, "success": true, "data": data}) != nil {
					return
				}
			}
		}()
		return client, nil
	}
}

func fixtureProtocol(contract *RuntimeContract) ProtocolInfo {
	identity := contract.identity
	return ProtocolInfo{ProtocolVersion: 1, Capabilities: []string{capMultiSession, capExtensionEvents, "workspace_runtime_v1"}, RuntimeIdentity: &identity}
}

func TestRuntimeContractRejectsUnapprovedEpoch(t *testing.T) {
	for _, scenario := range []string{"stock-same-version", "stale-loaded", "wrong-source", "missing-capability", "wrong-protocol", "modified-bundle"} {
		t.Run(scenario, func(t *testing.T) {
			// Given: a selected sealed installation and an independently varied peer.
			contract := runtimeFixture(t)
			info := fixtureProtocol(contract)
			switch scenario {
			case "stock-same-version":
				info.RuntimeIdentity = nil
			case "stale-loaded":
				info.RuntimeIdentity.ArtifactID = "stale"
			case "wrong-source":
				info.RuntimeIdentity.SenpiSource = "stock"
			case "missing-capability":
				info.Capabilities = []string{capMultiSession, capExtensionEvents}
			case "wrong-protocol":
				info.ProtocolVersion = 2
			case "modified-bundle":
				if err := os.WriteFile(filepath.Join(contract.root, "bundle.js"), []byte("modified"), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			var published atomic.Int32
			// When: the public client negotiates its first epoch.
			client, err := DialWithConfig(t.Context(), "wire", Config{RuntimeContract: contract, Dial: runtimeWire(t, func() ProtocolInfo { return info }), OnEpochChange: func(_, next EpochToken) {
				if next.epoch != nil {
					published.Add(1)
				}
			}})
			if client != nil {
				client.Close()
			}
			// Then: a typed refusal precedes publication.
			var refusal *ErrRuntimeContract
			var incompatible *ErrIncompatibleDaemon
			if !errors.As(err, &refusal) && !errors.As(err, &incompatible) {
				t.Fatalf("accepted %s: client=%v err=%v", scenario, client, err)
			}
			if published.Load() != 0 {
				t.Fatal("unapproved epoch published")
			}
		})
	}
}

func TestRuntimeContractReconnectRevalidatesBeforePublication(t *testing.T) {
	for _, scenario := range []string{"stale-loaded", "modified-bundle"} {
		t.Run(scenario, func(t *testing.T) {
			// Given: an approved first epoch and a synchronously fenced transport.
			contract := runtimeFixture(t)
			var stale atomic.Bool
			client, err := DialWithConfig(t.Context(), "wire", Config{RuntimeContract: contract, ReconnectMaxAttempts: 1, Dial: runtimeWire(t, func() ProtocolInfo {
				info := fixtureProtocol(contract)
				if stale.Load() {
					info.RuntimeIdentity.ArtifactID = "stale"
				}
				return info
			})})
			if err != nil {
				t.Fatal(err)
			}
			defer client.Close()
			token, _ := client.CurrentEpoch()
			client.FenceEpoch(token)
			if scenario == "stale-loaded" {
				stale.Store(true)
			} else {
				if err := os.WriteFile(filepath.Join(contract.root, "bundle.js"), []byte("changed"), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			// When: a new connection epoch is requested.
			err = client.EnsureConnected(t.Context())
			// Then: typed identity failure survives reconnect and no replacement is usable.
			var refusal *ErrRuntimeContract
			if !errors.As(err, &refusal) {
				t.Fatalf("reconnect accepted %s: %v", scenario, err)
			}
			next, _ := client.CurrentEpoch()
			if client.EpochCurrent(next) {
				t.Fatal("replacement epoch published")
			}
		})
	}
}

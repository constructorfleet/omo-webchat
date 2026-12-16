//go:build linux || darwin

package omorpc

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestRuntimeContractPerUserRefusesStockBeforePublication(t *testing.T) {
	// Given: a real brokered Unix descriptor for a stock protocol-compatible peer.
	daemon := newMockDaemon(t)
	contract := runtimeFixture(t)
	supervisor := privhelper.NewFake()
	t.Cleanup(func() { supervisor.Close() })
	if err := supervisor.SetResult(privproto.OpSpawnEngine, privproto.SpawnEngineResult{EngineID: "0123456789abcdef0123456789abcdef", PID: os.Getpid()}); err != nil {
		t.Fatal(err)
	}
	supervisor.SetConnectEngine(func(ctx context.Context, _ privproto.EngineArgs) (*os.File, error) {
		var dialer net.Dialer
		conn, err := dialer.DialContext(ctx, "unix", daemon.SocketPath())
		if err != nil {
			return nil, err
		}
		defer conn.Close()
		return conn.(*net.UnixConn).File()
	})
	launcher := NewEngineLauncher(t.Context(), EngineLauncherConfig{Supervisor: supervisor, Client: Config{RuntimeContract: contract}})
	t.Cleanup(func() { launcher.Close() })
	account := identity.Account{Username: "omo-u-abcdefghij", Home: filepath.Join(t.TempDir(), "home"), UID: os.Getuid(), GID: os.Getgid()}
	// When: the production per-user launch/dial integration negotiates the peer.
	client, err := launcher.Ensure(t.Context(), account)
	if client != nil {
		client.Close()
	}
	// Then: no usable epoch escapes, with a typed refusal and owned teardown.
	var incompatible *ErrIncompatibleDaemon
	var refusal *ErrRuntimeContract
	if !errors.As(err, &incompatible) && !errors.As(err, &refusal) {
		t.Fatalf("stock per-user epoch accepted: %v", err)
	}
	stopped := false
	for _, call := range supervisor.Calls() {
		if call.Op == privproto.OpStopEngine {
			stopped = true
		}
	}
	if !stopped {
		t.Fatal("rejected owned engine was not stopped")
	}
}

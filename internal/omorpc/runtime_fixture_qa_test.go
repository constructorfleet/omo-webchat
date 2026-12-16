//go:build runtimeqa && linux

package omorpc

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func qaRuntimeRoot(t *testing.T) string {
	t.Helper()
	root, err := os.MkdirTemp("", "n6-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.RemoveAll(root); err != nil {
			t.Error(err)
		}
	})
	return root
}

func qaRuntimeEnv(root string) []string {
	env := []string{}
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		if strings.HasPrefix(key, "OMO_") || strings.HasPrefix(key, "SENPI_") || strings.HasPrefix(key, "PI_") {
			continue
		}
		env = append(env, entry)
	}
	for key, value := range map[string]string{"HOME": filepath.Join(root, "h"), "OMO_CODING_AGENT_DIR": filepath.Join(root, "a"), "SENPI_CODING_AGENT_DIR": filepath.Join(root, "a"), "OMO_RUNTIME": "node", "SENPI_RUNTIME": "node", "OMO_DISABLE_POSTHOG": "1"} {
		env = setEnv(env, key, value)
	}
	return env
}

func qaBareRuntime(t *testing.T, engine, root, label string) string {
	t.Helper()
	socket := filepath.Join(root, label+".sock")
	native := filepath.Join(engine, "node_modules", "@code-yeongyu", "senpi", "dist", "bundle", "cli.js")
	cmd := exec.Command("node", native, "--mode", "rpc", "--multi-session", "--listen", "unix://"+socket, "--session-runtime", "in-process", "--extension", filepath.Join(engine, "plugin"))
	if label == "per-user-cold" {
		helper := os.Getenv("OMORPC_RUNTIME_QA_SUPERVISOR")
		if helper == "" {
			t.Fatal("actual supervisor helper binary required")
		}
		cmd = exec.Command(helper, "__approved-engine-exec", filepath.Join(engine, "bin", "omo.js"), "--mode", "rpc", "--multi-session", "--listen", "unix://"+socket)
	}
	cmd.Env = EnsureClientCapabilities(qaRuntimeEnv(root))
	profile, _, err := launcherNativeContextFromRoot(engine)
	if err != nil {
		t.Fatal(err)
	}
	cmd.Env = setEnv(cmd.Env, "SENPI_BRAND", profile)
	cmd.Env = setEnv(cmd.Env, "OMO_NATIVE", "1")
	cmd.Env = setEnv(cmd.Env, "OMO_BIN", filepath.Join(engine, "bin", "omo.js"))
	cmd.Dir = root
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		t.Fatal(err)
	}
	log, err := os.Create(filepath.Join(os.Getenv("OMORPC_RUNTIME_QA_EVIDENCE"), label+".log"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { log.Close() })
	ready := make(chan struct{})
	var once sync.Once
	var readers sync.WaitGroup
	for _, pipe := range []io.Reader{stdout, stderr} {
		readers.Go(func() {
			scanner := bufio.NewScanner(pipe)
			for scanner.Scan() {
				line := scanner.Text()
				fmt.Fprintln(log, line)
				if strings.Contains(line, "rpc listening on") {
					once.Do(func() { close(ready) })
				}
			}
		})
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	exited := make(chan error, 1)
	go func() { exited <- cmd.Wait() }()
	t.Cleanup(func() {
		if err := syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM); err != nil && !errors.Is(err, syscall.ESRCH) {
			t.Error(err)
		}
		select {
		case <-exited:
		case <-time.After(5 * time.Second):
			syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
			<-exited
		}
		readers.Wait()
	})
	select {
	case <-ready:
	case err := <-exited:
		exited <- err
		t.Fatalf("%s exited before readiness: %v", label, err)
	case <-time.After(30 * time.Second):
		t.Fatalf("%s readiness deadline", label)
	}
	return socket
}

func qaPerUserLauncher(t *testing.T, contract *RuntimeContract, socket, home string) *EngineLauncher {
	t.Helper()
	supervisor := privhelper.NewFake()
	t.Cleanup(func() { supervisor.Close() })
	if err := supervisor.SetResult(privproto.OpSpawnEngine, privproto.SpawnEngineResult{EngineID: "0123456789abcdef0123456789abcdef", PID: os.Getpid()}); err != nil {
		t.Fatal(err)
	}
	supervisor.SetConnectEngine(func(ctx context.Context, _ privproto.EngineArgs) (*os.File, error) {
		var dialer net.Dialer
		conn, err := dialer.DialContext(ctx, "unix", socket)
		if err != nil {
			return nil, err
		}
		defer conn.Close()
		return conn.(*net.UnixConn).File()
	})
	launcher := NewEngineLauncher(t.Context(), EngineLauncherConfig{Supervisor: supervisor, Client: Config{RuntimeContract: contract}})
	t.Cleanup(func() {
		if err := launcher.Close(); err != nil {
			t.Error(err)
		}
	})
	return launcher
}

func qaRuntimeAccount(home string) identity.Account {
	return identity.Account{Username: "omo-u-abcdefghij", Home: home, UID: os.Getuid(), GID: os.Getgid()}
}

func qaRuntimeRefusal(t *testing.T, err error) {
	t.Helper()
	var contract *ErrRuntimeContract
	var incompatible *ErrIncompatibleDaemon
	if !errors.As(err, &contract) && !errors.As(err, &incompatible) {
		t.Fatalf("wanted typed admission refusal, got %v", err)
	}
	t.Logf("typed refusal: %T: %v", err, err)
}

func qaChangeRuntime(t *testing.T, path string, change func([]byte) []byte) func() {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, change(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	restore := func() {
		if err := os.WriteFile(path, raw, 0o600); err != nil {
			t.Error(err)
		}
	}
	t.Cleanup(restore)
	return restore
}

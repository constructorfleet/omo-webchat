package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/DevNewbie1826/omo-webchat/test/windowsprobe/profile"
)

func runServerUnsupportedProbe(binary string) (resultErr error) {
	launcher := os.Getenv("WINDOWSPROBE_CHAT_PI_BINARY")
	if !filepath.IsAbs(launcher) {
		return errors.New("WINDOWSPROBE_CHAT_PI_BINARY must name the pinned absolute omo.js entry")
	}
	dir, err := os.MkdirTemp("", "wh")
	if err != nil {
		return err
	}
	defer func() {
		err := profile.RemoveAll(dir)
		fmt.Printf("cleanup: server-profile=%s error=%v\n", dir, err)
		resultErr = errors.Join(resultErr, err)
	}()
	home := filepath.Join(dir, "home")
	agent := filepath.Join(home, ".omo", "agent")
	cmd := exec.Command(binary, "--host", "127.0.0.1", "--port", "0", "--root", dir, "--state-dir", filepath.Join(dir, "state"))
	cmd.Env = isolatedEnv(home, agent)
	cmd.Env = setEnv(cmd.Env, "TH_PASSWORD", "isolated-http-probe")
	cmd.Env = setEnv(cmd.Env, "CHAT_PI_BINARY", launcher)
	// A nested server must re-enter the product launcher, not accidentally
	// consume a parent's unrelated native-host brand profile.
	cmd.Env = setEnv(cmd.Env, "SENPI_BRAND", `{"name":"unrelated-parent"}`)
	logs := &serverReadiness{ready: make(chan string, 1)}
	cmd.Stdout = logs
	cmd.Stderr = logs
	fmt.Printf("server: unsupported Windows target command=%q\n", cmd.Args)
	done, stop, err := startProbeServer(cmd)
	if err != nil {
		return err
	}
	defer func() {
		err := stop()
		fmt.Printf("cleanup: server pid=%d tree-drained=%t error=%v\n", cmd.Process.Pid, err == nil, err)
		resultErr = errors.Join(resultErr, err)
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	select {
	case address := <-logs.ready:
		return fmt.Errorf("server listened on unapproved Windows runtime target at %s", address)
	case err := <-done:
		output := logs.String()
		if err == nil {
			return fmt.Errorf("server exited without refusing the unapproved Windows runtime target: %s", output)
		}
		if !strings.Contains(output, "unsupported_target") || !strings.Contains(output, "windows-x64") {
			return fmt.Errorf("server did not refuse the unapproved Windows runtime target: %w; %s", err, output)
		}
		if strings.Contains(output, "msg=listening ") {
			return fmt.Errorf("server emitted readiness before rejecting Windows runtime: %s", output)
		}
		fmt.Println("server: unsupported Windows runtime refused before listener")
		return nil
	case <-ctx.Done():
		return fmt.Errorf("server unsupported-target refusal: %w; %s", ctx.Err(), logs.String())
	}
}

// The production structured listening record is emitted only after bind. This
// subscribes before Start and joins that exact event, with no polling/sleeps.
type serverReadiness struct {
	mu      sync.Mutex
	pending []byte
	tail    []byte
	ready   chan string
	once    sync.Once
}

func (w *serverReadiness) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.tail = append(w.tail, p...)
	if len(w.tail) > 8192 {
		w.tail = w.tail[len(w.tail)-8192:]
	}
	w.pending = append(w.pending, p...)
	for {
		end := bytes.IndexByte(w.pending, '\n')
		if end < 0 {
			break
		}
		line := string(w.pending[:end])
		w.pending = w.pending[end+1:]
		if !strings.Contains(line, "msg=listening ") {
			continue
		}
		for _, field := range strings.Fields(line) {
			if address, ok := strings.CutPrefix(field, "addr="); ok {
				w.once.Do(func() { w.ready <- strings.Trim(address, `"`) })
			}
		}
	}
	if len(w.pending) > 8192 {
		w.pending = nil
	}
	return len(p), nil
}

func (w *serverReadiness) String() string { w.mu.Lock(); defer w.mu.Unlock(); return string(w.tail) }

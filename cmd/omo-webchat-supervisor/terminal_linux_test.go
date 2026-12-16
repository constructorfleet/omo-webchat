//go:build linux

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func Test_openTerminal_rejects_root_shells_unless_enabled_and_dirs_outside_home_and_root(t *testing.T) {
	fx := newFixture(t)
	cases := map[string]privproto.OpenTerminalArgs{
		"root while disabled": {Root: true, Dir: "/", Cols: 80, Rows: 24},
		"foreign home":        {Username: alice, Dir: filepath.Join(fx.homes, bob), Cols: 80, Rows: 24},
		"outside dir":         {Username: alice, Dir: fx.outside, Cols: 80, Rows: 24},
		"root prefix sibling": {Username: alice, Dir: fx.root + "-sibling", Cols: 80, Rows: 24},
		"unmanaged user":      {Username: "omo-u-zzzzzzzzzz", Dir: filepath.Join(fx.homes, "omo-u-zzzzzzzzzz"), Cols: 80, Rows: 24},
	}
	for name, args := range cases {
		t.Run(name, func(t *testing.T) {
			_, rpcErr := fx.call(t, privproto.OpOpenTerminal, args)
			mustCode(t, rpcErr, privproto.CodeRejected)
		})
	}
}

func openTestTerminal(t *testing.T, fx *fixture, args privproto.OpenTerminalArgs) *os.File {
	t.Helper()
	raw, err := json.Marshal(args)
	if err != nil {
		t.Fatal(err)
	}
	resp, master := fx.server.dispatch(context.Background(), privproto.Request{ID: "t", Op: privproto.OpOpenTerminal, Args: raw})
	if resp.Error != nil {
		t.Fatalf("open-terminal: %s %s", resp.Error.Code, resp.Error.Message)
	}
	if master == nil {
		t.Fatal("open-terminal attached no descriptor")
	}
	t.Cleanup(func() { _ = master.Close() })
	return master
}

func runInTerminal(t *testing.T, master *os.File, command, want string) {
	t.Helper()
	if _, err := master.Write([]byte(command + "\n")); err != nil {
		t.Fatal(err)
	}
	if err := master.SetReadDeadline(time.Now().Add(10 * time.Second)); err != nil {
		t.Fatal(err)
	}
	var seen []byte
	buf := make([]byte, 4096)
	for !bytes.Contains(seen, []byte(want)) {
		n, err := master.Read(buf)
		seen = append(seen, buf[:n]...)
		if errors.Is(err, os.ErrDeadlineExceeded) {
			t.Fatalf("terminal output %q never contained %q", seen, want)
		}
		if err != nil && n == 0 {
			t.Fatalf("read terminal: %v (output %q)", err, seen)
		}
	}
}

func Test_openTerminal_runs_a_login_shell_as_the_user_in_the_requested_dir(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	home := fx.makeHome(t, alice)
	project := filepath.Join(fx.root, "demo")
	if err := os.MkdirAll(project, 0o755); err != nil {
		t.Fatal(err)
	}
	master := openTestTerminal(t, fx, privproto.OpenTerminalArgs{Username: alice, Dir: project, Cols: 132, Rows: 43})
	runInTerminal(t, master, `echo "id=$(id -u) dir=$PWD home=$HOME size=$(stty size)"`,
		"id=20001 dir="+project+" home="+home+" size=43 132")
}

func Test_openTerminal_runs_root_shells_only_when_enabled(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	fx.server.cfg.RootTerminal = true
	master := openTestTerminal(t, fx, privproto.OpenTerminalArgs{Root: true, Dir: fx.outside, Cols: 80, Rows: 24})
	runInTerminal(t, master, `echo "id=$(id -u) dir=$PWD"`, "id=0 dir="+fx.outside)
}

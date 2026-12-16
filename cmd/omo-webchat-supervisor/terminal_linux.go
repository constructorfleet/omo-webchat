//go:build linux

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/creack/pty"
)

const terminalShell = "/bin/bash"

var terminalEnv = []string{"TERM=xterm-256color", "COLORTERM=truecolor"}

// openTerminal starts a login shell on a new pseudo-terminal and hands the
// master back over SCM_RIGHTS. The supervisor keeps no reference to it: when
// the server closes the master the shell gets SIGHUP, and the reaper below
// collects the exit. Disabling a user ends their shells with the rest of
// their processes (kill-user-processes).
func (s *Server) openTerminal(_ context.Context, raw json.RawMessage) (any, *os.File, error) {
	a, err := privproto.DecodeArgs[privproto.OpenTerminalArgs](raw)
	if err != nil {
		return nil, nil, err
	}
	cmd, owner, err := s.terminalCommand(a)
	if err != nil {
		return nil, nil, err
	}
	master, tty, err := openPTY()
	if err != nil {
		return nil, nil, fmt.Errorf("open pty: %w", err)
	}
	defer tty.Close()
	if err := s.prepareTerminal(master, tty, owner, a); err != nil {
		master.Close()
		return nil, nil, err
	}
	cmd.Stdin, cmd.Stdout, cmd.Stderr = tty, tty, tty
	if err := cmd.Start(); err != nil {
		master.Close()
		return nil, nil, fmt.Errorf("start shell: %w", err)
	}
	pid := cmd.Process.Pid
	go func() {
		err := cmd.Wait()
		s.log.Info("terminal exited", "pid", pid, "username", a.Username, "root", a.Root, "err", err)
	}()
	return privproto.OpenTerminalResult{PID: pid, FDAttached: true}, master, nil
}

// prepareTerminal sizes the terminal and gives a user's shell its own tty,
// as login does, so tools that check the tty's owner work.
func (s *Server) prepareTerminal(master, tty *os.File, owner *account, a privproto.OpenTerminalArgs) error {
	if err := pty.Setsize(master, &pty.Winsize{Cols: uint16(a.Cols), Rows: uint16(a.Rows)}); err != nil {
		return fmt.Errorf("size pty: %w", err)
	}
	if owner == nil {
		return nil
	}
	if err := tty.Chown(owner.UID, owner.GID); err != nil {
		return fmt.Errorf("chown tty: %w", err)
	}
	if err := tty.Chmod(0o620); err != nil {
		return fmt.Errorf("chmod tty: %w", err)
	}
	return nil
}

// terminalCommand builds the shell for a. A user's shell runs under the
// account's dropped credentials through the engine-exec helper, so it gets
// an engine's rlimits and environment, and may start only in its home or
// beneath the project root; the chdir itself runs as the user. A root shell
// needs rootTerminal in the config and may start anywhere.
func (s *Server) terminalCommand(a privproto.OpenTerminalArgs) (*exec.Cmd, *account, error) {
	attrs := &syscall.SysProcAttr{Setsid: true, Setctty: true, Ctty: 0}
	if a.Root {
		if !s.cfg.RootTerminal {
			return nil, nil, reject("root terminals are disabled")
		}
		env := append([]string{"HOME=/root", "USER=root", "LOGNAME=root", "SHELL=" + terminalShell,
			"PATH=" + defaultEnginePath, "LANG=C.UTF-8"}, terminalEnv...)
		return &exec.Cmd{Path: terminalShell, Args: []string{terminalShell, "-l"}, Env: env, Dir: a.Dir, SysProcAttr: attrs}, nil, nil
	}
	acct, err := s.managedAccount(a.Username)
	if err != nil {
		return nil, nil, err
	}
	home := filepath.Join(s.cfg.HomesDir, a.Username)
	if !within(home, a.Dir) && !within(s.cfg.RootDir, a.Dir) {
		return nil, nil, reject("dir must be in %s's home or beneath %s", a.Username, s.cfg.RootDir)
	}
	groups, err := s.accounts.GroupIDs(a.Username)
	if err != nil {
		return nil, nil, err
	}
	runtimeDir, err := s.ensureRuntimeDir(acct.UID, acct.GID)
	if err != nil {
		return nil, nil, err
	}
	env := append(buildEngineEnv(engineEnvSpec{
		Username: a.Username, Home: home, AgentDir: filepath.Join(home, ".omo", "agent"),
		Passthrough: s.cfg.EnvPassthrough, Lookup: os.LookupEnv, RuntimeDir: runtimeDir, Podman: s.podman,
	}), terminalEnv...)
	attrs.Credential = &syscall.Credential{Uid: uint32(acct.UID), Gid: uint32(acct.GID), Groups: toUint32(groups)}
	return &exec.Cmd{
		Path: s.helperExe, Args: []string{s.helperExe, roleEngineExec, terminalShell, "-l"},
		Env: env, Dir: a.Dir, SysProcAttr: attrs,
	}, &acct, nil
}

func within(base, path string) bool {
	return path == base || strings.HasPrefix(path, base+"/")
}

//go:build !windows

package api

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

// localTerminals starts shells as the server account, outside multi-user
// mode, where the routes admit admins only.
type localTerminals struct {
	home string
}

func (l localTerminals) OpenTerminal(_ context.Context, req accounts.TerminalRequest) (*os.File, error) {
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/sh"
	}
	cmd := exec.Command(shell, "-l")
	cmd.Dir = req.Dir
	if cmd.Dir == "" {
		cmd.Dir = l.home
	}
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor")
	master, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(req.Cols), Rows: uint16(req.Rows)})
	if err != nil {
		return nil, fmt.Errorf("start shell: %w", err)
	}
	go func() { _ = cmd.Wait() }()
	return master, nil
}

// pollableTerminal replaces master with a non-blocking duplicate registered
// with the runtime poller. creack/pty and descriptor passing both leave the
// master in blocking mode, where Close cannot interrupt a pending Read, so
// a closed socket would not hang up the shell until it printed again.
func pollableTerminal(master *os.File) (*os.File, error) {
	defer master.Close()
	raw, err := master.SyscallConn()
	if err != nil {
		return nil, err
	}
	dup, dupErr := -1, error(nil)
	if err := raw.Control(func(fd uintptr) { dup, dupErr = unix.FcntlInt(fd, unix.F_DUPFD_CLOEXEC, 0) }); err != nil {
		return nil, err
	}
	if dupErr != nil {
		return nil, fmt.Errorf("duplicate terminal: %w", dupErr)
	}
	if err := unix.SetNonblock(dup, true); err != nil {
		return nil, errors.Join(err, unix.Close(dup))
	}
	return os.NewFile(uintptr(dup), "terminal"), nil
}

func resizeTerminal(master *os.File, cols, rows int) error {
	raw, err := master.SyscallConn()
	if err != nil {
		return err
	}
	var ioctlErr error
	err = raw.Control(func(fd uintptr) {
		ioctlErr = unix.IoctlSetWinsize(int(fd), unix.TIOCSWINSZ, &unix.Winsize{Col: uint16(cols), Row: uint16(rows)})
	})
	return errors.Join(err, ioctlErr)
}

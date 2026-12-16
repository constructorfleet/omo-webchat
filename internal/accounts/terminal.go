package accounts

import (
	"context"
	"errors"
	"fmt"
	"os"

	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// ErrTerminalRefused marks a shell the supervisor would not start, such as a
// root shell while its config disables them or a directory outside the
// user's home and the project root.
var ErrTerminalRefused = errors.New("accounts: terminal refused")

const rootHome = "/root"

// TerminalRequest opens a shell for UserID, or a root shell when Root is set.
// An empty Dir starts in the shell user's home.
type TerminalRequest struct {
	UserID string
	Root   bool
	Dir    string
	Cols   uint16
	Rows   uint16
}

// OpenTerminal starts the shell through the supervisor and returns the
// pseudo-terminal's master; closing it hangs up the shell.
func (m *Manager) OpenTerminal(ctx context.Context, req TerminalRequest) (*os.File, error) {
	args := privproto.OpenTerminalArgs{Root: req.Root, Dir: req.Dir, Cols: req.Cols, Rows: req.Rows}
	if req.Root {
		if args.Dir == "" {
			args.Dir = rootHome
		}
	} else {
		account, err := m.homeAccount(req.UserID)
		if err != nil {
			return nil, err
		}
		args.Username = account.Username
		if args.Dir == "" {
			args.Dir = account.Home
		}
	}
	master, err := m.supervisor.OpenTerminal(ctx, args)
	if errors.Is(err, privhelper.ErrRejected) {
		return nil, fmt.Errorf("%w: %w", ErrTerminalRefused, err)
	}
	if err != nil {
		return nil, fmt.Errorf("open terminal: %w", err)
	}
	return master, nil
}

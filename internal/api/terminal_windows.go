package api

import (
	"context"
	"errors"
	"os"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
)

type localTerminals struct {
	home string
}

func (localTerminals) OpenTerminal(context.Context, accounts.TerminalRequest) (*os.File, error) {
	return nil, errors.ErrUnsupported
}

func pollableTerminal(master *os.File) (*os.File, error) { return master, nil }

func resizeTerminal(*os.File, uint16, uint16) error { return errors.ErrUnsupported }

package accounts

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

var (
	ErrToolAuthInvalid     = errors.New("accounts: invalid tool authentication")
	ErrToolAuthUnsupported = errors.New("accounts: unsupported tool authentication")
	ErrToolAuthExternal    = errors.New("accounts: tool authentication service failed")
)

type ToolAuthID string

const ToolAuthGitHub ToolAuthID = "github"

const maxToolAuthCredentialBytes = 4 << 10

type ToolAuth struct {
	Tool       ToolAuthID `json:"tool"`
	Configured bool       `json:"configured"`
	Method     string     `json:"method,omitempty"`
}

type toolAuthDirectory struct {
	account identity.Account
	path    string
	entries []privproto.DirEntry
}

func (m *Manager) ToolAuthStatus(ctx context.Context, userID string, tool ToolAuthID) (ToolAuth, error) {
	if !validToolAuthID(tool) {
		return ToolAuth{}, ErrToolAuthUnsupported
	}
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return ToolAuth{}, err
	}
	configured := toolAuthEntryExists(directory.entries, toolAuthFileName(tool))
	method := ""
	if configured {
		method = "token"
	}
	if tool == ToolAuthGitHub {
		if configured {
			return ToolAuth{Tool: tool, Configured: true, Method: method}, nil
		}
		native, err := m.supervisor.GitHubAuthAs(ctx, privproto.GitHubAuthArgs{
			Username: directory.account.Username, Action: privproto.GitHubAuthStatus,
		})
		if err != nil {
			return ToolAuth{}, errors.Join(
				ErrToolAuthExternal, fmt.Errorf("check GitHub CLI authentication: %w", err),
			)
		}
		if native.Authenticated {
			configured = true
			if method == "" {
				method = "device"
			}
		}
	}
	return ToolAuth{Tool: tool, Configured: configured, Method: method}, nil
}

func (m *Manager) SetToolAuth(ctx context.Context, userID string, tool ToolAuthID, credential string) error {
	if !validToolAuthID(tool) {
		return ErrToolAuthUnsupported
	}
	if !validToolAuthCredential(credential) {
		return ErrToolAuthInvalid
	}
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, true)
	if err != nil {
		return err
	}
	if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
		Username:      directory.account.Username,
		Path:          filepath.Join(directory.path, toolAuthFileName(tool)),
		ContentBase64: base64.StdEncoding.EncodeToString([]byte(credential + "\n")),
		Mode:          0o600,
	}); err != nil {
		return fmt.Errorf("write %s authentication: %w", tool, err)
	}
	return nil
}

func (m *Manager) DeleteToolAuth(ctx context.Context, userID string, tool ToolAuthID) error {
	if !validToolAuthID(tool) {
		return ErrToolAuthUnsupported
	}
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return err
	}
	if tool == ToolAuthGitHub {
		if _, err := m.supervisor.GitHubAuthAs(ctx, privproto.GitHubAuthArgs{
			Username: directory.account.Username, Action: privproto.GitHubAuthLogout,
		}); err != nil {
			return fmt.Errorf("clear GitHub CLI authentication: %w", err)
		}
	}
	if !toolAuthEntryExists(directory.entries, toolAuthFileName(tool)) {
		return nil
	}
	if err := m.supervisor.RemoveAs(ctx, privproto.RemoveAsArgs{
		Username: directory.account.Username,
		Path:     filepath.Join(directory.path, toolAuthFileName(tool)),
	}); err != nil {
		return fmt.Errorf("remove %s authentication: %w", tool, err)
	}
	return nil
}

func (m *Manager) toolAuthDirectory(ctx context.Context, userID string, create bool) (toolAuthDirectory, error) {
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return toolAuthDirectory{}, err
	}
	directory := toolAuthDirectory{
		account: account,
		path:    filepath.Join(account.Home, ".config", "omo-webchat", "tool-auth"),
	}
	current := account.Home
	created := false
	for _, level := range []string{".config", "omo-webchat", "tool-auth"} {
		parent := current
		current = filepath.Join(current, level)
		if !created {
			listing, err := m.supervisor.ListDirAs(ctx, privproto.ListDirAsArgs{
				Username: account.Username,
				Path:     parent,
			})
			if err != nil {
				return toolAuthDirectory{}, fmt.Errorf("list tool authentication parent: %w", err)
			}
			if hasDirectory(listing.Entries, level) {
				continue
			}
		}
		if !create {
			return directory, nil
		}
		if err := m.supervisor.MkdirAs(ctx, privproto.MkdirAsArgs{
			Username: account.Username,
			Path:     current,
			Mode:     0o700,
		}); err != nil {
			return toolAuthDirectory{}, fmt.Errorf("create tool authentication directory: %w", err)
		}
		created = true
	}
	if created {
		return directory, nil
	}
	listing, err := m.supervisor.ListDirAs(ctx, privproto.ListDirAsArgs{
		Username: account.Username,
		Path:     directory.path,
	})
	if err != nil {
		return toolAuthDirectory{}, fmt.Errorf("list tool authentication directory: %w", err)
	}
	directory.entries = listing.Entries
	return directory, nil
}

func validToolAuthID(tool ToolAuthID) bool {
	return tool == ToolAuthGitHub
}

func validToolAuthCredential(credential string) bool {
	if credential == "" || len(credential) > maxToolAuthCredentialBytes {
		return false
	}
	return strings.IndexFunc(credential, func(character rune) bool {
		return character < '!' || character > '~'
	}) == -1
}

func toolAuthFileName(tool ToolAuthID) string {
	switch tool {
	case ToolAuthGitHub:
		return "github.token"
	default:
		return ""
	}
}

func toolAuthEntryExists(entries []privproto.DirEntry, name string) bool {
	for _, entry := range entries {
		if entry.Name == name && (entry.Type == "file" || entry.Type == "symlink") {
			return true
		}
	}
	return false
}

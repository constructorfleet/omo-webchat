package accounts

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

type GiteaAuthAccount struct {
	Host      string `json:"host"`
	User      string `json:"user"`
	Active    bool   `json:"active"`
	Method    string `json:"method"`
	Available bool   `json:"credentialAvailable"`
}

func (m *Manager) ListGiteaAuth(ctx context.Context, userID string) ([]GiteaAuthAccount, error) {
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return nil, err
	}
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	result, err := m.supervisor.GiteaAuthAs(ctx, privproto.GiteaAuthArgs{
		Username: account.Username,
		Action:   privproto.GiteaAuthStatus,
	})
	if err != nil {
		return nil, errors.Join(ErrToolAuthExternal, fmt.Errorf("list Gitea authentication: %w", err))
	}
	return giteaAuthAccounts(result.Accounts), nil
}

func (m *Manager) SetGiteaSSHAuth(
	ctx context.Context,
	userID string,
	host string,
	keyName string,
) ([]GiteaAuthAccount, error) {
	if privproto.ValidateGiteaHost(host) != nil || !validSSHKeyName(keyName) {
		return nil, ErrToolAuthInvalid
	}
	keys, err := m.ListSSHKeys(ctx, userID)
	if err != nil {
		return nil, err
	}
	if !slices.ContainsFunc(keys, func(key SSHKey) bool { return key.Name == keyName }) {
		return nil, ErrSSHKeyMissing
	}
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return nil, err
	}
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	result, err := m.supervisor.GiteaAuthAs(ctx, privproto.GiteaAuthArgs{
		Username: account.Username,
		Action:   privproto.GiteaAuthLoginSSH,
		Host:     host,
		SSHKey:   filepath.Join(account.Home, ".ssh", keyName),
	})
	if err != nil {
		return nil, errors.Join(ErrToolAuthExternal, fmt.Errorf("configure Gitea SSH authentication: %w", err))
	}
	return giteaAuthAccounts(result.Accounts), nil
}

func (m *Manager) DeleteGiteaAuth(ctx context.Context, userID string, host string, user string) ([]GiteaAuthAccount, error) {
	if privproto.ValidateGiteaHost(host) != nil || privproto.ValidateGiteaUser(user) != nil {
		return nil, ErrToolAuthInvalid
	}
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return nil, err
	}
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	result, err := m.supervisor.GiteaAuthAs(ctx, privproto.GiteaAuthArgs{
		Username: account.Username,
		Action:   privproto.GiteaAuthLogout,
		Host:     host,
		User:     user,
	})
	if err != nil {
		return nil, errors.Join(ErrToolAuthExternal, fmt.Errorf("remove Gitea authentication: %w", err))
	}
	return giteaAuthAccounts(result.Accounts), nil
}

func giteaAuthAccounts(values []privproto.GiteaAuthAccount) []GiteaAuthAccount {
	accounts := make([]GiteaAuthAccount, 0, len(values))
	for _, value := range values {
		accounts = append(accounts, GiteaAuthAccount{
			Host: value.Host, User: value.User, Active: value.Active,
			Method: value.Method, Available: value.Available,
		})
	}
	return accounts
}

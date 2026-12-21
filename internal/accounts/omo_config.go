package accounts

import (
	"context"
	"encoding/base64"
	"fmt"
	"path/filepath"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// ReadOmoConfig returns the user's ~/.omo config, read as that user.
func (m *Manager) ReadOmoConfig(ctx context.Context, userID string) (omoconfig.Config, error) {
	m.omoConfigMu.Lock()
	defer m.omoConfigMu.Unlock()
	account, entries, err := m.omoConfigDirectory(ctx, userID)
	if err != nil {
		return omoconfig.Config{}, err
	}
	return m.readOmoConfig(ctx, account, entries)
}

// WriteOmoConfig replaces the user's config when revision still matches the file.
func (m *Manager) WriteOmoConfig(ctx context.Context, userID, content, revision string) (omoconfig.Config, error) {
	if err := omoconfig.ValidateSchema([]byte(content)); err != nil {
		return omoconfig.Config{}, err
	}
	m.omoConfigMu.Lock()
	defer m.omoConfigMu.Unlock()
	account, entries, err := m.omoConfigDirectory(ctx, userID)
	if err != nil {
		return omoconfig.Config{}, err
	}
	current, err := m.readOmoConfig(ctx, account, entries)
	if err != nil {
		return omoconfig.Config{}, err
	}
	if current.Revision != revision {
		return omoconfig.Config{}, omoconfig.ErrConflict
	}
	dir := filepath.Dir(current.Path)
	if entries == nil {
		if err := m.supervisor.MkdirAs(ctx, privproto.MkdirAsArgs{Username: account.Username, Path: dir, Mode: 0o700}); err != nil {
			return omoconfig.Config{}, fmt.Errorf("create omo directory: %w", err)
		}
	}
	if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
		Username: account.Username, Path: current.Path,
		ContentBase64: base64.StdEncoding.EncodeToString([]byte(content)), Mode: 0o600,
	}); err != nil {
		return omoconfig.Config{}, fmt.Errorf("write omo config: %w", err)
	}
	return omoconfig.Config{
		Path: current.Path, Exists: true, Content: content,
		Revision: omoconfig.Revision([]byte(content), true),
	}, nil
}

// omoConfigDirectory lists ~/.omo; nil entries mean the directory is absent.
func (m *Manager) omoConfigDirectory(ctx context.Context, userID string) (identity.Account, []privproto.DirEntry, error) {
	if userID == "local" {
		return identity.Account{}, nil, ErrLocalUser
	}
	account, ok := m.identities.Account(userID)
	if !ok || !account.Provisioned || account.Deleted {
		return identity.Account{}, nil, fmt.Errorf("%w: user %q has no provisioned account", ErrProvisioning, userID)
	}
	home, err := m.supervisor.ListDirAs(ctx, privproto.ListDirAsArgs{Username: account.Username, Path: account.Home})
	if err != nil {
		return identity.Account{}, nil, fmt.Errorf("list home: %w", err)
	}
	if !hasDirectory(home.Entries, omoconfig.DirName) {
		return account, nil, nil
	}
	listing, err := m.supervisor.ListDirAs(ctx, privproto.ListDirAsArgs{
		Username: account.Username, Path: filepath.Join(account.Home, omoconfig.DirName),
	})
	if err != nil {
		return identity.Account{}, nil, fmt.Errorf("list omo directory: %w", err)
	}
	return account, listing.Entries, nil
}

func (m *Manager) readOmoConfig(ctx context.Context, account identity.Account, entries []privproto.DirEntry) (omoconfig.Config, error) {
	isFile := func(name string) bool {
		return slices.ContainsFunc(entries, func(entry privproto.DirEntry) bool {
			return entry.Name == name && entry.Type == "file"
		})
	}
	name := omoconfig.PickFileName(isFile)
	path := filepath.Join(account.Home, omoconfig.DirName, name)
	if !isFile(name) {
		config := omoconfig.Config{Path: path}
		if template, ok := m.defaultOmoConfig(); ok {
			config.Content = template
		}
		return config, nil
	}
	result, err := m.supervisor.ReadFileAs(ctx, privproto.ReadFileAsArgs{
		Username: account.Username, Path: path, MaxBytes: omoconfig.MaxBytes,
	})
	if err != nil {
		return omoconfig.Config{}, fmt.Errorf("read omo config: %w", err)
	}
	content, err := base64.StdEncoding.DecodeString(result.ContentBase64)
	if err != nil {
		return omoconfig.Config{}, fmt.Errorf("decode omo config: %w", err)
	}
	return omoconfig.Config{
		Path: path, Exists: true, Content: string(content),
		Revision: omoconfig.Revision(content, true),
	}, nil
}

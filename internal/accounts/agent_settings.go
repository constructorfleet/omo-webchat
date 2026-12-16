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

// AgentSettings is one user's active global agent settings document.
type AgentSettings struct {
	Path     string `json:"path"`
	Exists   bool   `json:"exists"`
	Content  string `json:"content"`
	Revision string `json:"revision"`
}

// ReadAgentSettings reads the active settings file from the user's agent directory.
func (m *Manager) ReadAgentSettings(ctx context.Context, userID string) (AgentSettings, error) {
	m.agentSettingsMu.Lock()
	defer m.agentSettingsMu.Unlock()

	account, entries, err := m.agentSettingsDirectory(ctx, userID)
	if err != nil {
		return AgentSettings{}, err
	}
	name, err := agentSettingsFileName(entries)
	if err != nil {
		return AgentSettings{}, err
	}
	path := filepath.Join(account.Home, ".omo", "agent", name)
	if !agentFileExists(entries, path) {
		return AgentSettings{Path: path}, nil
	}
	result, err := m.supervisor.ReadFileAs(ctx, privproto.ReadFileAsArgs{
		Username: account.Username, Path: path, MaxBytes: omoconfig.MaxBytes,
	})
	if err != nil {
		return AgentSettings{}, fmt.Errorf("read agent settings: %w", err)
	}
	content, err := base64.StdEncoding.DecodeString(result.ContentBase64)
	if err != nil {
		return AgentSettings{}, fmt.Errorf("decode agent settings: %w", err)
	}
	if len(content) > omoconfig.MaxBytes {
		return AgentSettings{}, omoconfig.ErrTooLarge
	}
	return AgentSettings{
		Path: path, Exists: true, Content: string(content),
		Revision: omoconfig.Revision(content, true),
	}, nil
}

// WriteAgentSettings saves the active settings file if its revision is unchanged.
func (m *Manager) WriteAgentSettings(ctx context.Context, userID, content, revision string) (AgentSettings, error) {
	if err := omoconfig.Validate([]byte(content)); err != nil {
		return AgentSettings{}, err
	}
	m.agentSettingsMu.Lock()
	defer m.agentSettingsMu.Unlock()

	account, entries, err := m.agentSettingsDirectory(ctx, userID)
	if err != nil {
		return AgentSettings{}, err
	}
	name, err := agentSettingsFileName(entries)
	if err != nil {
		return AgentSettings{}, err
	}
	current := AgentSettings{Path: filepath.Join(account.Home, ".omo", "agent", name)}
	if agentFileExists(entries, current.Path) {
		result, err := m.supervisor.ReadFileAs(ctx, privproto.ReadFileAsArgs{
			Username: account.Username, Path: current.Path, MaxBytes: omoconfig.MaxBytes,
		})
		if err != nil {
			return AgentSettings{}, fmt.Errorf("read current agent settings: %w", err)
		}
		currentContent, err := base64.StdEncoding.DecodeString(result.ContentBase64)
		if err != nil {
			return AgentSettings{}, fmt.Errorf("decode current agent settings: %w", err)
		}
		if len(currentContent) > omoconfig.MaxBytes {
			return AgentSettings{}, omoconfig.ErrTooLarge
		}
		current.Revision = omoconfig.Revision(currentContent, true)
	}
	if current.Revision != revision {
		return AgentSettings{}, omoconfig.ErrConflict
	}
	if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
		Username: account.Username, Path: current.Path,
		ContentBase64: base64.StdEncoding.EncodeToString([]byte(content)), Mode: 0o600,
	}); err != nil {
		return AgentSettings{}, fmt.Errorf("write agent settings: %w", err)
	}
	return AgentSettings{
		Path: current.Path, Exists: true, Content: content,
		Revision: omoconfig.Revision([]byte(content), true),
	}, nil
}

func (m *Manager) agentSettingsDirectory(ctx context.Context, userID string) (identity.Account, []privproto.DirEntry, error) {
	return m.accountDirectory(ctx, userID, filepath.Join(".omo", "agent"))
}

// accountDirectory lists dir, relative to a provisioned account's home, as
// that account's user.
func (m *Manager) accountDirectory(ctx context.Context, userID, dir string) (identity.Account, []privproto.DirEntry, error) {
	if userID == "local" {
		return identity.Account{}, nil, ErrLocalUser
	}
	account, ok := m.identities.Account(userID)
	if !ok || !account.Provisioned || account.Deleted {
		return identity.Account{}, nil, fmt.Errorf("%w: user %q has no provisioned account", ErrProvisioning, userID)
	}
	listing, err := m.supervisor.ListDirAs(ctx, privproto.ListDirAsArgs{
		Username: account.Username, Path: filepath.Join(account.Home, dir),
	})
	if err != nil {
		return identity.Account{}, nil, fmt.Errorf("list %s: %w", dir, err)
	}
	return account, listing.Entries, nil
}

func agentSettingsFileName(entries []privproto.DirEntry) (string, error) {
	for _, name := range []string{"settings.jsonc", "settings.json"} {
		entryIndex := slices.IndexFunc(entries, func(entry privproto.DirEntry) bool {
			return entry.Name == name
		})
		if entryIndex < 0 {
			continue
		}
		if entries[entryIndex].Type != "file" {
			return "", omoconfig.ErrSymlink
		}
		return name, nil
	}
	return "settings.json", nil
}

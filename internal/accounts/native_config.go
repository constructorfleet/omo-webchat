package accounts

import (
	"context"
	"encoding/base64"
	"fmt"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/nativeconfig"
	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// NativeConfigWrite identifies an account-owned native config write.
type NativeConfigWrite struct {
	UserID  string
	Kind    string
	Content string
}

// NativeConfig is an account-owned native MCP or LSP document.
type NativeConfig struct {
	Path    string `json:"path"`
	Exists  bool   `json:"exists"`
	Content string `json:"content"`
}

func (m *Manager) ReadNativeConfig(ctx context.Context, userID, kind string) (NativeConfig, error) {
	dir, name, err := nativeconfig.File(kind)
	if err != nil {
		return NativeConfig{}, err
	}
	m.agentSettingsMu.Lock()
	defer m.agentSettingsMu.Unlock()
	account, entries, err := m.accountDirectory(ctx, userID, dir)
	if err != nil {
		return NativeConfig{}, err
	}
	exists, err := nativeConfigFileExists(entries, name)
	if err != nil {
		return NativeConfig{}, err
	}
	path := filepath.Join(account.Home, dir, name)
	if !exists {
		return NativeConfig{Path: path}, nil
	}
	result, err := m.supervisor.ReadFileAs(ctx, privproto.ReadFileAsArgs{Username: account.Username, Path: path, MaxBytes: nativeconfig.MaxBytes})
	if err != nil {
		return NativeConfig{}, fmt.Errorf("read native config: %w", err)
	}
	content, err := base64.StdEncoding.DecodeString(result.ContentBase64)
	if err != nil {
		return NativeConfig{}, fmt.Errorf("decode native config: %w", err)
	}
	if err := nativeconfig.Validate(kind, false, content); err != nil {
		return NativeConfig{}, err
	}
	return NativeConfig{Path: path, Exists: true, Content: string(content)}, nil
}

func nativeConfigFileExists(entries []privproto.DirEntry, name string) (bool, error) {
	for _, entry := range entries {
		if entry.Name != name {
			continue
		}
		if entry.Type != "file" {
			return false, omoconfig.ErrSymlink
		}
		return true, nil
	}
	return false, nil
}

func (m *Manager) WriteNativeConfig(ctx context.Context, request NativeConfigWrite) (NativeConfig, error) {
	dir, name, err := nativeconfig.File(request.Kind)
	if err != nil {
		return NativeConfig{}, err
	}
	if err := nativeconfig.Validate(request.Kind, false, []byte(request.Content)); err != nil {
		return NativeConfig{}, err
	}
	m.agentSettingsMu.Lock()
	defer m.agentSettingsMu.Unlock()
	account, entries, err := m.accountDirectory(ctx, request.UserID, dir)
	if err != nil {
		return NativeConfig{}, err
	}
	if _, err := nativeConfigFileExists(entries, name); err != nil {
		return NativeConfig{}, err
	}
	path := filepath.Join(account.Home, dir, name)
	if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{Username: account.Username, Path: path, ContentBase64: base64.StdEncoding.EncodeToString([]byte(request.Content)), Mode: 0o600}); err != nil {
		return NativeConfig{}, fmt.Errorf("write native config: %w", err)
	}
	return NativeConfig{Path: path, Exists: true, Content: request.Content}, nil
}

package accounts

import (
	"context"
	"encoding/base64"
	"fmt"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

type gcloudAuthFiles struct {
	method          string
	identity        string
	project         string
	credentialName  string
	credential      []byte
	keepLoginConfig bool
}

func (m *Manager) writeGCloudAuth(
	ctx context.Context,
	userID string,
	files gcloudAuthFiles,
) error {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, true)
	if err != nil {
		return err
	}
	managedFiles := []struct {
		name, content string
	}{
		{gcloudProjectFile, files.project + "\n"},
		{gcloudIdentityFile, files.identity + "\n"},
	}
	if files.credentialName != "" {
		managedFiles = append(managedFiles, struct{ name, content string }{
			name: files.credentialName, content: string(files.credential) + "\n",
		})
	}
	for _, file := range managedFiles {
		if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
			Username:      directory.account.Username,
			Path:          filepath.Join(directory.path, file.name),
			ContentBase64: base64.StdEncoding.EncodeToString([]byte(file.content)),
			Mode:          0o600,
		}); err != nil {
			return fmt.Errorf("write gcloud authentication: %w", err)
		}
	}
	kept := map[string]bool{
		gcloudLoginConfigFile:    files.credentialName == gcloudLoginConfigFile || files.keepLoginConfig,
		gcloudServiceAccountFile: files.credentialName == gcloudServiceAccountFile,
	}
	for name, keep := range kept {
		if !keep && toolAuthEntryExists(directory.entries, name) {
			if err := m.supervisor.RemoveAs(ctx, privproto.RemoveAsArgs{
				Username: directory.account.Username,
				Path:     filepath.Join(directory.path, name),
			}); err != nil {
				return fmt.Errorf("replace gcloud authentication: %w", err)
			}
		}
	}
	if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
		Username:      directory.account.Username,
		Path:          filepath.Join(directory.path, gcloudMethodFile),
		ContentBase64: base64.StdEncoding.EncodeToString([]byte(files.method + "\n")),
		Mode:          0o600,
	}); err != nil {
		return fmt.Errorf("write gcloud authentication method: %w", err)
	}
	return nil
}

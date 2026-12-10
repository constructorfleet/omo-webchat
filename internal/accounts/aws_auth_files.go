package accounts

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

var (
	awsAccountPattern = regexp.MustCompile(`^[0-9]{12}$`)
	awsProfilePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`)
	awsRegionPattern  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$`)
	awsRolePattern    = regexp.MustCompile(`^[A-Za-z0-9+=,.@_-]{1,64}$`)
)

type awsAuthFiles struct {
	method      string
	profile     string
	config      string
	credentials string
	ssoState    []byte
}

func (m *Manager) writeAWSAuth(
	ctx context.Context,
	userID string,
	files awsAuthFiles,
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
		{awsConfigFile, files.config},
		{awsProfileFile, files.profile + "\n"},
	}
	if files.credentials != "" {
		managedFiles = append(managedFiles, struct{ name, content string }{
			name: awsCredentialsFile, content: files.credentials,
		})
	}
	if len(files.ssoState) > 0 {
		managedFiles = append(managedFiles, struct{ name, content string }{
			name: awsSSOFile, content: string(files.ssoState),
		})
	}
	for _, file := range managedFiles {
		if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
			Username:      directory.account.Username,
			Path:          filepath.Join(directory.path, file.name),
			ContentBase64: base64.StdEncoding.EncodeToString([]byte(file.content)),
			Mode:          0o600,
		}); err != nil {
			return fmt.Errorf("write AWS authentication: %w", err)
		}
	}
	staleFile := awsCredentialsFile
	if files.credentials != "" {
		staleFile = awsSSOFile
	}
	if toolAuthEntryExists(directory.entries, staleFile) {
		if err := m.supervisor.RemoveAs(ctx, privproto.RemoveAsArgs{
			Username: directory.account.Username,
			Path:     filepath.Join(directory.path, staleFile),
		}); err != nil {
			return fmt.Errorf("replace AWS authentication: %w", err)
		}
	}
	if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
		Username:      directory.account.Username,
		Path:          filepath.Join(directory.path, awsMethodFile),
		ContentBase64: base64.StdEncoding.EncodeToString([]byte(files.method + "\n")),
		Mode:          0o600,
	}); err != nil {
		return fmt.Errorf("write AWS authentication method: %w", err)
	}
	return nil
}

func validAWSStartURL(raw string) bool {
	parsed, err := url.Parse(raw)
	return err == nil && parsed.Scheme == "https" && parsed.Host != "" &&
		parsed.User == nil && parsed.Fragment == ""
}

func awsConfigRegion(config string) string {
	for _, line := range strings.Split(config, "\n") {
		key, value, found := strings.Cut(line, "=")
		if found && strings.TrimSpace(key) == "region" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func validSizedToolAuthCredential(credential string, maxBytes int) bool {
	if credential == "" || len(credential) > maxBytes {
		return false
	}
	return strings.IndexFunc(credential, func(character rune) bool {
		return character < '!' || character > '~'
	}) == -1
}

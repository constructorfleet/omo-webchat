package accounts

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

const (
	glabHostFile   = "glab.host"
	glabMethodFile = "glab.method"
	glabTokenFile  = "glab.token"
)

type GlabAuth struct {
	Host       string `json:"host"`
	Method     string `json:"method"`
	Configured bool   `json:"configured"`
}

func (m *Manager) GlabAuthStatus(ctx context.Context, userID string) (GlabAuth, error) {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return GlabAuth{}, err
	}
	if !toolAuthEntryExists(directory.entries, glabHostFile) ||
		!toolAuthEntryExists(directory.entries, glabTokenFile) {
		return GlabAuth{}, nil
	}
	host, err := m.readToolAuthFile(ctx, directory, glabHostFile, 2048)
	if err != nil {
		return GlabAuth{}, fmt.Errorf("read GitLab host: %w", err)
	}
	if host == "" {
		return GlabAuth{}, nil
	}
	method := "token"
	if toolAuthEntryExists(directory.entries, glabMethodFile) {
		method, err = m.readToolAuthFile(ctx, directory, glabMethodFile, 32)
		if err != nil {
			return GlabAuth{}, fmt.Errorf("read GitLab authentication method: %w", err)
		}
	}
	return GlabAuth{Host: host, Method: method, Configured: true}, nil
}

func (m *Manager) SetGlabAuth(ctx context.Context, userID string, rawHost string, token string) error {
	return m.setGlabAuth(ctx, userID, rawHost, token, "token")
}

func (m *Manager) SetGlabDeviceAuth(
	ctx context.Context,
	userID string,
	rawHost string,
	token string,
) error {
	return m.setGlabAuth(ctx, userID, rawHost, token, "device")
}

func (m *Manager) setGlabAuth(
	ctx context.Context,
	userID string,
	rawHost string,
	token string,
	method string,
) error {
	host, err := normalizeGitLabHost(rawHost)
	if err != nil || !validToolAuthCredential(token) || (method != "token" && method != "device") {
		return ErrToolAuthInvalid
	}
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, true)
	if err != nil {
		return err
	}
	for _, file := range []struct {
		name    string
		content string
	}{
		{name: glabTokenFile, content: token + "\n"},
		{name: glabHostFile, content: host + "\n"},
		{name: glabMethodFile, content: method + "\n"},
	} {
		if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
			Username:      directory.account.Username,
			Path:          filepath.Join(directory.path, file.name),
			ContentBase64: base64.StdEncoding.EncodeToString([]byte(file.content)),
			Mode:          0o600,
		}); err != nil {
			return fmt.Errorf("write GitLab authentication: %w", err)
		}
	}
	return nil
}

func (m *Manager) DeleteGlabAuth(ctx context.Context, userID string) error {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return err
	}
	for _, name := range []string{glabHostFile, glabMethodFile, glabTokenFile} {
		if !toolAuthEntryExists(directory.entries, name) {
			continue
		}
		if err := m.supervisor.RemoveAs(ctx, privproto.RemoveAsArgs{
			Username: directory.account.Username,
			Path:     filepath.Join(directory.path, name),
		}); err != nil {
			return fmt.Errorf("remove GitLab authentication: %w", err)
		}
	}
	return nil
}

func (m *Manager) readToolAuthFile(
	ctx context.Context,
	directory toolAuthDirectory,
	name string,
	maxBytes int,
) (string, error) {
	result, err := m.supervisor.ReadFileAs(ctx, privproto.ReadFileAsArgs{
		Username: directory.account.Username,
		Path:     filepath.Join(directory.path, name),
		MaxBytes: int64(maxBytes),
	})
	if err != nil {
		return "", err
	}
	content, err := base64.StdEncoding.DecodeString(result.ContentBase64)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(content)), nil
}

func normalizeGitLabHost(raw string) (string, error) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil ||
		(parsed.Path != "" && parsed.Path != "/") || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", ErrToolAuthInvalid
	}
	return strings.ToLower(parsed.Host), nil
}

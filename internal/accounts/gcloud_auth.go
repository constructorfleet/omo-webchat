package accounts

import (
	"context"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/mail"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

const (
	gcloudIdentityFile       = "gcloud.identity"
	gcloudMethodFile         = "gcloud.method"
	gcloudProjectFile        = "gcloud.project"
	gcloudServiceAccountFile = "gcloud.service-account.json"
)

var gcloudProjectPattern = regexp.MustCompile(`^[a-z][a-z0-9-]{4,28}[a-z0-9]$`)

type GCloudAuth struct {
	Method     string `json:"method"`
	Identity   string `json:"identity"`
	Project    string `json:"project"`
	Configured bool   `json:"configured"`
}

type GCloudServiceAccountInput struct {
	Project        string
	CredentialJSON string
}

type gcloudAuthFiles struct {
	method         string
	identity       string
	project        string
	credentialName string
	credential     []byte
}

type gcloudServiceAccount struct {
	Type                string `json:"type"`
	ProjectID           string `json:"project_id"`
	PrivateKeyID        string `json:"private_key_id"`
	PrivateKey          string `json:"private_key"`
	ClientEmail         string `json:"client_email"`
	ClientID            string `json:"client_id"`
	AuthURI             string `json:"auth_uri"`
	TokenURI            string `json:"token_uri"`
	AuthProviderCertURL string `json:"auth_provider_x509_cert_url,omitempty"`
	ClientCertURL       string `json:"client_x509_cert_url,omitempty"`
	UniverseDomain      string `json:"universe_domain,omitempty"`
}

func (m *Manager) GCloudAuthStatus(ctx context.Context, userID string) (GCloudAuth, error) {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return GCloudAuth{}, err
	}
	for _, name := range []string{
		gcloudIdentityFile, gcloudMethodFile, gcloudProjectFile, gcloudServiceAccountFile,
	} {
		if !toolAuthEntryExists(directory.entries, name) {
			return GCloudAuth{}, nil
		}
	}
	method, err := m.readToolAuthFile(ctx, directory, gcloudMethodFile, 64)
	if err != nil {
		return GCloudAuth{}, fmt.Errorf("read gcloud authentication method: %w", err)
	}
	identity, err := m.readToolAuthFile(ctx, directory, gcloudIdentityFile, 320)
	if err != nil {
		return GCloudAuth{}, fmt.Errorf("read gcloud identity: %w", err)
	}
	project, err := m.readToolAuthFile(ctx, directory, gcloudProjectFile, 64)
	if err != nil {
		return GCloudAuth{}, fmt.Errorf("read gcloud project: %w", err)
	}
	return GCloudAuth{
		Method: method, Identity: identity, Project: project,
		Configured: method == "service-account" && identity != "" &&
			gcloudProjectPattern.MatchString(project),
	}, nil
}

func (m *Manager) SetGCloudServiceAccountAuth(
	ctx context.Context,
	userID string,
	input GCloudServiceAccountInput,
) error {
	if !gcloudProjectPattern.MatchString(input.Project) {
		return ErrToolAuthInvalid
	}
	var key gcloudServiceAccount
	if err := json.Unmarshal([]byte(input.CredentialJSON), &key); err != nil {
		return errors.Join(ErrToolAuthInvalid, err)
	}
	if err := validateGCloudServiceAccount(key); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(key, "", "  ")
	if err != nil {
		return fmt.Errorf("encode gcloud service account: %w", err)
	}
	return m.writeGCloudAuth(ctx, userID, gcloudAuthFiles{
		method: "service-account", identity: key.ClientEmail, project: input.Project,
		credentialName: gcloudServiceAccountFile, credential: raw,
	})
}

func (m *Manager) DeleteGCloudAuth(ctx context.Context, userID string) error {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return err
	}
	for _, name := range []string{
		gcloudIdentityFile, gcloudMethodFile, gcloudProjectFile, gcloudServiceAccountFile,
	} {
		if !toolAuthEntryExists(directory.entries, name) {
			continue
		}
		if err := m.supervisor.RemoveAs(ctx, privproto.RemoveAsArgs{
			Username: directory.account.Username,
			Path:     filepath.Join(directory.path, name),
		}); err != nil {
			return fmt.Errorf("remove gcloud authentication: %w", err)
		}
	}
	return nil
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
		{files.credentialName, string(files.credential) + "\n"},
		{gcloudProjectFile, files.project + "\n"},
		{gcloudIdentityFile, files.identity + "\n"},
		{gcloudMethodFile, files.method + "\n"},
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
	return nil
}

func validateGCloudServiceAccount(key gcloudServiceAccount) error {
	address, err := mail.ParseAddress(key.ClientEmail)
	if err != nil || address.Address != key.ClientEmail ||
		key.Type != "service_account" || !gcloudProjectPattern.MatchString(key.ProjectID) ||
		key.PrivateKeyID == "" || key.ClientID == "" ||
		key.AuthURI != "https://accounts.google.com/o/oauth2/auth" ||
		key.TokenURI != "https://oauth2.googleapis.com/token" {
		return ErrToolAuthInvalid
	}
	privateKey, err := parsePrivateKey(key.PrivateKey)
	if err != nil {
		return err
	}
	rsaKey, ok := privateKey.(*rsa.PrivateKey)
	if !ok || rsaKey.N.BitLen() < 2048 {
		return ErrToolAuthInvalid
	}
	if key.UniverseDomain == "" {
		key.UniverseDomain = "googleapis.com"
	}
	if key.UniverseDomain != "googleapis.com" ||
		!strings.HasSuffix(key.ClientEmail, ".iam.gserviceaccount.com") {
		return ErrToolAuthInvalid
	}
	for _, raw := range []string{key.AuthProviderCertURL, key.ClientCertURL} {
		if raw == "" {
			continue
		}
		parsed, err := url.Parse(raw)
		if err != nil || parsed.Scheme != "https" ||
			!strings.HasSuffix(parsed.Hostname(), ".googleapis.com") {
			return ErrToolAuthInvalid
		}
	}
	return nil
}

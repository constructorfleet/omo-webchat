package accounts

import (
	"context"
	"encoding/base64"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

const (
	awsConfigFile      = "aws.config"
	awsCredentialsFile = "aws.credentials"
	awsMethodFile      = "aws.method"
	awsProfileFile     = "aws.profile"
)

var (
	awsProfilePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`)
	awsRegionPattern  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$`)
)

type AWSAuth struct {
	Method     string `json:"method"`
	Profile    string `json:"profile"`
	Region     string `json:"region"`
	Configured bool   `json:"configured"`
}

type AWSAPIAuthInput struct {
	Profile         string
	AccessKeyID     string
	SecretAccessKey string
	SessionToken    string
	Region          string
}

func (m *Manager) AWSAuthStatus(ctx context.Context, userID string) (AWSAuth, error) {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return AWSAuth{}, err
	}
	required := []string{awsConfigFile, awsCredentialsFile, awsMethodFile, awsProfileFile}
	for _, name := range required {
		if !toolAuthEntryExists(directory.entries, name) {
			return AWSAuth{}, nil
		}
	}
	method, err := m.readToolAuthFile(ctx, directory, awsMethodFile, 64)
	if err != nil {
		return AWSAuth{}, fmt.Errorf("read AWS authentication method: %w", err)
	}
	profile, err := m.readToolAuthFile(ctx, directory, awsProfileFile, 64)
	if err != nil {
		return AWSAuth{}, fmt.Errorf("read AWS profile: %w", err)
	}
	config, err := m.readToolAuthFile(ctx, directory, awsConfigFile, 16<<10)
	if err != nil {
		return AWSAuth{}, fmt.Errorf("read AWS config: %w", err)
	}
	return AWSAuth{
		Method: method, Profile: profile, Region: awsConfigRegion(config),
		Configured: method == "api-credentials" && awsProfilePattern.MatchString(profile),
	}, nil
}

func (m *Manager) SetAWSAPIAuth(
	ctx context.Context,
	userID string,
	input AWSAPIAuthInput,
) error {
	if !awsProfilePattern.MatchString(input.Profile) || !awsRegionPattern.MatchString(input.Region) ||
		!validToolAuthCredential(input.AccessKeyID) || !validToolAuthCredential(input.SecretAccessKey) ||
		(input.SessionToken != "" && !validSizedToolAuthCredential(input.SessionToken, 16<<10)) {
		return ErrToolAuthInvalid
	}
	credentials := fmt.Sprintf(
		"[%s]\naws_access_key_id = %s\naws_secret_access_key = %s\n",
		input.Profile, input.AccessKeyID, input.SecretAccessKey,
	)
	if input.SessionToken != "" {
		credentials += "aws_session_token = " + input.SessionToken + "\n"
	}
	configSection := input.Profile
	if input.Profile != "default" {
		configSection = "profile " + input.Profile
	}
	config := fmt.Sprintf("[%s]\nregion = %s\n", configSection, input.Region)
	return m.writeAWSAuth(ctx, userID, input.Profile, config, credentials)
}

func (m *Manager) DeleteAWSAuth(ctx context.Context, userID string) error {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return err
	}
	for _, name := range []string{awsConfigFile, awsCredentialsFile, awsMethodFile, awsProfileFile} {
		if !toolAuthEntryExists(directory.entries, name) {
			continue
		}
		if err := m.supervisor.RemoveAs(ctx, privproto.RemoveAsArgs{
			Username: directory.account.Username,
			Path:     filepath.Join(directory.path, name),
		}); err != nil {
			return fmt.Errorf("remove AWS authentication: %w", err)
		}
	}
	return nil
}

func (m *Manager) writeAWSAuth(
	ctx context.Context,
	userID string,
	profile string,
	config string,
	credentials string,
) error {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, true)
	if err != nil {
		return err
	}
	files := []struct {
		name, content string
	}{
		{awsCredentialsFile, credentials},
		{awsConfigFile, config},
		{awsProfileFile, profile + "\n"},
		{awsMethodFile, "api-credentials\n"},
	}
	for _, file := range files {
		if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
			Username:      directory.account.Username,
			Path:          filepath.Join(directory.path, file.name),
			ContentBase64: base64.StdEncoding.EncodeToString([]byte(file.content)),
			Mode:          0o600,
		}); err != nil {
			return fmt.Errorf("write AWS authentication: %w", err)
		}
	}
	return nil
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

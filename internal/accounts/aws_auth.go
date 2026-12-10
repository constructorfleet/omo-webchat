package accounts

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
)

const (
	awsConfigFile      = "aws.config"
	awsCredentialsFile = "aws.credentials"
	awsMethodFile      = "aws.method"
	awsProfileFile     = "aws.profile"
	awsRolesCertFile   = "aws.roles-certificate.pem"
	awsRolesKeyFile    = "aws.roles-private-key.pem"
	awsSSOFile         = "aws.sso.json"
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

type AWSRolesAnywhereInput struct {
	Profile         string
	Region          string
	CertificatePEM  string
	PrivateKeyPEM   string
	TrustAnchorARN  string
	RolesProfileARN string
	RoleARN         string
	SessionDuration int
}

func (m *Manager) AWSAuthStatus(ctx context.Context, userID string) (AWSAuth, error) {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return AWSAuth{}, err
	}
	required := []string{awsConfigFile, awsMethodFile, awsProfileFile}
	for _, name := range required {
		if !toolAuthEntryExists(directory.entries, name) {
			return AWSAuth{}, nil
		}
	}
	method, err := m.readToolAuthFile(ctx, directory, awsMethodFile, 64)
	if err != nil {
		return AWSAuth{}, fmt.Errorf("read AWS authentication method: %w", err)
	}
	switch method {
	case "api-credentials":
		if !toolAuthEntryExists(directory.entries, awsCredentialsFile) {
			return AWSAuth{}, nil
		}
	case "sso":
		if !toolAuthEntryExists(directory.entries, awsSSOFile) {
			return AWSAuth{}, nil
		}
	case "roles-anywhere":
		if !toolAuthEntryExists(directory.entries, awsRolesCertFile) ||
			!toolAuthEntryExists(directory.entries, awsRolesKeyFile) {
			return AWSAuth{}, nil
		}
	default:
		return AWSAuth{}, nil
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
		Configured: awsProfilePattern.MatchString(profile),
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
	return m.writeAWSAuth(ctx, userID, awsAuthFiles{
		method: "api-credentials", profile: input.Profile,
		config: config, credentials: credentials,
	})
}

func (m *Manager) SetAWSSSOAuth(
	ctx context.Context,
	userID string,
	state awssso.State,
) error {
	if !awsProfilePattern.MatchString(state.Profile) ||
		!awsRegionPattern.MatchString(state.SSORegion) ||
		!awsRegionPattern.MatchString(state.Region) ||
		!awsAccountPattern.MatchString(state.AccountID) ||
		!awsRolePattern.MatchString(state.RoleName) ||
		!validAWSStartURL(state.StartURL) ||
		state.ClientID == "" || state.ClientSecret == "" ||
		state.AccessToken == "" || state.AccessTokenExpiresAt.IsZero() {
		return ErrToolAuthInvalid
	}
	raw, err := json.Marshal(state)
	if err != nil {
		return fmt.Errorf("encode AWS SSO authentication: %w", err)
	}
	section := state.Profile
	if state.Profile != "default" {
		section = "profile " + state.Profile
	}
	config := fmt.Sprintf(
		"[%s]\nregion = %s\ncredential_process = /usr/local/bin/omo-tool-auth-helper aws-sso\n",
		section, state.Region,
	)
	return m.writeAWSAuth(ctx, userID, awsAuthFiles{
		method: "sso", profile: state.Profile, config: config, ssoState: raw,
	})
}

func (m *Manager) SetAWSRolesAnywhereAuth(
	ctx context.Context,
	userID string,
	input AWSRolesAnywhereInput,
) error {
	if err := validateAWSRolesAnywhere(input); err != nil {
		return err
	}
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return err
	}
	section := input.Profile
	if input.Profile != "default" {
		section = "profile " + input.Profile
	}
	directory := filepath.Join(account.Home, ".config", "omo-webchat", "tool-auth")
	command := fmt.Sprintf(
		"/usr/local/libexec/aws_signing_helper credential-process"+
			" --certificate %s --private-key %s --trust-anchor-arn %s"+
			" --profile-arn %s --role-arn %s --region %s --session-duration %d",
		filepath.Join(directory, awsRolesCertFile), filepath.Join(directory, awsRolesKeyFile),
		input.TrustAnchorARN, input.RolesProfileARN, input.RoleARN,
		input.Region, input.SessionDuration,
	)
	config := fmt.Sprintf(
		"[%s]\nregion = %s\ncredential_process = %s\n",
		section, input.Region, command,
	)
	return m.writeAWSAuth(ctx, userID, awsAuthFiles{
		method: "roles-anywhere", profile: input.Profile, config: config,
		certificate: input.CertificatePEM, privateKey: input.PrivateKeyPEM,
	})
}

func (m *Manager) DeleteAWSAuth(ctx context.Context, userID string) error {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, false)
	if err != nil {
		return err
	}
	for _, name := range []string{
		awsConfigFile, awsCredentialsFile, awsMethodFile, awsProfileFile,
		awsRolesCertFile, awsRolesKeyFile, awsSSOFile,
	} {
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

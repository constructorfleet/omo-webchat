package accounts

import (
	"bytes"
	"context"
	"crypto"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

var (
	awsAccountPattern        = regexp.MustCompile(`^[0-9]{12}$`)
	awsProfilePattern        = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`)
	awsRegionPattern         = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$`)
	awsRolePattern           = regexp.MustCompile(`^[A-Za-z0-9+=,.@_-]{1,64}$`)
	awsTrustAnchorARNPattern = regexp.MustCompile(
		`^arn:(aws|aws-us-gov|aws-cn):rolesanywhere:([a-z0-9-]+):([0-9]{12}):trust-anchor/[A-Za-z0-9-]+$`,
	)
	awsRolesProfileARNPattern = regexp.MustCompile(
		`^arn:(aws|aws-us-gov|aws-cn):rolesanywhere:([a-z0-9-]+):([0-9]{12}):profile/[A-Za-z0-9-]+$`,
	)
	awsRoleARNPattern = regexp.MustCompile(
		`^arn:(aws|aws-us-gov|aws-cn):iam::([0-9]{12}):role/[A-Za-z0-9+=,.@_/-]+$`,
	)
)

type awsAuthFiles struct {
	method      string
	profile     string
	config      string
	certificate string
	credentials string
	privateKey  string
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
	if files.certificate != "" {
		managedFiles = append(managedFiles,
			struct{ name, content string }{name: awsRolesCertFile, content: files.certificate},
			struct{ name, content string }{name: awsRolesKeyFile, content: files.privateKey},
		)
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
	kept := map[string]bool{
		awsCredentialsFile: files.credentials != "",
		awsSSOFile:         files.ssoState != nil,
		awsRolesCertFile:   files.certificate != "",
		awsRolesKeyFile:    files.privateKey != "",
	}
	for name, keep := range kept {
		if !keep && toolAuthEntryExists(directory.entries, name) {
			if err := m.supervisor.RemoveAs(ctx, privproto.RemoveAsArgs{
				Username: directory.account.Username,
				Path:     filepath.Join(directory.path, name),
			}); err != nil {
				return fmt.Errorf("replace AWS authentication: %w", err)
			}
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

func validateAWSRolesAnywhere(input AWSRolesAnywhereInput) error {
	trust := awsTrustAnchorARNPattern.FindStringSubmatch(input.TrustAnchorARN)
	profile := awsRolesProfileARNPattern.FindStringSubmatch(input.RolesProfileARN)
	role := awsRoleARNPattern.FindStringSubmatch(input.RoleARN)
	if !awsProfilePattern.MatchString(input.Profile) ||
		!awsRegionPattern.MatchString(input.Region) ||
		input.SessionDuration < 900 || input.SessionDuration > 43200 ||
		len(trust) == 0 || len(profile) == 0 || len(role) == 0 ||
		trust[1] != profile[1] || trust[1] != role[1] ||
		trust[2] != input.Region || profile[2] != input.Region ||
		trust[3] != profile[3] || trust[3] != role[2] {
		return ErrToolAuthInvalid
	}
	certificate, err := parseCertificate(input.CertificatePEM)
	if err != nil {
		return err
	}
	signer, err := parsePrivateKey(input.PrivateKeyPEM)
	if err != nil {
		return err
	}
	certificateKey, err := x509.MarshalPKIXPublicKey(certificate.PublicKey)
	if err != nil {
		return errors.Join(ErrToolAuthInvalid, err)
	}
	privateKey, err := x509.MarshalPKIXPublicKey(signer.Public())
	if err != nil || !bytes.Equal(certificateKey, privateKey) {
		return errors.Join(ErrToolAuthInvalid, err)
	}
	return nil
}

func parseCertificate(raw string) (*x509.Certificate, error) {
	block, rest := pem.Decode([]byte(raw))
	if block == nil || block.Type != "CERTIFICATE" || strings.TrimSpace(string(rest)) != "" {
		return nil, ErrToolAuthInvalid
	}
	certificate, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return nil, errors.Join(ErrToolAuthInvalid, err)
	}
	return certificate, nil
}

func parsePrivateKey(raw string) (crypto.Signer, error) {
	block, rest := pem.Decode([]byte(raw))
	if block == nil || strings.TrimSpace(string(rest)) != "" {
		return nil, ErrToolAuthInvalid
	}
	var parsed any
	var err error
	switch block.Type {
	case "PRIVATE KEY":
		parsed, err = x509.ParsePKCS8PrivateKey(block.Bytes)
	case "RSA PRIVATE KEY":
		parsed, err = x509.ParsePKCS1PrivateKey(block.Bytes)
	case "EC PRIVATE KEY":
		parsed, err = x509.ParseECPrivateKey(block.Bytes)
	default:
		return nil, ErrToolAuthInvalid
	}
	if err != nil {
		return nil, errors.Join(ErrToolAuthInvalid, err)
	}
	signer, ok := parsed.(crypto.Signer)
	if !ok {
		return nil, ErrToolAuthInvalid
	}
	return signer, nil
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

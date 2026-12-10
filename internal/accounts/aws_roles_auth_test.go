package accounts

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"math/big"
	"path"
	"strings"
	"testing"
	"time"
)

func TestAWSRolesAnywhereStoresMatchingPrivateMaterialAndFixedCommand(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	if err := manager.SetAWSAPIAuth(t.Context(), account.userID, AWSAPIAuthInput{
		Profile: "default", AccessKeyID: "AKIAEXAMPLE",
		SecretAccessKey: "secret", Region: "us-east-1",
	}); err != nil {
		t.Fatal(err)
	}
	certificate, privateKey := rolesAnywhereMaterial(t)
	input := AWSRolesAnywhereInput{
		Profile: "edge", Region: "us-east-1",
		CertificatePEM: certificate, PrivateKeyPEM: privateKey,
		TrustAnchorARN:  "arn:aws:rolesanywhere:us-east-1:123456789012:trust-anchor/ta-123",
		RolesProfileARN: "arn:aws:rolesanywhere:us-east-1:123456789012:profile/p-123",
		RoleARN:         "arn:aws:iam::123456789012:role/edge/agent",
		SessionDuration: 3600,
	}
	if err := manager.SetAWSRolesAnywhereAuth(t.Context(), account.userID, input); err != nil {
		t.Fatal(err)
	}
	status, err := manager.AWSAuthStatus(t.Context(), account.userID)
	if err != nil {
		t.Fatal(err)
	}
	if !status.Configured || status.Method != "roles-anywhere" ||
		status.Profile != "edge" || status.Region != "us-east-1" {
		t.Fatalf("Roles Anywhere status = %+v", status)
	}
	dir := path.Join(account.home, ".config", "omo-webchat", "tool-auth")
	if got := string(home.file(t, path.Join(dir, awsRolesCertFile), 0o600)); got != certificate {
		t.Fatal("stored Roles Anywhere certificate changed")
	}
	if got := string(home.file(t, path.Join(dir, awsRolesKeyFile), 0o600)); got != privateKey {
		t.Fatal("stored Roles Anywhere private key changed")
	}
	if home.exists(path.Join(dir, awsCredentialsFile)) || home.exists(path.Join(dir, awsSSOFile)) {
		t.Fatal("previous AWS authentication secrets remain after Roles Anywhere configuration")
	}
	config := string(home.file(t, path.Join(dir, awsConfigFile), 0o600))
	for _, expected := range []string{
		"[profile edge]\nregion = us-east-1\ncredential_process = ",
		"/usr/local/libexec/aws_signing_helper credential-process",
		"--certificate " + path.Join(dir, awsRolesCertFile),
		"--private-key " + path.Join(dir, awsRolesKeyFile),
		"--trust-anchor-arn " + input.TrustAnchorARN,
		"--profile-arn " + input.RolesProfileARN,
		"--role-arn " + input.RoleARN,
		"--region us-east-1 --session-duration 3600",
	} {
		if !strings.Contains(config, expected) {
			t.Fatalf("Roles Anywhere config %q missing %q", config, expected)
		}
	}
}

func TestAWSRolesAnywhereRejectsMismatchedKeyAndARNs(t *testing.T) {
	manager, _, account := newSSHKeyFixture(t)
	certificate, privateKey := rolesAnywhereMaterial(t)
	_, otherKey := rolesAnywhereMaterial(t)
	valid := AWSRolesAnywhereInput{
		Profile: "edge", Region: "us-east-1",
		CertificatePEM: certificate, PrivateKeyPEM: privateKey,
		TrustAnchorARN:  "arn:aws:rolesanywhere:us-east-1:123456789012:trust-anchor/ta-123",
		RolesProfileARN: "arn:aws:rolesanywhere:us-east-1:123456789012:profile/p-123",
		RoleARN:         "arn:aws:iam::123456789012:role/edge-agent",
		SessionDuration: 3600,
	}
	for _, mutate := range []func(*AWSRolesAnywhereInput){
		func(input *AWSRolesAnywhereInput) { input.PrivateKeyPEM = otherKey },
		func(input *AWSRolesAnywhereInput) { input.TrustAnchorARN += " --no-verify-ssl" },
		func(input *AWSRolesAnywhereInput) {
			input.RolesProfileARN = "arn:aws:rolesanywhere:us-west-2:123456789012:profile/p-123"
		},
		func(input *AWSRolesAnywhereInput) {
			input.RoleARN = "arn:aws:iam::999999999999:role/edge-agent"
		},
		func(input *AWSRolesAnywhereInput) { input.SessionDuration = 899 },
	} {
		input := valid
		mutate(&input)
		if err := manager.SetAWSRolesAnywhereAuth(
			t.Context(), account.userID, input,
		); !errors.Is(err, ErrToolAuthInvalid) {
			t.Errorf("SetAWSRolesAnywhereAuth error = %v, want invalid", err)
		}
	}
}

func rolesAnywhereMaterial(t *testing.T) (string, string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "roles-anywhere-test"},
		NotBefore: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC),
		NotAfter:  time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC),
		KeyUsage:  x509.KeyUsageDigitalSignature,
	}
	certificate, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	privateKey, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: certificate})),
		string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: privateKey}))
}

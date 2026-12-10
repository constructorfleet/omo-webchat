package accounts

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"path"
	"strings"
	"testing"
)

func TestGCloudServiceAccountStoresCanonicalPrivateCredential(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	credential := serviceAccountCredential(t, "service-project")
	var withUnknown map[string]any
	if err := json.Unmarshal([]byte(credential), &withUnknown); err != nil {
		t.Fatal(err)
	}
	withUnknown["ignored_external_url"] = "https://attacker.invalid"
	raw, err := json.Marshal(withUnknown)
	if err != nil {
		t.Fatal(err)
	}
	input := GCloudServiceAccountInput{
		Project: "target-project", CredentialJSON: string(raw),
	}
	if err := manager.SetGCloudServiceAccountAuth(t.Context(), account.userID, input); err != nil {
		t.Fatal(err)
	}
	status, err := manager.GCloudAuthStatus(t.Context(), account.userID)
	if err != nil {
		t.Fatal(err)
	}
	if !status.Configured || status.Method != "service-account" ||
		status.Identity != "agent@service-project.iam.gserviceaccount.com" ||
		status.Project != "target-project" {
		t.Fatalf("gcloud status = %+v", status)
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "PRIVATE KEY") {
		t.Fatal("gcloud status exposed private key")
	}
	dir := path.Join(account.home, ".config", "omo-webchat", "tool-auth")
	stored := string(home.file(t, path.Join(dir, gcloudServiceAccountFile), 0o600))
	if !strings.Contains(stored, "BEGIN PRIVATE KEY") ||
		strings.Contains(stored, "ignored_external_url") ||
		strings.Contains(stored, "attacker.invalid") {
		t.Fatalf("stored gcloud credential = %s", stored)
	}
	if got := string(home.file(t, path.Join(dir, gcloudProjectFile), 0o600)); got != "target-project\n" {
		t.Fatalf("gcloud project = %q", got)
	}
	if err := manager.DeleteGCloudAuth(t.Context(), account.userID); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		gcloudIdentityFile, gcloudMethodFile, gcloudProjectFile, gcloudServiceAccountFile,
	} {
		if home.exists(path.Join(dir, name)) {
			t.Fatalf("gcloud authentication file %s remains after deletion", name)
		}
	}
}

func TestGCloudServiceAccountRejectsUnsafeCredentialDocuments(t *testing.T) {
	manager, _, account := newSSHKeyFixture(t)
	valid := serviceAccountCredential(t, "service-project")
	for _, mutate := range []func(map[string]any){
		func(value map[string]any) { value["type"] = "external_account" },
		func(value map[string]any) { value["token_uri"] = "https://attacker.invalid/token" },
		func(value map[string]any) { value["client_email"] = "attacker@example.com" },
		func(value map[string]any) { value["private_key"] = "not-a-private-key" },
	} {
		var value map[string]any
		if err := json.Unmarshal([]byte(valid), &value); err != nil {
			t.Fatal(err)
		}
		mutate(value)
		raw, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		if err := manager.SetGCloudServiceAccountAuth(
			t.Context(), account.userID,
			GCloudServiceAccountInput{Project: "target-project", CredentialJSON: string(raw)},
		); !errors.Is(err, ErrToolAuthInvalid) {
			t.Errorf("SetGCloudServiceAccountAuth error = %v, want invalid", err)
		}
	}
}

func serviceAccountCredential(t *testing.T, project string) string {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	privateKey, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	value := gcloudServiceAccount{
		Type: "service_account", ProjectID: project, PrivateKeyID: "0123456789abcdef",
		PrivateKey:          string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: privateKey})),
		ClientEmail:         "agent@" + project + ".iam.gserviceaccount.com",
		ClientID:            "123456789012345678901",
		AuthURI:             "https://accounts.google.com/o/oauth2/auth",
		TokenURI:            "https://oauth2.googleapis.com/token",
		AuthProviderCertURL: "https://www.googleapis.com/oauth2/v1/certs",
		ClientCertURL:       "https://www.googleapis.com/robot/v1/metadata/x509/agent",
		UniverseDomain:      "googleapis.com",
	}
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

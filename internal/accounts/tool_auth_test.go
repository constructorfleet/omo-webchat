package accounts

import (
	"context"
	"encoding/json"
	"errors"
	"path"
	"strings"
	"testing"
)

func TestToolAuthStoresAndRemovesGitHubCredentialInPrivateUserConfig(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)

	before, err := manager.ToolAuthStatus(context.Background(), account.userID, ToolAuthGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if before.Configured {
		t.Fatal("GitHub credential is configured before it is saved")
	}

	const token = "github_pat_private_marker_0123456789"
	if err := manager.SetToolAuth(context.Background(), account.userID, ToolAuthGitHub, token); err != nil {
		t.Fatal(err)
	}

	status, err := manager.ToolAuthStatus(context.Background(), account.userID, ToolAuthGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if !status.Configured || status.Tool != ToolAuthGitHub {
		t.Fatalf("status = %+v, want configured GitHub", status)
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), token) {
		t.Fatal("tool auth status exposed the credential")
	}
	for _, directory := range []string{
		path.Join(account.home, ".config"),
		path.Join(account.home, ".config", "omo-webchat"),
		path.Join(account.home, ".config", "omo-webchat", "tool-auth"),
	} {
		if mode, ok := home.dirMode(directory); !ok || mode != 0o700 {
			t.Fatalf("%s = present %v mode %o, want 0700", directory, ok, mode)
		}
	}
	credentialPath := path.Join(account.home, ".config", "omo-webchat", "tool-auth", "github.token")
	if got := string(home.file(t, credentialPath, 0o600)); got != token+"\n" {
		t.Fatalf("credential content = %q, want token with one trailing newline", got)
	}

	if err := manager.DeleteToolAuth(context.Background(), account.userID, ToolAuthGitHub); err != nil {
		t.Fatal(err)
	}
	if home.exists(credentialPath) {
		t.Fatal("GitHub credential remains after deletion")
	}
	after, err := manager.ToolAuthStatus(context.Background(), account.userID, ToolAuthGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if after.Configured {
		t.Fatal("GitHub credential remains configured after deletion")
	}
}

func TestToolAuthRejectsUnsupportedToolsAndUnsafeCredentials(t *testing.T) {
	manager, _, account := newSSHKeyFixture(t)
	for name, credential := range map[string]string{
		"empty":      "",
		"whitespace": "github_pat_has a space",
		"line break": "github_pat_first\nsecond",
		"control":    "github_pat_first\x00second",
		"too large":  strings.Repeat("a", maxToolAuthCredentialBytes+1),
	} {
		if err := manager.SetToolAuth(context.Background(), account.userID, ToolAuthGitHub, credential); !errors.Is(err, ErrToolAuthInvalid) {
			t.Errorf("%s credential error = %v, want invalid", name, err)
		}
	}
	if _, err := manager.ToolAuthStatus(context.Background(), account.userID, "aws"); !errors.Is(err, ErrToolAuthUnsupported) {
		t.Fatalf("unsupported status error = %v, want unsupported", err)
	}
	if err := manager.DeleteToolAuth(context.Background(), account.userID, "aws"); !errors.Is(err, ErrToolAuthUnsupported) {
		t.Fatalf("unsupported delete error = %v, want unsupported", err)
	}
}

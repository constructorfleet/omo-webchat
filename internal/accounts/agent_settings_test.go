package accounts

import (
	"context"
	"encoding/json"
	"errors"
	"path"
	"slices"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestAgentSettingsReadWriteUsesTheActiveUserFile(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	ctx := context.Background()
	settingsJSON := path.Join(account.home, ".omo", "agent", "settings.json")
	settingsJSONC := path.Join(account.home, ".omo", "agent", "settings.jsonc")
	legacyContent := []byte(`{"retry":{"fallbackChains":{"openai/a":["openai/old"]}}}`)
	jsoncContent := []byte("{\n  // User's primary model and ordered fallback.\n  \"retry\": {\n    \"modelFallback\": true,\n    \"fallbackChains\": { \"anthropic/a\": [\"openai/b\"] },\n  },\n}\n")
	home.files[settingsJSON] = memoryFile{content: legacyContent, mode: 0o600}
	home.files[settingsJSONC] = memoryFile{content: jsoncContent, mode: 0o600}

	settings, err := manager.ReadAgentSettings(ctx, account.userID)
	if err != nil {
		t.Fatal(err)
	}
	if settings.Path != settingsJSONC || !settings.Exists || settings.Content != string(jsoncContent) {
		t.Fatalf("selected settings = %+v", settings)
	}

	updated := "{\n  \"retry\": {\n    \"modelFallback\": true,\n    \"fallbackChains\": { \"anthropic/a\": [\"openai/c\", \"google/d\"] }\n  }\n}\n"
	saved, err := manager.WriteAgentSettings(ctx, account.userID, updated, settings.Revision)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Path != settingsJSONC || saved.Content != updated || saved.Revision == settings.Revision {
		t.Fatalf("saved settings = %+v", saved)
	}
	if got := string(home.file(t, settingsJSONC, 0o600)); got != updated {
		t.Fatalf("active settings file = %s", got)
	}
	if got := string(home.file(t, settingsJSON, 0o600)); got != string(legacyContent) {
		t.Fatalf("inactive settings file changed to %s", got)
	}
	owner, ok := manager.identities.Account(account.userID)
	if !ok || len(home.writeUsernames) == 0 || home.writeUsernames[len(home.writeUsernames)-1] != owner.Username {
		t.Fatalf("settings written as %q, want owning account %q", home.writeUsernames, owner.Username)
	}
}

func TestAgentSettingsRejectsLocalAdminWithoutAnOSAccount(t *testing.T) {
	manager, _, _ := newSSHKeyFixture(t)
	if _, err := manager.ReadAgentSettings(context.Background(), "local"); !errors.Is(err, ErrLocalUser) {
		t.Fatalf("local admin read = %v, want ErrLocalUser", err)
	}
}

func TestComposeSettingsKeepsFallbackChainsInTheEngineSelectedJSONCFile(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	ctx := context.Background()
	settingsJSON := path.Join(account.home, ".omo", "agent", "settings.json")
	settingsJSONC := path.Join(account.home, ".omo", "agent", "settings.jsonc")
	legacyContent := []byte(`{"skills":[]}`)
	jsoncContent := []byte("{\n  // Keep this chain active when managed resources are recomposed.\n  \"retry\": { \"fallbackChains\": { \"anthropic/a\": [\"openai/b\"] } },\n}\n")
	home.files[settingsJSON] = memoryFile{content: legacyContent, mode: 0o600}
	home.files[settingsJSONC] = memoryFile{content: jsoncContent, mode: 0o600}

	if err := manager.ComposeSettings(ctx, account.userID); err != nil {
		t.Fatal(err)
	}
	composed := home.file(t, settingsJSONC, 0o600)
	normalized, err := omoconfig.NormalizeJSONC(composed)
	if err != nil {
		t.Fatalf("composed JSONC is invalid: %v", err)
	}
	var settings struct {
		Retry struct {
			FallbackChains map[string][]string `json:"fallbackChains"`
		} `json:"retry"`
	}
	if err := json.Unmarshal(normalized, &settings); err != nil {
		t.Fatalf("decode composed settings: %v", err)
	}
	if !slices.Equal(settings.Retry.FallbackChains["anthropic/a"], []string{"openai/b"}) {
		t.Fatalf("composed settings lost the user's fallback chain: %s", composed)
	}
	if got := string(home.file(t, settingsJSON, 0o600)); got != string(legacyContent) {
		t.Fatalf("inactive settings file changed to %s", got)
	}
}

func TestAgentSettingsFileNameMatchesEngineSourcePrecedence(t *testing.T) {
	for _, testCase := range []struct {
		name    string
		entries []privproto.DirEntry
		want    string
		wantErr error
	}{
		{name: "new settings use the JSON write target", want: "settings.json"},
		{name: "existing JSON remains active", entries: []privproto.DirEntry{{Name: "settings.json", Type: "file"}}, want: "settings.json"},
		{name: "JSONC takes precedence", entries: []privproto.DirEntry{{Name: "settings.json", Type: "file"}, {Name: "settings.jsonc", Type: "file"}}, want: "settings.jsonc"},
		{name: "non-file JSONC is refused", entries: []privproto.DirEntry{{Name: "settings.jsonc", Type: "dir"}}, wantErr: omoconfig.ErrSymlink},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			got, err := agentSettingsFileName(testCase.entries)
			if !errors.Is(err, testCase.wantErr) {
				t.Fatalf("error = %v, want %v", err, testCase.wantErr)
			}
			if err == nil && got != testCase.want {
				t.Fatalf("selected filename = %q, want %q", got, testCase.want)
			}
		})
	}
}

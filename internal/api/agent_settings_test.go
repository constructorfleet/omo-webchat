package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
)

type agentSettingsStub struct {
	users    []string
	content  string
	settings accounts.AgentSettings
}

func (s *agentSettingsStub) ReadAgentSettings(_ context.Context, userID string) (accounts.AgentSettings, error) {
	s.users = append(s.users, userID)
	return s.settings, nil
}

func (s *agentSettingsStub) WriteAgentSettings(_ context.Context, userID, content, revision string) (accounts.AgentSettings, error) {
	s.users = append(s.users, userID)
	s.content = content
	s.settings.Content = content
	s.settings.Revision = revision
	return s.settings, nil
}

func newAgentSettingsServer(t *testing.T, cfg *config.Config, stub AgentSettingsController, home string) authzFixture {
	t.Helper()
	fixture := newAuthzFixture(t)
	fixture.server = New(t.Context(), cfg, fixture.cursors, fixture.server.sessions, nil, http.NotFoundHandler(),
		slog.New(slog.NewTextHandler(io.Discard, nil)), WithIdentity(fixture.identities, fixture.server.authorizer),
		WithOmoConfig(nil, home), WithAgentSettings(stub))
	return fixture
}

func agentSettingsRequest(f authzFixture, method, path, user, body string) *httptest.ResponseRecorder {
	return serveAs(f.server.Handler(), f.tokens[user], httptest.NewRequest(method, path, strings.NewReader(body)))
}

func decodeAgentSettings(t *testing.T, response *httptest.ResponseRecorder) accounts.AgentSettings {
	t.Helper()
	var settings accounts.AgentSettings
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &settings) != nil {
		t.Fatalf("response = %d %s", response.Code, response.Body.String())
	}
	return settings
}

func TestAgentSettingsReadAndWriteUseTheSignedInAccount(t *testing.T) {
	content := "{\n  \"retry\": { \"fallbackChains\": { \"anthropic/a\": [\"openai/b\"] } }\n}\n"
	stub := &agentSettingsStub{settings: accounts.AgentSettings{
		Path: "/home/editor/.omo/agent/settings.jsonc", Exists: true, Content: content, Revision: "current",
	}}
	f := newAgentSettingsServer(t, &config.Config{MultiUser: true}, stub, "")

	read := decodeAgentSettings(t, agentSettingsRequest(f, http.MethodGet, "/api/me/agent-settings", "editor", ""))
	if read.Path != stub.settings.Path || !strings.Contains(read.Content, `"fallbackChains"`) {
		t.Fatalf("read settings = %+v", read)
	}
	saved := decodeAgentSettings(t, agentSettingsRequest(
		f, http.MethodPut, "/api/me/agent-settings", "editor", saveBody(content, "current"),
	))
	if saved.Content != content || stub.content != content {
		t.Fatalf("saved settings = %+v; controller content = %q", saved, stub.content)
	}
	if len(stub.users) != 2 || stub.users[0] != "editor" || stub.users[1] != "editor" {
		t.Fatalf("controller users = %v", stub.users)
	}
}

func TestAgentSettingsRejectsClientSelectedPathsAndOtherUserRoutes(t *testing.T) {
	stub := &agentSettingsStub{settings: accounts.AgentSettings{Path: "/home/editor/.omo/agent/settings.json"}}
	f := newAgentSettingsServer(t, &config.Config{MultiUser: true}, stub, "")

	response := agentSettingsRequest(f, http.MethodPut, "/api/me/agent-settings", "editor",
		`{"content":"{}","revision":"","path":"/home/admin/.omo/agent/settings.json"}`)
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "invalid_request") {
		t.Fatalf("client path = %d %s", response.Code, response.Body.String())
	}
	response = agentSettingsRequest(f, http.MethodGet, "/api/users/admin/agent-settings", "editor", "")
	if response.Code != http.StatusNotFound {
		t.Fatalf("other-user path = %d %s", response.Code, response.Body.String())
	}
	if len(stub.users) != 0 {
		t.Fatalf("controller was called for rejected paths: %v", stub.users)
	}
}

func TestAgentSettingsOutsideMultiUserUsesAdminServerHome(t *testing.T) {
	home := t.TempDir()
	f := newAgentSettingsServer(t, &config.Config{}, nil, home)
	if response := agentSettingsRequest(f, http.MethodGet, "/api/me/agent-settings", "editor", ""); response.Code != http.StatusForbidden {
		t.Fatalf("non-admin read = %d", response.Code)
	}
	initial := decodeAgentSettings(t, agentSettingsRequest(f, http.MethodGet, "/api/me/agent-settings", "admin", ""))
	wantPath := filepath.Join(home, ".omo", "agent", "settings.json")
	if initial.Exists || initial.Path != wantPath {
		t.Fatalf("initial settings = %+v, want path %q", initial, wantPath)
	}
	content := "{\n  \"retry\": { \"fallbackChains\": { \"anthropic/a\": [\"openai/b\"] } }\n}\n"
	saved := decodeAgentSettings(t, agentSettingsRequest(
		f, http.MethodPut, "/api/me/agent-settings", "admin", saveBody(content, ""),
	))
	if saved.Path != wantPath || saved.Content != content {
		t.Fatalf("saved settings = %+v", saved)
	}
	written, err := os.ReadFile(wantPath)
	if err != nil || string(written) != content {
		t.Fatalf("written file = %q, %v", written, err)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(wantPath)
		if err != nil || info.Mode().Perm() != 0o600 {
			t.Fatalf("settings mode = %v, %v", info, err)
		}
	}
}

func TestAgentSettingsRefusesSymlinkedUserDirectories(t *testing.T) {
	home := t.TempDir()
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(home, ".omo")); err != nil {
		t.Fatal(err)
	}
	f := newAgentSettingsServer(t, &config.Config{}, nil, home)
	response := agentSettingsRequest(f, http.MethodGet, "/api/me/agent-settings", "admin", "")
	if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "config_not_a_file") {
		t.Fatalf("read through .omo symlink = %d %s", response.Code, response.Body.String())
	}
	if entries, err := os.ReadDir(outside); err != nil || len(entries) != 0 {
		t.Fatalf("symlink target changed: %v %v", entries, err)
	}
}

func TestAgentSettingsDoesNotCreateFilesWhenRead(t *testing.T) {
	home := t.TempDir()
	f := newAgentSettingsServer(t, &config.Config{}, nil, home)
	settings := decodeAgentSettings(t, agentSettingsRequest(f, http.MethodGet, "/api/me/agent-settings", "admin", ""))
	if settings.Exists {
		t.Fatalf("read returned existing settings: %+v", settings)
	}
	if _, err := os.Stat(filepath.Join(home, ".omo")); !os.IsNotExist(err) {
		t.Fatalf("read created ~/.omo: %v", err)
	}
}

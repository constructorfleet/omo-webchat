package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
)

type nativeConfigStub struct {
	users         []string
	kind, content string
}

func (s *nativeConfigStub) ReadNativeConfig(_ context.Context, userID, kind string) (accounts.NativeConfig, error) {
	s.users = append(s.users, userID)
	s.kind = kind
	return accounts.NativeConfig{Path: "/home/owner/.omo/agent/" + kind + ".json", Exists: true, Content: s.content}, nil
}
func (s *nativeConfigStub) WriteNativeConfig(_ context.Context, request accounts.NativeConfigWrite) (accounts.NativeConfig, error) {
	s.users = append(s.users, request.UserID)
	s.kind, s.content = request.Kind, request.Content
	return accounts.NativeConfig{Path: "/home/owner/.omo/agent/" + request.Kind + ".json", Exists: true, Content: request.Content}, nil
}

func nativeConfigServer(t *testing.T, cfg *config.Config, stub NativeConfigController) authzFixture {
	t.Helper()
	fixture := newAuthzFixture(t)
	fixture.server = New(t.Context(), cfg, fixture.cursors, fixture.server.sessions, nil, http.NotFoundHandler(),
		slog.New(slog.NewTextHandler(io.Discard, nil)), WithIdentity(fixture.identities, fixture.server.authorizer), WithNativeConfigs(stub))
	return fixture
}

func TestNativeMCPRoutesUseAuthenticatedAccountAndRejectMalformedJSON(t *testing.T) {
	stub := &nativeConfigStub{content: `{"mcpServers":{"private":{"command":"secret"}}}`}
	f := nativeConfigServer(t, &config.Config{MultiUser: true}, stub)
	response := agentSettingsRequest(f, http.MethodGet, "/api/me/native-config/mcp", "editor", "")
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "secret") {
		t.Fatalf("read = %d %s", response.Code, response.Body.String())
	}
	if len(stub.users) != 1 || stub.users[0] != "editor" {
		t.Fatalf("controller users = %v", stub.users)
	}
	response = agentSettingsRequest(f, http.MethodPut, "/api/me/native-config/mcp", "editor", `{"content":{}`)
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "invalid_request") {
		t.Fatalf("malformed body = %d %s", response.Code, response.Body.String())
	}
	if len(stub.users) != 1 {
		t.Fatalf("malformed request reached controller: %v", stub.users)
	}
}

func TestProjectNativeLSPRejectsCommandAndEnforcesProjectIsolation(t *testing.T) {
	f := nativeConfigServer(t, &config.Config{}, nil)
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(workspace.Path, ".omo", "lsp-client.json")
	for _, content := range []string{
		`{"lsp":{"typescript":{"command":["evil"]}}}`,
		`{"lsp":{"typescript":{"env":{"TOKEN":"secret"}}}}`,
	} {
		request, err := json.Marshal(nativeConfigRequest{Content: content})
		if err != nil {
			t.Fatal(err)
		}
		response := agentSettingsRequest(f, http.MethodPut, "/api/workspaces/ws-matrix/native-config/lsp", "editor", string(request))
		if response.Code != http.StatusBadRequest {
			t.Fatalf("project LSP payload = %d %s", response.Code, response.Body.String())
		}
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("invalid project config created a file: %v", err)
		}
	}
	valid := `{"lsp":{"typescript":{"priority":100}}}`
	request, err := json.Marshal(nativeConfigRequest{Content: valid})
	if err != nil {
		t.Fatal(err)
	}
	response := agentSettingsRequest(f, http.MethodPut, "/api/workspaces/ws-matrix/native-config/lsp", "editor", string(request))
	if response.Code != http.StatusOK {
		t.Fatalf("project LSP save = %d %s", response.Code, response.Body.String())
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != valid {
		t.Fatalf("project LSP file = %q, %v; want omo's %s", data, err, path)
	}
	response = agentSettingsRequest(f, http.MethodGet, "/api/workspaces/ws-unknown/native-config/lsp", "editor", "")
	if response.Code != http.StatusNotFound {
		t.Fatalf("inaccessible project = %d %s", response.Code, response.Body.String())
	}
}

func TestNativeMCPReadMergesGlobalDefaultsThenUserOverrides(t *testing.T) {
	stub := &nativeConfigStub{content: `{"mcpServers":{"shared":{"command":"user"}}}`}
	f := nativeConfigServer(t, &config.Config{MultiUser: true}, stub)
	f.server.omoHome = t.TempDir()
	body, err := json.Marshal(nativeConfigRequest{Content: `{"mcpServers":{"shared":{"command":"global"},"default":{"command":"global-default"}}}`})
	if err != nil {
		t.Fatal(err)
	}
	response := agentSettingsRequest(f, http.MethodPut, "/api/admin/native-config/mcp", "admin", string(body))
	if response.Code != http.StatusOK {
		t.Fatalf("save defaults = %d %s", response.Code, response.Body.String())
	}
	response = agentSettingsRequest(f, http.MethodGet, "/api/me/native-config/mcp", "editor", "")
	var document accounts.NativeConfig
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &document) != nil {
		t.Fatalf("merged = %d %s", response.Code, response.Body.String())
	}
	var result struct {
		Servers map[string]map[string]string `json:"mcpServers"`
	}
	if err := json.Unmarshal([]byte(document.Content), &result); err != nil {
		t.Fatal(err)
	}
	if result.Servers["shared"]["command"] != "user" || result.Servers["default"]["command"] != "global-default" {
		t.Fatalf("merge precedence = %+v", result.Servers)
	}
}

func TestProjectNativeMCPUsesOnlyTheAuthorizedWorkspaceFile(t *testing.T) {
	f := nativeConfigServer(t, &config.Config{}, nil)
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	content := `{"mcpServers":{"project":{"command":"project-server"}}}`
	body, err := json.Marshal(nativeConfigRequest{Content: content})
	if err != nil {
		t.Fatal(err)
	}
	response := agentSettingsRequest(f, http.MethodPut, "/api/workspaces/ws-matrix/native-config/mcp", "editor", string(body))
	if response.Code != http.StatusOK {
		t.Fatalf("project write = %d %s", response.Code, response.Body.String())
	}
	path := filepath.Join(workspace.Path, ".omo", "agent", "mcp.json")
	written, err := os.ReadFile(path)
	if err != nil || string(written) != content {
		t.Fatalf("project file = %q, %v", written, err)
	}
	if info, err := os.Stat(path); err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != 0o644) {
		t.Fatalf("project file mode = %v, %v", info, err)
	}
}

func TestProjectNativeConfigRefusesSymlinkDirectory(t *testing.T) {
	f := nativeConfigServer(t, &config.Config{}, nil)
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(workspace.Path, ".omo")); err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(nativeConfigRequest{Content: `{"mcpServers":{}}`})
	if err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{http.MethodGet, http.MethodPut} {
		response := agentSettingsRequest(f, method, "/api/workspaces/ws-matrix/native-config/mcp", "editor", string(body))
		if response.Code != http.StatusConflict {
			t.Fatalf("%s symlink = %d %s", method, response.Code, response.Body.String())
		}
	}
	if entries, err := os.ReadDir(outside); err != nil || len(entries) != 0 {
		t.Fatalf("outside changed: %v, %v", entries, err)
	}
}

func TestGlobalNativeConfigMutationIsAdminOnly(t *testing.T) {
	f := nativeConfigServer(t, &config.Config{MultiUser: true}, nil)
	f.server.omoHome = t.TempDir()
	body, err := json.Marshal(nativeConfigRequest{Content: `{"mcpServers":{"private":{"command":"secret"}}}`})
	if err != nil {
		t.Fatal(err)
	}
	response := agentSettingsRequest(f, http.MethodPut, "/api/admin/native-config/mcp", "editor", string(body))
	if response.Code != http.StatusForbidden {
		t.Fatalf("non-admin mutation = %d %s", response.Code, response.Body.String())
	}
	response = agentSettingsRequest(f, http.MethodPut, "/api/admin/native-config/mcp", "admin", string(body))
	if response.Code != http.StatusOK {
		t.Fatalf("admin mutation = %d %s", response.Code, response.Body.String())
	}
	info, err := os.Stat(filepath.Join(f.server.omoHome, ".omo", "agent", "mcp.json"))
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("global mode = %o", info.Mode().Perm())
	}
	response = agentSettingsRequest(f, http.MethodGet, "/api/admin/native-config/mcp", "editor", "")
	if response.Code != http.StatusForbidden || strings.Contains(response.Body.String(), "secret") {
		t.Fatalf("non-admin global read = %d %s", response.Code, response.Body.String())
	}
}

func TestNativeConfigDoesNotExposeAnotherUserRoute(t *testing.T) {
	stub := &nativeConfigStub{content: `{"mcpServers":{"private":{"command":"secret"}}}`}
	f := nativeConfigServer(t, &config.Config{MultiUser: true}, stub)
	response := agentSettingsRequest(f, http.MethodGet, "/api/users/admin/native-config/mcp", "editor", "")
	if response.Code != http.StatusNotFound || strings.Contains(response.Body.String(), "secret") {
		t.Fatalf("cross-user response = %d %s", response.Code, response.Body.String())
	}
	if len(stub.users) != 0 {
		t.Fatalf("unauthorized route reached controller: %v", stub.users)
	}
}

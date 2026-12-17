//go:build !linux

package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWorkspaceRuntimeCreateRefusesUnsupportedPlatform(t *testing.T) {
	s, store, ws := newChatCreateTestServer(t)
	agentDir := filepath.Join(t.TempDir(), "agent")
	t.Setenv("OMO_CODING_AGENT_DIR", agentDir)
	withWorkspaceRuntime()(s)
	token, err := s.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}

	response := serveAs(s.Handler(), token, httptest.NewRequest(http.MethodPost, "/api/workspaces/"+ws.ID+"/chats", strings.NewReader(`{}`)))
	assertWorkspaceRuntimeUnsupported(t, response)
	if len(store.ListChats(ws.ID)) != 0 {
		t.Fatalf("unsupported platform created chats: %+v", store.ListChats(ws.ID))
	}
	if _, err := os.Stat(s.runtimes.RegistryDir()); !os.IsNotExist(err) {
		t.Fatalf("unsupported platform created runtime registry: %v", err)
	}
}

func TestWorkspaceRuntimeLegacyAdoptionRefusesUnsupportedPlatform(t *testing.T) {
	s, store, ws := newChatCreateTestServer(t)
	agentDir := filepath.Join(t.TempDir(), "agent")
	t.Setenv("OMO_CODING_AGENT_DIR", agentDir)
	withWorkspaceRuntime()(s)
	source := writeAdoptableDiskSession(t, agentDir, ws.Path, "legacy-unsupported", "")
	token, err := s.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(map[string]string{
		"id": "legacy-unsupported", "mode": "isolated", "resumeIdentity": source,
	})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/workspaces/"+ws.ID+"/sessions/adopt",
		strings.NewReader(string(payload)))
	response := serveAs(s.Handler(), token, request)

	assertWorkspaceRuntimeUnsupported(t, response)
	if len(store.ListChats(ws.ID)) != 0 {
		t.Fatalf("unsupported platform adopted chats: %+v", store.ListChats(ws.ID))
	}
	if _, err := os.Stat(s.runtimes.RegistryDir()); !os.IsNotExist(err) {
		t.Fatalf("unsupported platform created runtime registry: %v", err)
	}
}

func TestWorkspaceRuntimeSharedAdmissionRemainsExplicit(t *testing.T) {
	s, _, ws := newChatCreateTestServer(t)
	withWorkspaceRuntime()(s)
	token, err := s.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}
	response := serveAs(s.Handler(), token, httptest.NewRequest(http.MethodPost, "/api/workspaces/"+ws.ID+"/sessions/open",
		strings.NewReader(`{"mode":"shared"}`)))
	var result struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusConflict || result.Code != "shared_checkpoint_required" {
		t.Fatalf("shared continuation = %d %s", response.Code, response.Body.String())
	}
}

func assertWorkspaceRuntimeUnsupported(t *testing.T, response *httptest.ResponseRecorder) {
	t.Helper()
	var result struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusConflict || result.Code != "workspace_runtime_unsupported" {
		t.Fatalf("workspace runtime refusal = %d %s", response.Code, response.Body.String())
	}
}

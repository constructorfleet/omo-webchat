package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestRuntimeCreate_HTTP_defaults_to_registered_private_worktree(t *testing.T) {
	// Given: the production runtime option on the real authenticated router.
	s, store, ws := newChatCreateTestServer(t)
	t.Setenv("OMO_CODING_AGENT_DIR", filepath.Join(t.TempDir(), "agent"))
	withWorkspaceRuntime()(s)
	token, err := s.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws.Path, "source.txt"), []byte("unchanged"), 0o600); err != nil {
		t.Fatal(err)
	}
	// When
	response := serveAs(s.Handler(), token, httptest.NewRequest(http.MethodPost, "/api/workspaces/"+ws.ID+"/chats", strings.NewReader(`{}`)))
	if goruntime.GOOS != "linux" {
		var result struct {
			Code string `json:"code"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if response.Code != http.StatusConflict || result.Code != "workspace_runtime_unsupported" || len(store.ListChats(ws.ID)) != 0 {
			t.Fatalf("unsupported runtime create = %d %s, chats=%+v", response.Code, response.Body.String(), store.ListChats(ws.ID))
		}
		if _, err := os.Stat(s.runtimes.RegistryDir()); !os.IsNotExist(err) {
			t.Fatalf("unsupported create wrote runtime registry: %v", err)
		}
		return
	}
	// Then
	if response.Code != http.StatusCreated {
		t.Fatalf("create = %d %s", response.Code, response.Body.String())
	}
	var result chatResponse
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	chat, err := store.GetChat(result.ID)
	if err != nil {
		t.Fatal(err)
	}
	record, err := s.runtimes.Lookup(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	if chat.Mode != cursorstore.ChatModeIsolated || chat.CWD != record.CWD() || chat.CreatedBy != "local" || record.Profile.WorkspaceRoot != ws.Path {
		t.Fatalf("chat=%+v runtime=%+v", chat, record)
	}
	if data, err := os.ReadFile(filepath.Join(chat.CWD, "source.txt")); err != nil || string(data) != "unchanged" {
		t.Fatalf("private source = %q %v", data, err)
	}
}

func TestRuntimeShared_HTTP_refuses_without_registration(t *testing.T) {
	// Given
	s, store, ws := newChatCreateTestServer(t)
	withWorkspaceRuntime()(s)
	token, err := s.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}
	// When
	response := serveAs(s.Handler(), token, httptest.NewRequest(http.MethodPost, "/api/workspaces/"+ws.ID+"/chats", strings.NewReader(`{"mode":"shared"}`)))
	// Then
	var result struct {
		Code  string `json:"code"`
		Error string `json:"error"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusConflict || result.Code != "shared_checkpoint_required" || result.Error == "" || len(store.ListChats(ws.ID)) != 0 {
		t.Fatalf("shared = %d %s", response.Code, response.Body.String())
	}
	if _, err := os.Lstat(s.runtimes.RegistryDir()); !os.IsNotExist(err) {
		t.Fatalf("shared registration: %v", err)
	}
}

type unsupportedRuntimeBackend struct {
	workspaceruntime.LocalBackend
}

func (unsupportedRuntimeBackend) Create(context.Context, workspaceruntime.Record) (workspaceruntime.Identity, error) {
	return workspaceruntime.Identity{}, workspaceruntime.ErrUnsupported
}

func TestRuntimeCreate_HTTP_reports_unsupported_platform(t *testing.T) {
	s, store, ws := newChatCreateTestServer(t)
	t.Setenv("OMO_CODING_AGENT_DIR", filepath.Join(t.TempDir(), "agent"))
	s.runtimes = workspaceruntime.New(filepath.Join(store.StateDir(), "workspace-runtimes"), unsupportedRuntimeBackend{})
	token, err := s.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}

	response := serveAs(s.Handler(), token, httptest.NewRequest(http.MethodPost, "/api/workspaces/"+ws.ID+"/chats", strings.NewReader(`{}`)))
	var result struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusConflict || result.Code != "workspace_runtime_unsupported" || len(store.ListChats(ws.ID)) != 0 {
		t.Fatalf("unsupported runtime = %d %s, chats=%+v", response.Code, response.Body.String(), store.ListChats(ws.ID))
	}
}

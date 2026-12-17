package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

func TestAdoptWorkspaceSessionSetsCreatedByFromPrincipal(t *testing.T) {
	server, store, ws := newChatCreateTestServer(t)
	withWorkspaceRuntime()(server)
	agentDir := t.TempDir()
	t.Setenv("OMO_CODING_AGENT_DIR", agentDir)
	source := writeAdoptableDiskSession(t, agentDir, ws.Path, "durable-created-by-adopt", "Adopted")
	raw, err := json.Marshal(map[string]string{"id": "durable-created-by-adopt", "resumeIdentity": source, "mode": "isolated"})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/workspaces/"+ws.ID+"/sessions/adopt", bytes.NewReader(raw))
	request.SetPathValue("wsId", ws.ID)
	request = request.WithContext(auth.WithPrincipal(request.Context(), auth.Principal{UserID: "u-adopter", Admin: true}))
	response := httptest.NewRecorder()

	guardedRoute(t, server, "POST /api/workspaces/{wsId}/sessions/adopt")(response, request)

	if runtime.GOOS != "linux" {
		var result struct {
			Code string `json:"code"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if response.Code != http.StatusConflict || result.Code != "workspace_runtime_unsupported" || len(store.ListChats(ws.ID)) != 0 {
			t.Fatalf("unsupported adoption = %d %s", response.Code, response.Body.String())
		}
		return
	}
	if response.Code != http.StatusCreated {
		t.Fatalf("adopt status = %d, body = %s", response.Code, response.Body.String())
	}
	var projected chatResponse
	if err := json.NewDecoder(response.Body).Decode(&projected); err != nil {
		t.Fatal(err)
	}
	chat, err := store.GetChat(projected.ID)
	if err != nil {
		t.Fatal(err)
	}
	if chat.CreatedBy != "u-adopter" {
		t.Fatalf("adopted chat createdBy = %q, want u-adopter", chat.CreatedBy)
	}
}

func TestOpenWorkspaceSessionSetsCreatedByFromPrincipal(t *testing.T) {
	server, store, ws := newChatCreateTestServer(t)
	shared, err := session.OpenSharedStore(filepath.Join(t.TempDir(), "shared-execution.json"))
	if err != nil {
		t.Fatal(err)
	}
	withSharedExecution(shared, true)(server)
	agentDir := t.TempDir()
	t.Setenv("OMO_CODING_AGENT_DIR", agentDir)
	source := writeAdoptableDiskSession(t, agentDir, ws.Path, "durable-created-by-open", "Opened")
	server.activityCheck = func(context.Context, string, time.Duration) (sessionActivity, error) {
		return sessionActivity{}, nil
	}
	raw, err := json.Marshal(map[string]string{"id": "durable-created-by-open", "resumeIdentity": source, "mode": "shared"})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/workspaces/"+ws.ID+"/sessions/open", bytes.NewReader(raw))
	request.SetPathValue("wsId", ws.ID)
	request = request.WithContext(auth.WithPrincipal(request.Context(), auth.Principal{UserID: "local", Admin: true}))
	response := httptest.NewRecorder()

	guardedRoute(t, server, "POST /api/workspaces/{wsId}/sessions/open")(response, request)

	if response.Code != http.StatusCreated {
		t.Fatalf("open status = %d, body = %s", response.Code, response.Body.String())
	}
	var projected chatResponse
	if err := json.NewDecoder(response.Body).Decode(&projected); err != nil {
		t.Fatal(err)
	}
	chat, err := store.GetChat(projected.ID)
	if err != nil {
		t.Fatal(err)
	}
	if chat.CreatedBy != "local" {
		t.Fatalf("in-place chat createdBy = %q, want local", chat.CreatedBy)
	}
}

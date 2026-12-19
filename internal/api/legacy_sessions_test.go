package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

func TestLegacySessionCatalogOnlyListsCallerSessions(t *testing.T) {
	server, store, ws := newChatCreateTestServer(t)
	agentDir := t.TempDir()
	t.Setenv("OMO_CODING_AGENT_DIR", agentDir)
	sessionDir := filepath.Join(agentDir, "sessions", sessionDirNameForCwd(ws.Path))
	if err := os.MkdirAll(sessionDir, 0o700); err != nil {
		t.Fatal(err)
	}
	unbound := writeAdoptableDiskSession(t, agentDir, ws.Path, "durable-unbound", "Legacy candidate")
	bound := writeAdoptableDiskSession(t, agentDir, ws.Path, "durable-bound", "Already stored")
	if err := store.SaveChat(cursorstore.Chat{
		ID: "chat-bound", WorkspaceID: ws.ID, CWD: ws.Path, SessionFile: bound,
		DurableSessionID: "durable-bound", SessionProvenance: cursorstore.SessionProvenanceInPlace,
		Name: "Already stored", NameSource: cursorstore.NameSourceAuto,
	}); err != nil {
		t.Fatal(err)
	}

	externalAgentDir := t.TempDir()
	external := writeAdoptableDiskSession(t, externalAgentDir, ws.Path, "durable-escaped", "Escaped session")
	if err := os.Symlink(external, filepath.Join(sessionDir, "durable-escaped.jsonl")); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodGet, "/api/workspaces/"+ws.ID+"/sessions/legacy", nil)
	request.SetPathValue("wsId", ws.ID)
	response := httptest.NewRecorder()
	guardedRoute(t, server, "GET /api/workspaces/{wsId}/sessions/legacy")(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("legacy catalog status=%d body=%s", response.Code, response.Body.String())
	}
	var catalog struct {
		Items []struct {
			ID        string `json:"id"`
			Name      string `json:"name"`
			RecencyMs int64  `json:"recencyMs"`
		} `json:"items"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatal(err)
	}
	if len(catalog.Items) != 1 || catalog.Items[0].ID != "durable-unbound" || catalog.Items[0].Name != "Legacy candidate" {
		t.Fatalf("legacy catalog = %+v, want only the caller's unbound session", catalog.Items)
	}
	if strings.Contains(response.Body.String(), unbound) || strings.Contains(response.Body.String(), external) {
		t.Fatalf("legacy catalog exposed a path: %+v", catalog.Items[0])
	}
}

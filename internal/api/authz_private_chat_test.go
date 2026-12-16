package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPrivateChat_routes_require_creator_when_project_access_exists(t *testing.T) {
	// Given: an editor-created legacy chat, including a misleading shared engine owner.
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	chat, err := f.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.EngineOwner = "local"
	chat.Mode = ""
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	paths := strings.NewReplacer("{wsId}", "ws-matrix", "{chatId}", chat.ID, "{taskId}", "task-1", "{runId}", "run-1")
	for _, rt := range f.server.routes() {
		if !strings.Contains(rt.pattern, "/chats/{chatId}") {
			continue
		}
		rt.handler = func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }
		handler := f.server.serve([]route{rt})
		for _, actor := range []string{"admin", "owner", "follower"} {
			t.Run(rt.method+" "+rt.pattern+" "+actor, func(t *testing.T) {
				// When: another project participant addresses the private chat.
				response := serveAs(handler, f.tokens[actor], httptest.NewRequest(rt.method, paths.Replace(rt.pattern), nil))
				// Then: the private chat is indistinguishable from a missing record.
				if response.Code != http.StatusNotFound {
					t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
				}
			})
		}
	}
}

func TestPrivateChat_workspace_list_hides_another_creators_chat(t *testing.T) {
	// Given: project ownership is distinct from chat ownership.
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	chat, err := f.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = ""
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	// When
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodGet, "/api/workspaces", nil))
	// Then
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), `"chat-editor"`) {
		t.Fatalf("private chat enumerated: %s", response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"chat-owned"`) {
		t.Fatalf("owner's chat missing: %s", response.Body.String())
	}
}

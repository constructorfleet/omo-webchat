package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

func TestIssue26TurnDisplayResolvesConversationProjectUserAndDefault(t *testing.T) {
	f := newAuthzFixture(t)
	patch := func(user, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPatch, path, strings.NewReader(body))
		return serveAs(f.server.Handler(), f.tokens[user], request)
	}

	if response := patch("owner", "/api/me/turn-display",
		`{"modes":{"thinking":"expanded","tools":"minimal"}}`); response.Code != http.StatusOK {
		t.Fatalf("patch user settings = %d %s", response.Code, response.Body.String())
	}
	if response := patch("owner", "/api/workspaces/ws-matrix/turn-display",
		`{"modes":{"thinking":"collapsed","tools":"expanded","subagents":"hide"}}`); response.Code != http.StatusOK {
		t.Fatalf("patch project settings = %d %s", response.Code, response.Body.String())
	}
	if response := patch("editor", "/api/workspaces/ws-matrix/chats/chat-owned/turn-display",
		`{"modes":{"thinking":"minimal","summaries":"hide"}}`); response.Code != http.StatusOK {
		t.Fatalf("patch conversation settings = %d %s", response.Code, response.Body.String())
	}

	request := httptest.NewRequest(http.MethodGet, "/api/workspaces/ws-matrix/chats/chat-owned/turn-display", nil)
	response := serveAs(f.server.Handler(), f.tokens["follower"], request)
	if response.Code != http.StatusOK {
		t.Fatalf("get resolved settings = %d %s", response.Code, response.Body.String())
	}
	var got chatTurnDisplayResponse
	if err := json.Unmarshal(response.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	want := map[cursorstore.TurnBlockType]resolvedTurnDisplay{
		cursorstore.TurnBlockThinking:  {Mode: cursorstore.TurnDisplayMinimal, Source: "conversation"},
		cursorstore.TurnBlockTools:     {Mode: cursorstore.TurnDisplayExpanded, Source: "project"},
		cursorstore.TurnBlockSubagents: {Mode: cursorstore.TurnDisplayHide, Source: "project"},
		cursorstore.TurnBlockSummaries: {Mode: cursorstore.TurnDisplayHide, Source: "conversation"},
		cursorstore.TurnBlockHooks:     {Mode: cursorstore.TurnDisplayCollapsed, Source: "default"},
		cursorstore.TurnBlockAnswers:   {Mode: cursorstore.TurnDisplayCollapsed, Source: "default"},
	}
	if len(got.Resolved) != len(want) {
		t.Fatalf("resolved settings = %+v, want %d block types", got.Resolved, len(want))
	}
	for block, mode := range want {
		if got.Resolved[block] != mode {
			t.Errorf("resolved %q = %+v, want %+v", block, got.Resolved[block], mode)
		}
	}

	if response := patch("editor", "/api/workspaces/ws-matrix/chats/chat-owned/turn-display",
		`{"modes":{"thinking":null}}`); response.Code != http.StatusOK {
		t.Fatalf("reset conversation setting = %d %s", response.Code, response.Body.String())
	}
	request = httptest.NewRequest(http.MethodGet, "/api/workspaces/ws-matrix/chats/chat-owned/turn-display", nil)
	response = serveAs(f.server.Handler(), f.tokens["follower"], request)
	if response.Code != http.StatusOK {
		t.Fatalf("get inherited setting = %d %s", response.Code, response.Body.String())
	}
	if err := json.Unmarshal(response.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Resolved[cursorstore.TurnBlockThinking] != (resolvedTurnDisplay{
		Mode: cursorstore.TurnDisplayCollapsed, Source: "project",
	}) {
		t.Fatalf("reset thinking = %+v, want project value", got.Resolved[cursorstore.TurnBlockThinking])
	}
}

func TestIssue26TurnDisplaySettingsPersistWithoutIdentityStore(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.identities = nil
	f.server.authorizer = nil
	token, err := f.server.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}
	handler := f.server.Handler()
	for _, request := range []struct {
		path string
		body string
	}{
		{"/api/me/turn-display", `{"modes":{"thinking":"expanded"}}`},
		{"/api/workspaces/ws-matrix/turn-display", `{"modes":{"tools":"minimal"}}`},
		{"/api/workspaces/ws-matrix/chats/chat-owned/turn-display", `{"modes":{"subagents":"hide"}}`},
	} {
		req := httptest.NewRequest(http.MethodPatch, request.path, strings.NewReader(request.body))
		response := serveAs(handler, token, req)
		if response.Code != http.StatusOK {
			t.Fatalf("patch %s = %d %s", request.path, response.Code, response.Body.String())
		}
	}

	reopened, err := cursorstore.Open(filepath.Join(f.cursors.StateDir(), "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	if got := reopened.UserTurnDisplay("local").Thinking; got != cursorstore.TurnDisplayExpanded {
		t.Fatalf("local user setting = %q, want expanded", got)
	}
	if got := reopened.ProjectTurnDisplay("ws-matrix").Tools; got != cursorstore.TurnDisplayMinimal {
		t.Fatalf("local project setting = %q, want minimal", got)
	}
	chat, err := reopened.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	if got := chat.TurnDisplay.Subagents; got != cursorstore.TurnDisplayHide {
		t.Fatalf("local conversation setting = %q, want hide", got)
	}
}

func TestIssue26TurnDisplayRejectsUnknownModes(t *testing.T) {
	f := newAuthzFixture(t)
	request := httptest.NewRequest(http.MethodPatch, "/api/me/turn-display",
		strings.NewReader(`{"modes":{"thinking":"remember"}}`))
	response := serveAs(f.server.Handler(), f.tokens["owner"], request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("invalid mode = %d %s, want 400", response.Code, response.Body.String())
	}
	if got := f.cursors.UserTurnDisplay("owner"); got != (cursorstore.TurnDisplaySettings{}) {
		t.Fatalf("invalid request stored settings %+v", got)
	}
}

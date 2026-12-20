package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

func TestPrivateChat_catalog_hides_other_creators_when_project_owner(t *testing.T) {
	// Given
	f := newAuthzFixture(t)
	f.server.cfg.OIDCIssuer = "https://fixture.invalid"
	chat, err := f.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = cursorstore.ChatModeIsolated
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	// When
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodGet, "/api/workspaces/ws-matrix/sessions", nil))
	// Then
	if response.Code != http.StatusOK || strings.Contains(response.Body.String(), `"chat-editor"`) {
		t.Fatalf("catalog = %d %s", response.Code, response.Body.String())
	}
}

func TestFrameAuthorization_private_owner_can_prompt_when_engine_owner_matches(t *testing.T) {
	// Given
	f := newWSAuthzFixture(t)
	f.server.cfg.MultiUser = true
	chat, err := f.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = cursorstore.ChatModeIsolated
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	conn, frames := f.connect(t, "editor")
	if got := f.create(t, conn, frames, chat.ID); got != "ready" {
		t.Fatalf("owner attach = %s", got)
	}
	// When
	writeActivityE2EFrame(t, conn, map[string]any{"type": "chat.send", "sessionId": chat.ID, "requestId": "private-owner", "run": map[string]any{"kind": "prompt", "message": "private"}})
	// Then
	frames.next(t, "run.done")
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodGet, "/api/sessions/live", nil))
	if response.Code != http.StatusOK || strings.Contains(response.Body.String(), `"chat-editor"`) {
		t.Fatalf("live = %d %s", response.Code, response.Body.String())
	}
}

func TestFrameAuthorization_private_subscription_hides_explicit_target(t *testing.T) {
	// Given
	f := newWSAuthzFixture(t)
	f.server.cfg.MultiUser = true
	chat, err := f.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = cursorstore.ChatModeIsolated
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	creator, creatorFrames := f.connect(t, "editor")
	if got := f.create(t, creator, creatorFrames, chat.ID); got != "ready" {
		t.Fatalf("owner attach = %s", got)
	}
	conn, frames := f.connect(t, "owner")
	// When
	writeActivityE2EFrame(t, conn, map[string]any{"type": "sessions.subscribe", "mode": "explicit", "sessionIds": []string{chat.ID}})
	// Then: rejection is a deterministic response, not absence after a delay.
	got := frames.nextMatching(t, "", func(frame map[string]any) bool { return frame["type"] == "error" || frame["type"] == "ack" })
	if got["type"] != "error" || got["code"] != "no_chat" {
		data, _ := json.Marshal(got)
		t.Fatalf("subscribe = %s", data)
	}
}

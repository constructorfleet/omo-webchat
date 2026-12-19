package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
)

func TestSharedChat_rename_keeps_metadata_without_owner_engine_execution(t *testing.T) {
	// Given: a previously running shared route. Editor participation may
	// change catalog metadata, never issue a native command as its creator.
	f := newWSAuthzFixture(t)
	f.server.cfg.MultiUser = true
	chat, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	_, _, detach, err := f.server.manager.Acquire(t.Context(), adoptionChatRef{chat: chat}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer detach()
	before := f.daemon.RequestCount(omorpc.CmdSetSessionName)
	// When
	response := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(http.MethodPatch, "/api/workspaces/ws-matrix/chats/chat-owned", strings.NewReader(`{"name":"shared-title"}`)))
	// Then
	if response.Code != http.StatusOK {
		t.Fatalf("rename = %d %s", response.Code, response.Body.String())
	}
	stored, err := f.cursors.GetChat(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stored.Name != "shared-title" || f.daemon.RequestCount(omorpc.CmdSetSessionName) != before {
		t.Fatalf("title=%s owner commands=%d", stored.Name, f.daemon.RequestCount(omorpc.CmdSetSessionName)-before)
	}
}

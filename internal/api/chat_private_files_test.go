package api

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

func TestPrivateChat_files_allow_owner_scope_without_global_bypass(t *testing.T) {
	// Given: metadata selects a contained private working directory.
	f := newAuthzFixture(t)
	f.server.cfg.OIDCIssuer = "https://fixture.invalid"
	chat, err := f.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = cursorstore.ChatModeIsolated
	chat.CWD = filepath.Join(chat.CWD, ".omo", "webchat-runtime", "v1", "editor", chat.ID, "generations", "one", "worktrees", "primary")
	if err := os.MkdirAll(chat.CWD, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(chat.CWD, "canary.txt"), []byte("private-canary"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		actor, path string
		status      int
		content     string
	}{
		{"editor", "/api/workspaces/ws-matrix/chats/chat-editor/files/read?path=canary.txt", 200, "private-canary"},
		{"editor", "/api/workspaces/ws-matrix/chats/chat-editor/files/list", 200, "canary.txt"},
		{"editor", "/api/workspaces/ws-matrix/chats/chat-editor/files/search?q=canary", 200, "canary.txt"},
		{"owner", "/api/workspaces/ws-matrix/chats/chat-editor/files/read?path=canary.txt", 404, ""},
		{"admin", "/api/fs/read?path=" + url.QueryEscape(filepath.Join(chat.CWD, "canary.txt")), 400, ""},
		{"owner", "/api/workspaces/ws-matrix/fs/read?path=" + url.QueryEscape(filepath.Join(chat.CWD, "canary.txt")), 403, ""},
	} {
		t.Run(tc.actor+tc.path, func(t *testing.T) {
			// When
			response := serveAs(f.server.Handler(), f.tokens[tc.actor], httptest.NewRequest(http.MethodGet, tc.path, nil))
			// Then
			if response.Code != tc.status {
				t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
			}
			if tc.content != "" && !strings.Contains(response.Body.String(), tc.content) {
				t.Fatalf("missing file result: %s", response.Body.String())
			}
			if tc.status != 200 && strings.Contains(response.Body.String(), "private-canary") {
				t.Fatalf("private content leaked: %s", response.Body.String())
			}
		})
	}
}

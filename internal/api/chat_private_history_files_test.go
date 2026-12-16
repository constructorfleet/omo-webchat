package api

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func TestPrivateChat_global_files_refuse_packaged_engine_history_namespace(t *testing.T) {
	// Given: the sealed engine's dedicated native transcript namespace.
	f := newAuthzFixture(t)
	path := filepath.Join(f.cursors.StateDir(), ".omo", "agent", "sessions", "webchat-private", "editor", "chat-editor", "transcript.jsonl")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("private-native-history"), 0o600); err != nil {
		t.Fatal(err)
	}
	// When
	response := serveAs(f.server.Handler(), f.tokens["admin"], httptest.NewRequest(http.MethodGet, "/api/fs/read?path="+url.QueryEscape(path), nil))
	// Then
	if response.Code != http.StatusBadRequest {
		t.Fatalf("native private history = %d %s", response.Code, response.Body.String())
	}
}

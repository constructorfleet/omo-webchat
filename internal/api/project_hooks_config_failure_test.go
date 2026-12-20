package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestProjectHooks_InvalidNativeConfigLeavesSelectionUnchanged(t *testing.T) {
	f := newAuthzFixture(t)
	configDir := filepath.Join(f.server.cfg.Root, ".senpi")
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(configDir, "hooks.json")
	before := []byte(`{"hooks":[]}`)
	if err := os.WriteFile(path, before, 0o600); err != nil {
		t.Fatal(err)
	}

	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodPut,
		"/api/workspaces/ws-matrix/hooks",
		strings.NewReader(`{"ids":["fetchDefaultBranch"]}`),
	))
	if response.Code != http.StatusBadRequest {
		t.Fatalf("replace with invalid native config: status %d, body %s", response.Code, response.Body)
	}
	if got := f.cursors.ProjectHooks("ws-matrix"); len(got) != 0 {
		t.Fatalf("selection after rejected config update = %v, want empty", got)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(before) {
		t.Fatalf("native config changed after rejected update: got %q, want %q", after, before)
	}
}

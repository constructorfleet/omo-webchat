package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestProjectHooks_PrivateRuntimeWriteFailureRollsBackSelection(t *testing.T) {
	f := newAuthzFixture(t)
	agentDir := os.Getenv("OMO_CODING_AGENT_DIR")
	if err := os.Remove(agentDir); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(agentDir, []byte("not a directory"), 0o600); err != nil {
		t.Fatal(err)
	}

	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodPut,
		"/api/workspaces/ws-matrix/hooks",
		strings.NewReader(`{"ids":["fetchDefaultBranch"]}`),
	))
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("replace without a private runtime directory: status %d, body %s", response.Code, response.Body)
	}
	if got := f.cursors.ProjectHooks("ws-matrix"); len(got) != 0 {
		t.Fatalf("selection after private runtime write failure = %v, want empty", got)
	}
}

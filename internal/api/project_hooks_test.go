package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func TestPutProjectHooksReplacesSelectionInRegistryOrderAndAllowsEmpty(t *testing.T) {
	f := newAuthzFixture(t)
	handler := f.server.Handler()
	const path = "/api/workspaces/ws-matrix/hooks"
	ids := projecthooks.IDs()
	selected := []string{ids[len(ids)-1], ids[0]}
	payload, err := json.Marshal(struct {
		IDs []string `json:"ids"`
	}{selected})
	if err != nil {
		t.Fatal(err)
	}
	response := serveAs(handler, f.tokens["owner"], httptest.NewRequest(
		http.MethodPut, path, strings.NewReader(string(payload))))
	var settings []projectHookSetting
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &settings) != nil {
		t.Fatalf("replace: %d %s", response.Code, response.Body)
	}
	if len(settings) != len(ids) {
		t.Fatalf("settings count: %d, want %d", len(settings), len(ids))
	}
	var enabled []string
	for i, setting := range settings {
		if setting.ID != ids[i] {
			t.Fatalf("settings order: %v, want registry order %v", settings, ids)
		}
		if setting.Enabled {
			enabled = append(enabled, setting.ID)
		}
	}
	wantEnabled := []string{ids[0], ids[len(ids)-1]}
	if !slices.Equal(enabled, wantEnabled) {
		t.Fatalf("enabled ids: %v, want %v", enabled, wantEnabled)
	}
	if got := f.cursors.ProjectHooks("ws-matrix"); !slices.Equal(got, wantEnabled) {
		t.Fatalf("persisted selection: %v, want registry order %v", got, wantEnabled)
	}

	response = serveAs(handler, f.tokens["owner"], httptest.NewRequest(
		http.MethodPut, path, strings.NewReader(`{"ids":[]}`)))
	if response.Code != http.StatusOK || !slices.Equal(f.cursors.ProjectHooks("ws-matrix"), []string{}) {
		t.Fatalf("empty replacement: status %d, hooks %v, body %s", response.Code, f.cursors.ProjectHooks("ws-matrix"), response.Body)
	}
}

func TestPutProjectHooksRejectsDuplicateAndUnknownIDsWithoutChangingSelection(t *testing.T) {
	f := newAuthzFixture(t)
	if err := f.cursors.SetProjectHook("ws-matrix", "recentCommits", true); err != nil {
		t.Fatal(err)
	}
	handler := f.server.Handler()
	for _, body := range []string{
		`{"ids":["recentCommits","recentCommits"]}`,
		`{"ids":["runCommand"]}`,
	} {
		response := serveAs(handler, f.tokens["owner"], httptest.NewRequest(
			http.MethodPut, "/api/workspaces/ws-matrix/hooks", strings.NewReader(body)))
		if response.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want %d: %s", body, response.Code, http.StatusBadRequest, response.Body)
		}
		if got := f.cursors.ProjectHooks("ws-matrix"); !slices.Equal(got, []string{"recentCommits"}) {
			t.Fatalf("selection after rejected input: %v", got)
		}
	}
}

func TestProjectHookRoutes(t *testing.T) {
	f := newAuthzFixture(t)
	handler := f.server.Handler()
	const path = "/api/workspaces/ws-matrix/hooks"
	const on = `{"id":"fetchDefaultBranch","enabled":true}`
	const off = `{"id":"fetchDefaultBranch","enabled":false}`
	for _, tc := range []struct {
		user, method, body string
		status             int
		want               string
	}{
		{"owner", "GET", "", 200, off},
		{"editor", "PATCH", on, 403, ""},
		{"owner", "PATCH", `{"id":"script","enabled":true}`, 400, ""},
		{"owner", "PATCH", `{"id":"fetchDefaultBranch"}`, 400, ""},
		{"owner", "PATCH", on, 200, on},
		{"owner", "GET", "", 200, on},
		{"owner", "PATCH", off, 200, off},
	} {
		rec := serveAs(handler, f.tokens[tc.user], httptest.NewRequest(tc.method, path, strings.NewReader(tc.body)))
		const others = `,{"id":"uncommittedChanges","enabled":false},{"id":"branchDivergence","enabled":false},{"id":"recentCommits","enabled":false},{"id":"dependencyChanges","enabled":false}`
		if rec.Code != tc.status || tc.want != "" && strings.TrimSpace(rec.Body.String()) != "["+tc.want+others+"]" {
			t.Fatalf("%+v: %d %s", tc, rec.Code, rec.Body)
		}
	}
}

func TestProjectHookUsesOwnerAccountForEditorChat(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("multi-user mode is Linux-only: supervisor args require POSIX paths, which a Windows temp root cannot be")
	}
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	f.server.supervisor = supervisor
	ids, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, ids)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"recentCommits", "stale", "fetchDefaultBranch"} {
		if err := f.cursors.SetProjectHook("ws-matrix", id, true); err != nil {
			t.Fatal(err)
		}
	}
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{
		Messages: []projecthooks.Message{{ID: "recentCommits", Message: "• base"}},
	}); err != nil {
		t.Fatal(err)
	}
	rec := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(
		http.MethodPost, "/api/workspaces/ws-matrix/chats", strings.NewReader(`{}`)))
	calls := supervisor.Calls()
	if rec.Code != http.StatusCreated || strings.Contains(rec.Body.String(), "failedHooks") ||
		!strings.Contains(rec.Body.String(), `"hookMessages":[{"id":"recentCommits","message":"• base"}]`) ||
		len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("create: %d %s; calls: %+v", rec.Code, rec.Body, calls)
	}
	var args privproto.RunProjectHooksAsArgs
	if json.Unmarshal(calls[0].Args, &args) != nil || args.Username != account.Username || args.Path != f.server.cfg.Root ||
		!slices.Equal(args.Hooks, []string{"fetchDefaultBranch", "recentCommits"}) {
		t.Fatalf("unexpected hooks: %s", calls[0].Args)
	}
}

func TestProjectHookFailureStillCreatesChat(t *testing.T) {
	f := newAuthzFixture(t)
	ws, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("git", "init", ws.Path).CombinedOutput(); err != nil {
		t.Fatalf("init: %v: %s", err, out)
	}
	handler := f.server.Handler()
	for _, enabled := range []bool{false, true} {
		if err := f.cursors.SetProjectHook(ws.ID, "fetchDefaultBranch", enabled); err != nil {
			t.Fatal(err)
		}
		response := serveAs(handler, f.tokens["editor"], httptest.NewRequest(
			http.MethodPost, "/api/workspaces/ws-matrix/chats", strings.NewReader(`{}`)))
		var created struct {
			ID          string   `json:"id"`
			FailedHooks []string `json:"failedHooks"`
		}
		if response.Code != http.StatusCreated || json.Unmarshal(response.Body.Bytes(), &created) != nil {
			t.Fatalf("create: %d %s", response.Code, response.Body)
		}
		if _, err := f.cursors.GetChat(created.ID); err != nil {
			t.Fatal(err)
		}
		if enabled != (strings.Join(created.FailedHooks, ",") == "fetchDefaultBranch") {
			t.Fatalf("enabled=%t, failures=%v", enabled, created.FailedHooks)
		}
	}
}

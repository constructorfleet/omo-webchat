package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestProjectHooks_PersistsSelectionPrivatelyAndKeepsNativeConfigUntouched(t *testing.T) {
	f := newAuthzFixture(t)
	configDir := filepath.Join(f.server.cfg.Root, ".senpi")
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(configDir, "hooks.json")
	before := []byte(`{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"echo native"}]}]},"custom":{"preserve":true}}`)
	if err := os.WriteFile(path, before, 0o600); err != nil {
		t.Fatal(err)
	}

	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodPut,
		"/api/workspaces/ws-matrix/hooks",
		strings.NewReader(`{"ids":["fetchDefaultBranch"]}`),
	))
	if response.Code != http.StatusOK {
		t.Fatalf("replace selection: status %d, body %s", response.Code, response.Body)
	}

	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(before) {
		t.Fatalf("native OmO hook config changed: got %s, want unchanged %s", after, before)
	}
	if got := f.cursors.ProjectHooks("ws-matrix"); !reflect.DeepEqual(got, []string{"fetchDefaultBranch"}) {
		t.Fatalf("stored Webchat selection = %v, want [fetchDefaultBranch]", got)
	}
	if got := projectHookRuntimeConfigForTest(t, f).EnabledHooks; !reflect.DeepEqual(got, []string{"fetchDefaultBranch"}) {
		t.Fatalf("owner-private runtime selection = %v, want [fetchDefaultBranch]", got)
	}
}

func TestProjectHooks_PatchPersistsIndividualSwitchWithoutChangingNativeConfig(t *testing.T) {
	f := newAuthzFixture(t)
	configDir := filepath.Join(f.server.cfg.Root, ".senpi")
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(configDir, "hooks.json")
	before := []byte(`{"hooks":{"PreToolUse":[{"matcher":"task","hooks":[{"type":"command","command":"echo native"}]}]}}`)
	if err := os.WriteFile(path, before, 0o600); err != nil {
		t.Fatal(err)
	}

	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodPatch,
		"/api/workspaces/ws-matrix/hooks",
		strings.NewReader(`{"id":"recentCommits","enabled":true}`),
	))
	if response.Code != http.StatusOK {
		t.Fatalf("patch selection: status %d, body %s", response.Code, response.Body)
	}

	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(before) {
		t.Fatalf("native OmO hook config changed: got %s, want unchanged %s", after, before)
	}
	if got := f.cursors.ProjectHooks("ws-matrix"); !reflect.DeepEqual(got, []string{"recentCommits"}) {
		t.Fatalf("stored Webchat selection = %v, want [recentCommits]", got)
	}
	if got := projectHookRuntimeConfigForTest(t, f).EnabledHooks; !reflect.DeepEqual(got, []string{"recentCommits"}) {
		t.Fatalf("owner-private runtime selection = %v, want [recentCommits]", got)
	}
}

func TestProjectHooks_PatchEnablesEnvironmentPreflight(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodPatch,
		"/api/workspaces/ws-matrix/hooks",
		strings.NewReader(`{"id":"environment-preflight","enabled":true}`),
	))
	if response.Code != http.StatusOK {
		t.Fatalf("enable environment-preflight: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook catalog: %v", err)
	}
	for _, setting := range catalog.Hooks {
		if setting.ID == "environment-preflight" && setting.Enabled {
			return
		}
	}
	t.Fatalf("environment-preflight was not enabled in returned catalog: %+v", catalog.Hooks)
}

func TestProjectHooks_PatchDoesNotDependOnNativeConfigValidity(t *testing.T) {
	f := newAuthzFixture(t)
	configDir := filepath.Join(f.server.cfg.Root, ".senpi")
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(configDir, "hooks.json")
	before := []byte(`{"hooks":[],"webchat":{"version":1,"enabledHooks":[]}}`)
	if err := os.WriteFile(path, before, 0o600); err != nil {
		t.Fatal(err)
	}

	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodPatch,
		"/api/workspaces/ws-matrix/hooks",
		strings.NewReader(`{"id":"approval-gate","enabled":true}`),
	))
	if response.Code != http.StatusOK {
		t.Fatalf("patch with invalid native config: status %d, body %s", response.Code, response.Body)
	}
	if selected := f.server.cursors.ProjectHooks("ws-matrix"); !reflect.DeepEqual(selected, []string{"approval-gate"}) {
		t.Fatalf("stored selection after native config edit = %v, want [approval-gate]", selected)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(before) {
		t.Fatalf("invalid native config changed after patch: got %s, want %s", after, before)
	}
}

func TestProjectHooks_ImportsNativeWebchatSettingsOnlyForTheOwner(t *testing.T) {
	f := newAuthzFixture(t)
	configDir := filepath.Join(f.server.cfg.Root, ".senpi")
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(configDir, "hooks.json")
	content := []byte(`{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"echo native"}]}]},"webchat":{"version":1,"enabledHooks":["context-bootstrap","credential-revoke"],"options":{"credential-revoke":{"temporaryCredentials":{"command":"credential-cli","args":["revoke-session","{sessionId}"]}}}}}`)
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}

	response := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(
		http.MethodPost, "/api/workspaces/ws-matrix/hooks/import", nil))
	if response.Code != http.StatusForbidden {
		t.Fatalf("editor import = %d %s, want 403", response.Code, response.Body.String())
	}
	if selected := f.cursors.ProjectHooks("ws-matrix"); len(selected) != 0 {
		t.Fatalf("editor import changed owner selection: %v", selected)
	}

	response = serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodPost, "/api/workspaces/ws-matrix/hooks/import", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("owner import = %d %s, want 200", response.Code, response.Body.String())
	}
	selected := f.cursors.ProjectHooks("ws-matrix")
	if len(selected) != 2 || !slices.Contains(selected, "context-bootstrap") || !slices.Contains(selected, "credential-revoke") {
		t.Fatalf("owner import selection = %v, want context-bootstrap and credential-revoke", selected)
	}
	options := f.cursors.ProjectHookOptions("ws-matrix")
	var revokeOptions map[string]any
	if err := json.Unmarshal(options["credential-revoke"], &revokeOptions); err != nil {
		t.Fatal(err)
	}
	wantOptions := map[string]any{
		"temporaryCredentials": map[string]any{
			"command": "credential-cli",
			"args":    []any{"revoke-session", "{sessionId}"},
		},
	}
	if !reflect.DeepEqual(revokeOptions, wantOptions) {
		t.Fatalf("imported credential-revoke options = %#v, want %#v", revokeOptions, wantOptions)
	}
	if runtime := projectHookRuntimeConfigForTest(t, f); !reflect.DeepEqual(runtime.EnabledHooks, selected) {
		t.Fatalf("owner runtime selection = %v, want stored selection %v", runtime.EnabledHooks, selected)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(content) {
		t.Fatalf("native hook file changed during import: got %s, want unchanged", after)
	}
}

func TestProjectHooks_InvalidNativeImportKeepsPrivateStateUnchanged(t *testing.T) {
	f := newAuthzFixture(t)
	oldOptions := map[string]json.RawMessage{
		"credential-revoke": json.RawMessage(`{"temporaryCredentials":{"command":"owner-credential-cli","args":["revoke-session","{sessionId}"]}}`),
	}
	if err := f.cursors.ReplaceProjectHookConfig("ws-matrix", []string{"credential-revoke"}, oldOptions); err != nil {
		t.Fatal(err)
	}
	configDir := filepath.Join(f.server.cfg.Root, ".senpi")
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(configDir, "hooks.json"), []byte(`{"hooks":`), 0o600); err != nil {
		t.Fatal(err)
	}

	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodPost, "/api/workspaces/ws-matrix/hooks/import", nil))
	if response.Code != http.StatusBadRequest {
		t.Fatalf("invalid native import = %d %s, want 400", response.Code, response.Body.String())
	}
	if selected := f.cursors.ProjectHooks("ws-matrix"); !reflect.DeepEqual(selected, []string{"credential-revoke"}) {
		t.Fatalf("selection after invalid import = %v, want [credential-revoke]", selected)
	}
	got := f.cursors.ProjectHookOptions("ws-matrix")
	if !reflect.DeepEqual(got, oldOptions) {
		t.Fatalf("options after invalid import = %v, want preserved owner options", got)
	}
}

func projectHookRuntimeConfigForTest(t *testing.T, fixture authzFixture) projectHookRuntimeConfig {
	t.Helper()
	path, err := projectHookRuntimeConfigPath(os.Getenv("OMO_CODING_AGENT_DIR"), fixture.server.cfg.Root)
	if err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var config projectHookRuntimeConfig
	if err := json.Unmarshal(content, &config); err != nil {
		t.Fatal(err)
	}
	return config
}

func TestProjectHooks_RuntimeConfigWritesAsProjectOwner(t *testing.T) {
	requireLinuxProjectHookSupervisor(t)
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	f.server.supervisor = supervisor
	options := map[string]json.RawMessage{
		"vector-index-cleanup": json.RawMessage(`{"vectorIndex":{"command":"vector-index-cli","args":["delete-session","{sessionId}"]}}`),
	}
	if err := f.cursors.ReplaceProjectHookConfig("ws-matrix", []string{"vector-index-cleanup"}, options); err != nil {
		t.Fatal(err)
	}
	ws, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	if err := f.server.writeProjectHookRuntimeConfig(context.Background(), ws); err != nil {
		t.Fatal(err)
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpWriteFileAs {
		t.Fatalf("runtime-config worker calls = %+v, want one owner file write", calls)
	}
	var args privproto.WriteFileAsArgs
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatal(err)
	}
	wantAgentDir := filepath.Join(account.Home, ".omo", "agent")
	if args.Username != account.Username || filepath.Dir(args.Path) != wantAgentDir || args.Mode != 0o600 {
		t.Fatalf("runtime-config write = %+v, want owner %q, agent dir %q, mode 0600", args, account.Username, wantAgentDir)
	}
	content, err := base64.StdEncoding.DecodeString(args.ContentBase64)
	if err != nil {
		t.Fatal(err)
	}
	var config projectHookRuntimeConfig
	if err := json.Unmarshal(content, &config); err != nil {
		t.Fatal(err)
	}
	var savedOptions map[string]any
	if err := json.Unmarshal(config.Options["vector-index-cleanup"], &savedOptions); err != nil {
		t.Fatal(err)
	}
	wantOptions := map[string]any{
		"vectorIndex": map[string]any{
			"command": "vector-index-cli",
			"args":    []any{"delete-session", "{sessionId}"},
		},
	}
	if config.ProjectRoot != ws.Path || !reflect.DeepEqual(config.EnabledHooks, []string{"vector-index-cleanup"}) ||
		!reflect.DeepEqual(savedOptions, wantOptions) {
		t.Fatalf("owner runtime config = %+v", config)
	}
}

func TestProjectHooks_GetReturnsEveryRegisteredHookID(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hooks: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook catalog: %v", err)
	}
	want := []string{
		"environment-preflight", "worktree-init", "context-bootstrap", "session-recovery",
		"memory-hydrate", "dependency-bootstrap", "baseline-validation", "budget-init",
		"provider-healthcheck", "task-lease", "workspace-snapshot", "session-announce",
		"context-slice", "task-contract", "subagent-worktree", "permission-scope",
		"resource-reservation", "model-routing", "knowledge-prefetch", "conflict-detection",
		"trace-init", "agent-deduplication",
		"contract-validation", "quality-gate", "completion-verification", "diff-scope-validation",
		"regression-detection", "artifact-collection", "context-distillation", "decision-extraction",
		"failure-classification", "retry-escalation", "checkpoint-save", "resource-release",
		"dependency-unblock", "worktree-reconcile",
		"session-digest", "memory-consolidation", "knowledge-index", "final-quality-gate", "approval-gate",
		"git-finalize", "issue-sync", "cost-report", "unfinished-work", "architecture-drift",
		"session-export", "completion-notify", "retrospective",
		"reference-integrity", "pre-delete-archive", "worktree-cleanup", "lease-cleanup",
		"artifact-purge", "memory-prune", "vector-index-cleanup", "orphan-reaper",
		"credential-revoke", "deletion-audit",
		"fetchDefaultBranch", "uncommittedChanges", "branchDivergence", "recentCommits",
		"dependencyChanges",
	}
	got := make([]string, len(catalog.Hooks))
	for i, setting := range catalog.Hooks {
		got[i] = setting.ID
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("hook IDs = %v, want %v", got, want)
	}
}

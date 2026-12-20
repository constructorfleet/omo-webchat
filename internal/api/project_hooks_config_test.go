package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestProjectHooks_PersistsWebchatSelectionBesideNativeOmOHooks(t *testing.T) {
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
	var beforeConfig, afterConfig map[string]json.RawMessage
	if err := json.Unmarshal(before, &beforeConfig); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(after, &afterConfig); err != nil {
		t.Fatalf("updated native hook config is invalid JSON: %v", err)
	}
	var beforeHooks, afterHooks, beforeCustom, afterCustom any
	if err := json.Unmarshal(beforeConfig["hooks"], &beforeHooks); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(afterConfig["hooks"], &afterHooks); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(beforeConfig["custom"], &beforeCustom); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(afterConfig["custom"], &afterCustom); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(afterHooks, beforeHooks) {
		t.Fatalf("native OmO hooks changed: got %s, want %s", afterConfig["hooks"], beforeConfig["hooks"])
	}
	if !reflect.DeepEqual(afterCustom, beforeCustom) {
		t.Fatalf("unrelated native config changed: got %s, want %s", afterConfig["custom"], beforeConfig["custom"])
	}
	var webchat struct {
		Version      int      `json:"version"`
		EnabledHooks []string `json:"enabledHooks"`
	}
	if err := json.Unmarshal(afterConfig["webchat"], &webchat); err != nil {
		t.Fatalf("decode Webchat hook selection: %v", err)
	}
	if webchat.Version != 1 || !reflect.DeepEqual(webchat.EnabledHooks, []string{"fetchDefaultBranch"}) {
		t.Fatalf("Webchat hook config = %+v, want version 1 with fetchDefaultBranch enabled", webchat)
	}
}

func TestProjectHooks_PatchPersistsIndividualSwitchBesideNativeOmOHooks(t *testing.T) {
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
	var beforeConfig, config map[string]json.RawMessage
	if err := json.Unmarshal(before, &beforeConfig); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(after, &config); err != nil {
		t.Fatalf("updated native hook config is invalid JSON: %v", err)
	}
	var beforeHooks, afterHooks any
	if err := json.Unmarshal(beforeConfig["hooks"], &beforeHooks); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(config["hooks"], &afterHooks); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(afterHooks, beforeHooks) {
		t.Fatalf("native OmO hooks changed: got %s, want %s", config["hooks"], beforeConfig["hooks"])
	}
	var webchat struct {
		Version      int      `json:"version"`
		EnabledHooks []string `json:"enabledHooks"`
	}
	if err := json.Unmarshal(config["webchat"], &webchat); err != nil {
		t.Fatalf("decode Webchat hook selection: %v", err)
	}
	if webchat.Version != 1 || !reflect.DeepEqual(webchat.EnabledHooks, []string{"recentCommits"}) {
		t.Fatalf("Webchat hook config = %+v, want version 1 with recentCommits enabled", webchat)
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

func TestProjectHooks_PatchRollsBackSelectionWhenNativeConfigIsInvalid(t *testing.T) {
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
	if response.Code != http.StatusBadRequest {
		t.Fatalf("patch invalid native config: status %d, body %s", response.Code, response.Body)
	}
	if selected := f.server.cursors.ProjectHooks("ws-matrix"); len(selected) != 0 {
		t.Fatalf("stored selection after failed native config write = %v, want no selected hooks", selected)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(before) {
		t.Fatalf("invalid native config changed after failed patch: got %s, want %s", after, before)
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

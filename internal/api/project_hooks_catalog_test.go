package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func TestProjectHooks_GetReturnsTenBundlesWithTheirCoreCapabilities(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Bundles []struct {
			ID      string   `json:"id"`
			HookIDs []string `json:"hookIds"`
		} `json:"bundles"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook bundles: %v", err)
	}
	wantIDs := []string{
		"core", "engineering", "strict-engineering", "multi-agent", "autonomous",
		"cost-conscious", "security", "knowledge", "observability", "enterprise",
	}
	gotIDs := make([]string, len(catalog.Bundles))
	bundles := make(map[string][]string, len(catalog.Bundles))
	for i, bundle := range catalog.Bundles {
		gotIDs[i] = bundle.ID
		bundles[bundle.ID] = bundle.HookIDs
	}
	if !slices.Equal(gotIDs, wantIDs) {
		t.Fatalf("bundle IDs = %v, want %v", gotIDs, wantIDs)
	}
	for id, required := range map[string][]string{
		"core": {
			"session-recovery", "checkpoint-save", "unfinished-work", "trace-init", "session-digest",
			"resource-release", "worktree-cleanup", "lease-cleanup", "artifact-purge", "memory-prune", "orphan-reaper",
		},
		"engineering":        {"worktree-init", "subagent-worktree", "dependency-bootstrap", "baseline-validation", "quality-gate", "final-quality-gate", "git-finalize", "worktree-reconcile", "worktree-cleanup", "workspace-snapshot"},
		"strict-engineering": {"completion-verification", "diff-scope-validation", "regression-detection"},
		"multi-agent":        {"context-slice", "task-contract", "conflict-detection", "dependency-unblock"},
		"autonomous": {
			"session-recovery", "checkpoint-save", "unfinished-work", "failure-classification",
			"retry-escalation", "agent-deduplication", "dependency-unblock", "task-lease",
		},
		"cost-conscious": {"budget-init", "provider-healthcheck", "resource-reservation", "model-routing", "cost-report", "resource-release"},
		"security": {
			"environment-preflight", "permission-scope", "quality-gate", "final-quality-gate", "diff-scope-validation", "artifact-collection",
			"credential-revoke", "reference-integrity", "pre-delete-archive", "artifact-purge", "memory-prune",
			"lease-cleanup", "orphan-reaper", "deletion-audit",
		},
		"knowledge": {
			"context-bootstrap", "memory-hydrate", "knowledge-prefetch", "decision-extraction", "knowledge-index",
			"memory-consolidation", "architecture-drift", "session-digest", "session-export", "context-distillation",
		},
		"observability": {
			"trace-init", "workspace-snapshot", "session-announce", "completion-notify",
			"cost-report", "session-digest", "session-export", "deletion-audit", "retrospective",
		},
		"enterprise": {
			"permission-scope", "task-contract", "contract-validation", "quality-gate", "final-quality-gate",
			"approval-gate", "completion-verification", "diff-scope-validation", "regression-detection",
			"reference-integrity", "pre-delete-archive", "artifact-purge", "memory-prune", "deletion-audit",
			"session-digest", "issue-sync", "git-finalize", "credential-revoke", "completion-notify",
		},
	} {
		for _, hookID := range required {
			if !slices.Contains(bundles[id], hookID) {
				t.Errorf("bundle %q does not include %q", id, hookID)
			}
		}
	}
	for _, hookID := range bundles["engineering"] {
		if !slices.Contains(bundles["strict-engineering"], hookID) {
			t.Errorf("strict-engineering does not include engineering hook %q", hookID)
		}
	}
	for _, hookID := range []string{"completion-verification", "diff-scope-validation", "regression-detection"} {
		if slices.Contains(bundles["engineering"], hookID) {
			t.Errorf("engineering includes strict-only hook %q", hookID)
		}
	}
}

func TestProjectHooks_WorktreeCleanupAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "worktree-cleanup" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			hook.FailurePolicy != projecthooks.FailureBlock {
			t.Fatalf("worktree-cleanup runtime = %s %s %s WebchatEvents=%v %s, want the blocking Webchat chat_delete finalizer", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted worktree-cleanup")
}

func TestProjectHooks_ReferenceIntegrityAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "reference-integrity" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeGuard ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			hook.FailurePolicy != projecthooks.FailureBlock {
			t.Fatalf("reference-integrity runtime = %s %s %s WebchatEvents=%v %s, want a blocking Webchat chat_delete guard", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted reference-integrity")
}

func TestProjectHooks_PreDeleteArchiveAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "pre-delete-archive" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			len(hook.RequiresConfig) != 0 || hook.FailurePolicy != projecthooks.FailureBlock {
			t.Fatalf("pre-delete-archive runtime = %s %s %s WebchatEvents=%v config=%v %s, want a default-policy blocking Webchat chat_delete finalizer", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.RequiresConfig, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted pre-delete-archive")
}

func TestProjectHooks_ArtifactPurgeAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "artifact-purge" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			len(hook.RequiresConfig) != 0 || hook.FailurePolicy != projecthooks.FailureBlock {
			t.Fatalf("artifact-purge runtime = %s %s %s WebchatEvents=%v config=%v %s, want a default-policy blocking Webchat chat_delete finalizer", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.RequiresConfig, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted artifact-purge")
}

func TestProjectHooks_MemoryPruneAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "memory-prune" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			hook.FailurePolicy != projecthooks.FailureBlock {
			t.Fatalf("memory-prune runtime = %s %s %s WebchatEvents=%v %s, want a blocking Webchat chat_delete finalizer", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted memory-prune")
}

func TestProjectHooks_VectorIndexCleanupAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "vector-index-cleanup" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			!slices.Equal(hook.RequiresConfig, []string{"vectorIndex"}) ||
			hook.FailurePolicy != projecthooks.FailureBlock {
			t.Fatalf("vector-index-cleanup runtime = %s %s %s WebchatEvents=%v config=%v %s, want a blocking configured Webchat chat_delete finalizer", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.RequiresConfig, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted vector-index-cleanup")
}

func TestProjectHooks_OrphanReaperAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "orphan-reaper" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			hook.FailurePolicy != projecthooks.FailureContinue {
			t.Fatalf("orphan-reaper runtime = %s %s %s WebchatEvents=%v %s, want a continuing Webchat chat_delete finalizer", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted orphan-reaper")
}

func TestProjectHooks_LeaseCleanupAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "lease-cleanup" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			hook.FailurePolicy != projecthooks.FailureContinue {
			t.Fatalf("lease-cleanup runtime = %s %s %s WebchatEvents=%v %s, want a continuing Webchat chat_delete finalizer", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted lease-cleanup")
}

func TestProjectHooks_CredentialRevokeAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "credential-revoke" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			!slices.Equal(hook.RequiresConfig, []string{"temporaryCredentials"}) ||
			hook.FailurePolicy != projecthooks.FailureContinue {
			t.Fatalf("credential-revoke runtime = %s %s %s WebchatEvents=%v config=%v %s, want a configured continuing Webchat chat_delete finalizer", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.RequiresConfig, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted credential-revoke")
}

func TestProjectHooks_DeletionAuditAdvertisesChatDeleteBoundary(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "deletion-audit" {
			continue
		}
		if hook.Event != projecthooks.EventSessionDelete || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceWebchat || !slices.Equal(hook.WebchatEvents, []string{"chat_delete"}) ||
			hook.FailurePolicy != projecthooks.FailureContinue {
			t.Fatalf("deletion-audit runtime = %s %s %s WebchatEvents=%v %s, want a continuing Webchat chat_delete finalizer", hook.Event, hook.Type, hook.Surface, hook.WebchatEvents, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted deletion-audit")
}

func TestProjectHooks_NativeExtensionEnrichersAdvertiseTheirEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, expected := range []string{"context-bootstrap", "session-recovery", "memory-hydrate", "context-slice", "knowledge-prefetch"} {
		t.Run(expected, func(t *testing.T) {
			for _, hook := range catalog.Hooks {
				if hook.ID != expected {
					continue
				}
				if hook.Type != projecthooks.TypeEnricher || hook.Surface != projecthooks.SurfaceOmOExtension ||
					!slices.Equal(hook.NativeEvents, []string{"before_agent_start"}) {
					t.Fatalf("%s runtime = %s %s %v, want an extension enricher on before_agent_start", expected, hook.Type, hook.Surface, hook.NativeEvents)
				}
				return
			}
			t.Fatalf("project hook catalog omitted %s", expected)
		})
	}
}

func TestProjectHooks_TaskContractAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "task-contract" {
			continue
		}
		if hook.Type != projecthooks.TypeTransformer || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, []string{"before_agent_start"}) {
			t.Fatalf("task-contract runtime = %s %s %v, want an extension transformer on before_agent_start", hook.Type, hook.Surface, hook.NativeEvents)
		}
		return
	}
	t.Fatal("project hook catalog omitted task-contract")
}

func TestProjectHooks_SubagentWorktreeAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "subagent-worktree" {
			continue
		}
		if hook.Type != projecthooks.TypeOrchestrator || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, []string{"tool_call"}) {
			t.Fatalf("subagent-worktree runtime = %s %s %v, want an extension orchestrator on tool_call", hook.Type, hook.Surface, hook.NativeEvents)
		}
		return
	}
	t.Fatal("project hook catalog omitted subagent-worktree")
}

func TestProjectHooks_PermissionScopeAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "permission-scope" {
			continue
		}
		if hook.Type != projecthooks.TypeInterceptor || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, []string{"before_agent_start", "tool_call"}) ||
			hook.FailurePolicy != projecthooks.FailureBlock {
			t.Fatalf("permission-scope runtime = %s %s %v %s, want a blocking extension interceptor on before_agent_start and tool_call", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy)
		}
		return
	}
	t.Fatal("project hook catalog omitted permission-scope")
}

func TestProjectHooks_ResourceReservationAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "resource-reservation" {
			continue
		}
		want := []string{"before_agent_start", "tool_call", "session_start", "tool_result", "session_shutdown"}
		if hook.Type != projecthooks.TypeOrchestrator || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) {
			t.Fatalf("resource-reservation runtime = %s %s %v, want an extension orchestrator on %v", hook.Type, hook.Surface, hook.NativeEvents, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted resource-reservation")
}

func TestProjectHooks_ModelRoutingAdvertisesTaskToolEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "model-routing" {
			continue
		}
		if hook.Type != projecthooks.TypeTransformer || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, []string{"tool_call"}) {
			t.Fatalf("model-routing runtime = %s %s %v, want an extension transformer on tool_call", hook.Type, hook.Surface, hook.NativeEvents)
		}
		return
	}
	t.Fatal("project hook catalog omitted model-routing")
}

func TestProjectHooks_TraceInitAdvertisesPromptCorrelationEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "trace-init" {
			continue
		}
		if hook.Type != projecthooks.TypeObserver || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, []string{"before_agent_start"}) {
			t.Fatalf("trace-init runtime = %s %s %v, want an extension observer on before_agent_start", hook.Type, hook.Surface, hook.NativeEvents)
		}
		return
	}
	t.Fatal("project hook catalog omitted trace-init")
}

func TestProjectHooks_ConflictDetectionAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "conflict-detection" {
			continue
		}
		want := []string{"before_agent_start", "tool_call", "session_shutdown"}
		if hook.Type != projecthooks.TypeGuard || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) {
			t.Fatalf("conflict-detection runtime = %s %s %v, want an extension guard on %v", hook.Type, hook.Surface, hook.NativeEvents, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted conflict-detection")
}

func TestProjectHooks_AgentDeduplicationAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "agent-deduplication" {
			continue
		}
		want := []string{"before_agent_start", "tool_call", "tool_result", "agent_settled", "session_shutdown"}
		if hook.Type != projecthooks.TypeGuard || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) {
			t.Fatalf("agent-deduplication runtime = %s %s %v, want an extension guard on %v", hook.Type, hook.Surface, hook.NativeEvents, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted agent-deduplication")
}

func TestProjectHooks_ContractValidationAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "contract-validation" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeValidator || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) {
			t.Fatalf("contract-validation runtime = %s %s %v, want an extension validator on %v", hook.Type, hook.Surface, hook.NativeEvents, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted contract-validation")
}

func TestProjectHooks_QualityGateAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "quality-gate" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeValidator || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || !slices.Equal(hook.RequiresConfig, []string{"qualityCommands"}) {
			t.Fatalf("quality-gate runtime = %s %s %v %v, want an extension validator on %v with qualityCommands", hook.Type, hook.Surface, hook.NativeEvents, hook.RequiresConfig, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted quality-gate")
}

func TestProjectHooks_CompletionVerificationAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "completion-verification" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeValidator || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) {
			t.Fatalf("completion-verification runtime = %s %s %v, want an extension validator on %v", hook.Type, hook.Surface, hook.NativeEvents, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted completion-verification")
}

func TestProjectHooks_DiffScopeValidationAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "diff-scope-validation" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeGuard || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || !slices.Equal(hook.RequiresConfig, []string{"allowedPaths"}) {
			t.Fatalf("diff-scope-validation runtime = %s %s %v %v, want an extension guard on %v with allowedPaths", hook.Type, hook.Surface, hook.NativeEvents, hook.RequiresConfig, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted diff-scope-validation")
}

func TestProjectHooks_RegressionDetectionAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "regression-detection" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeValidator || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || !slices.Equal(hook.RequiresConfig, []string{"testCommands"}) {
			t.Fatalf("regression-detection runtime = %s %s %v %v, want an extension validator on %v with testCommands", hook.Type, hook.Surface, hook.NativeEvents, hook.RequiresConfig, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted regression-detection")
}

func TestProjectHooks_ArtifactCollectionAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "artifact-collection" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeFinalizer || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("artifact-collection runtime = %s %s %v %s, want an extension finalizer on %v with queue failure policy", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted artifact-collection")
}

func TestProjectHooks_ContextDistillationAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "context-distillation" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeEnricher || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("context-distillation runtime = %s %s %v %s, want an extension enricher on %v with queue failure policy", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted context-distillation")
}

func TestProjectHooks_DecisionExtractionAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "decision-extraction" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeTransformer || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || hook.FailurePolicy != projecthooks.FailureContinue {
			t.Fatalf("decision-extraction runtime = %s %s %v %s, want an extension transformer on %v with continue failure policy", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted decision-extraction")
}

func TestProjectHooks_FailureClassificationAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "failure-classification" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeObserver || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || hook.FailurePolicy != projecthooks.FailureContinue {
			t.Fatalf("failure-classification runtime = %s %s %v %s, want an extension observer on %v with continue failure policy", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted failure-classification")
}

func TestProjectHooks_RetryEscalationAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "retry-escalation" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeOrchestrator || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("retry-escalation runtime = %s %s %v %s, want an extension orchestrator on %v with queue failure policy", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted retry-escalation")
}

func TestProjectHooks_CheckpointSaveAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "checkpoint-save" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle"}
		if hook.Type != projecthooks.TypeFinalizer || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("checkpoint-save runtime = %s %s %v %s, want an extension finalizer on %v with queue failure policy", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted checkpoint-save")
}

func TestProjectHooks_ResourceReleaseAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "resource-release" {
			continue
		}
		want := []string{"before_agent_start", "agent_before_settle", "session_shutdown"}
		if hook.Type != projecthooks.TypeFinalizer || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("resource-release runtime = %s %s %v %s, want an extension finalizer on %v with queue failure policy", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted resource-release")
}

func TestProjectHooks_DependencyUnblockAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "dependency-unblock" {
			continue
		}
		want := []string{"before_agent_start", "tool_result"}
		if hook.Type != projecthooks.TypeOrchestrator || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("dependency-unblock runtime = %s %s %v %s, want an extension orchestrator on %v with queue failure policy", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted dependency-unblock")
}

func TestProjectHooks_WorktreeReconcileAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "worktree-reconcile" {
			continue
		}
		want := []string{"before_agent_start", "tool_result"}
		if hook.Type != projecthooks.TypeFinalizer || hook.Surface != projecthooks.SurfaceOmOExtension ||
			!slices.Equal(hook.NativeEvents, want) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("worktree-reconcile runtime = %s %s %v %s, want an extension finalizer on %v with queue failure policy", hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted worktree-reconcile")
}

func TestProjectHooks_SessionDigestAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "session-digest" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("session-digest runtime = %s %s %s %v %s, want an extension SessionEnd finalizer on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted session-digest")
}

func TestProjectHooks_MemoryConsolidationAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "memory-consolidation" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("memory-consolidation runtime = %s %s %s %v %s, want an extension SessionEnd finalizer on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted memory-consolidation")
}

func TestProjectHooks_KnowledgeIndexAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "knowledge-index" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("knowledge-index runtime = %s %s %s %v %s, want an extension SessionEnd finalizer on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted knowledge-index")
}

func TestProjectHooks_FinalQualityGateAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "final-quality-gate" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeValidator ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			!slices.Equal(hook.RequiresConfig, []string{"qualityCommands"}) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("final-quality-gate runtime = %s %s %s %v %v %s, want a configured extension SessionEnd validator on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.RequiresConfig, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted final-quality-gate")
}

func TestProjectHooks_EnvironmentPreflightAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "environment-preflight" {
			continue
		}
		want := []string{"before_agent_start"}
		if hook.Event != projecthooks.EventSessionStart || hook.Type != projecthooks.TypeValidator ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureBlock {
			t.Fatalf("environment-preflight runtime = %s %s %s %v %s, want an extension SessionStart validator on %v with blocking failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted environment-preflight")
}

func TestProjectHooks_ApprovalGateAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "approval-gate" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeGuard ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureBlock {
			t.Fatalf("approval-gate runtime = %s %s %s %v %s, want an extension SessionEnd Guard on %v with blocking failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted approval-gate")
}

func TestProjectHooks_IssueSyncAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "issue-sync" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			!slices.Equal(hook.RequiresConfig, []string{"issueProvider"}) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("issue-sync runtime = %s %s %s %v %v %s, want a configured extension SessionEnd finalizer on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.RequiresConfig, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted issue-sync")
}

func TestProjectHooks_CostReportAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "cost-report" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeObserver ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("cost-report runtime = %s %s %s %v %s, want an extension SessionEnd observer on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted cost-report")
}

func TestProjectHooks_UnfinishedWorkAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "unfinished-work" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("unfinished-work runtime = %s %s %s %v %s, want an extension SessionEnd finalizer on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted unfinished-work")
}

func TestProjectHooks_ArchitectureDriftAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "architecture-drift" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeValidator ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("architecture-drift runtime = %s %s %s %v %s, want an extension SessionEnd validator on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted architecture-drift")
}

func TestProjectHooks_SessionExportAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "session-export" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureQueue || len(hook.RequiresConfig) != 0 {
			t.Fatalf("session-export runtime = %s %s %s %v config=%v %s, want an extension SessionEnd finalizer on %v with default export policy and queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.RequiresConfig, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted session-export")
}

func TestProjectHooks_CompletionNotifyAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "completion-notify" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeObserver ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			!slices.Equal(hook.RequiresConfig, []string{"notificationTarget"}) ||
			hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("completion-notify runtime = %s %s %s %v config=%v %s, want an extension SessionEnd observer on %v requiring notificationTarget with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.RequiresConfig, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted completion-notify")
}

func TestProjectHooks_RetrospectiveAdvertisesItsImplementedEvent(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "retrospective" {
			continue
		}
		want := []string{"session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("retrospective runtime = %s %s %s %v %s, want an extension SessionEnd finalizer on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted retrospective")
}

func TestProjectHooks_GitFinalizeAdvertisesItsImplementedEvents(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, hook := range catalog.Hooks {
		if hook.ID != "git-finalize" {
			continue
		}
		want := []string{"before_agent_start", "session_shutdown"}
		if hook.Event != projecthooks.EventSessionEnd || hook.Type != projecthooks.TypeFinalizer ||
			hook.Surface != projecthooks.SurfaceOmOExtension || !slices.Equal(hook.NativeEvents, want) ||
			!slices.Equal(hook.RequiresConfig, []string{"gitPolicy"}) || hook.FailurePolicy != projecthooks.FailureQueue {
			t.Fatalf("git-finalize runtime = %s %s %s %v %v %s, want a configured extension SessionEnd finalizer on %v with queue failure policy", hook.Event, hook.Type, hook.Surface, hook.NativeEvents, hook.RequiresConfig, hook.FailurePolicy, want)
		}
		return
	}
	t.Fatal("project hook catalog omitted git-finalize")
}

func TestProjectHooks_SessionStartRuntimeHooksAdvertiseMetadata(t *testing.T) {
	f := newAuthzFixture(t)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet,
		"/api/workspaces/ws-matrix/hooks",
		nil,
	))
	if response.Code != http.StatusOK {
		t.Fatalf("get project hook catalog: status %d, body %s", response.Code, response.Body)
	}

	var catalog struct {
		Hooks []projectHookSetting `json:"hooks"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &catalog); err != nil {
		t.Fatalf("decode project hook definitions: %v", err)
	}
	for _, expected := range []struct {
		id             string
		hookType       projecthooks.HookType
		nativeEvents   []string
		requiresConfig []string
		failurePolicy  projecthooks.FailurePolicy
	}{
		{
			id: "dependency-bootstrap", hookType: projecthooks.TypeOrchestrator,
			nativeEvents: []string{"before_agent_start"}, failurePolicy: projecthooks.FailureContinue,
		},
		{
			id: "baseline-validation", hookType: projecthooks.TypeValidator,
			nativeEvents: []string{"before_agent_start"}, requiresConfig: []string{"testCommands"},
			failurePolicy: projecthooks.FailureContinue,
		},
		{
			id: "budget-init", hookType: projecthooks.TypeOrchestrator,
			nativeEvents:   []string{"before_agent_start", "message_end", "tool_call"},
			requiresConfig: []string{"limits"}, failurePolicy: projecthooks.FailureContinue,
		},
		{
			id: "provider-healthcheck", hookType: projecthooks.TypeObserver,
			nativeEvents: []string{"before_agent_start"}, failurePolicy: projecthooks.FailureContinue,
		},
		{
			id: "task-lease", hookType: projecthooks.TypeGuard,
			nativeEvents: []string{"before_agent_start", "tool_call"}, requiresConfig: []string{"resources"},
			failurePolicy: projecthooks.FailureBlock,
		},
		{
			id: "workspace-snapshot", hookType: projecthooks.TypeObserver,
			nativeEvents: []string{"before_agent_start"}, failurePolicy: projecthooks.FailureContinue,
		},
		{
			id: "session-announce", hookType: projecthooks.TypeObserver,
			nativeEvents: []string{"before_agent_start"}, requiresConfig: []string{"notificationTarget"},
			failurePolicy: projecthooks.FailureContinue,
		},
	} {
		t.Run(expected.id, func(t *testing.T) {
			for _, hook := range catalog.Hooks {
				if hook.ID != expected.id {
					continue
				}
				if hook.Type != expected.hookType || hook.Surface != projecthooks.SurfaceOmOExtension ||
					!slices.Equal(hook.NativeEvents, expected.nativeEvents) ||
					!slices.Equal(hook.RequiresConfig, expected.requiresConfig) || hook.FailurePolicy != expected.failurePolicy {
					t.Fatalf("%s metadata = %s %s events=%v requires=%v failure=%s", expected.id, hook.Type, hook.Surface,
						hook.NativeEvents, hook.RequiresConfig, hook.FailurePolicy)
				}
				return
			}
			t.Fatalf("project hook catalog omitted %s", expected.id)
		})
	}
}

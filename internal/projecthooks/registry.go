package projecthooks

import "slices"

type Event string

const (
	EventSessionStart  Event = "SessionStart"
	EventSubagentStart Event = "SubagentStart"
	EventSubagentStop  Event = "SubagentStop"
	EventSessionEnd    Event = "SessionEnd"
	EventSessionDelete Event = "SessionDelete"
)

type HookType string

const (
	TypeObserver     HookType = "Observer"
	TypeGuard        HookType = "Guard"
	TypeTransformer  HookType = "Transformer"
	TypeEnricher     HookType = "Enricher"
	TypeValidator    HookType = "Validator"
	TypeInterceptor  HookType = "Interceptor"
	TypeOrchestrator HookType = "Orchestrator"
	TypeFinalizer    HookType = "Finalizer"
)

type Surface string

const (
	SurfaceOmOExtension Surface = "omo-extension"
	SurfaceOmORules     Surface = "omo-rules"
	SurfaceWebchat      Surface = "webchat"
)

type FailurePolicy string

const (
	FailureContinue FailurePolicy = "continue"
	FailureBlock    FailurePolicy = "block"
	FailureQueue    FailurePolicy = "queue"
)

type Definition struct {
	ID             string        `json:"id"`
	Event          Event         `json:"event"`
	Type           HookType      `json:"type"`
	Surface        Surface       `json:"surface"`
	NativeEvents   []string      `json:"nativeEvents,omitempty"`
	WebchatEvents  []string      `json:"webchatEvents,omitempty"`
	RequiresConfig []string      `json:"requiresConfig,omitempty"`
	FailurePolicy  FailurePolicy `json:"failurePolicy"`
	Legacy         bool          `json:"legacy,omitempty"`
	BundleIDs      []string      `json:"bundleIds,omitempty"`
}

type Bundle struct {
	ID      string   `json:"id"`
	HookIDs []string `json:"hookIds"`
}

var lifecycleHooks = []Definition{
	{ID: "environment-preflight", Event: EventSessionStart, Type: TypeValidator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureBlock},
	{ID: "worktree-init", Event: EventSessionStart, Type: TypeOrchestrator, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_created", "chat_open"}, FailurePolicy: FailureBlock},
	{ID: "context-bootstrap", Event: EventSessionStart, Type: TypeEnricher, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "session-recovery", Event: EventSessionStart, Type: TypeEnricher, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "memory-hydrate", Event: EventSessionStart, Type: TypeEnricher, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "dependency-bootstrap", Event: EventSessionStart, Type: TypeOrchestrator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "baseline-validation", Event: EventSessionStart, Type: TypeValidator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, RequiresConfig: []string{"testCommands"}, FailurePolicy: FailureContinue},
	{ID: "budget-init", Event: EventSessionStart, Type: TypeOrchestrator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "message_end", "tool_call"}, RequiresConfig: []string{"limits"}, FailurePolicy: FailureContinue},
	{ID: "provider-healthcheck", Event: EventSessionStart, Type: TypeObserver, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "task-lease", Event: EventSessionStart, Type: TypeGuard, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "tool_call"}, RequiresConfig: []string{"resources"}, FailurePolicy: FailureBlock},
	{ID: "workspace-snapshot", Event: EventSessionStart, Type: TypeObserver, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "session-announce", Event: EventSessionStart, Type: TypeObserver, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, RequiresConfig: []string{"notificationTarget"}, FailurePolicy: FailureContinue},
	{ID: "context-slice", Event: EventSubagentStart, Type: TypeEnricher, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "task-contract", Event: EventSubagentStart, Type: TypeTransformer, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "subagent-worktree", Event: EventSubagentStart, Type: TypeOrchestrator, Surface: SurfaceOmOExtension, NativeEvents: []string{"tool_call"}, FailurePolicy: FailureBlock},
	{ID: "permission-scope", Event: EventSubagentStart, Type: TypeInterceptor, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "tool_call"}, FailurePolicy: FailureBlock},
	{ID: "resource-reservation", Event: EventSubagentStart, Type: TypeOrchestrator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "tool_call", "session_start", "tool_result", "session_shutdown"}, FailurePolicy: FailureBlock},
	{ID: "model-routing", Event: EventSubagentStart, Type: TypeTransformer, Surface: SurfaceOmOExtension, NativeEvents: []string{"tool_call"}, FailurePolicy: FailureContinue},
	{ID: "knowledge-prefetch", Event: EventSubagentStart, Type: TypeEnricher, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "conflict-detection", Event: EventSubagentStart, Type: TypeGuard, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "tool_call", "session_shutdown"}, FailurePolicy: FailureBlock},
	{ID: "trace-init", Event: EventSubagentStart, Type: TypeObserver, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start"}, FailurePolicy: FailureContinue},
	{ID: "agent-deduplication", Event: EventSubagentStart, Type: TypeGuard, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "tool_call", "tool_result", "agent_settled", "session_shutdown"}, FailurePolicy: FailureBlock},
	{ID: "contract-validation", Event: EventSubagentStop, Type: TypeValidator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, FailurePolicy: FailureBlock},
	{ID: "quality-gate", Event: EventSubagentStop, Type: TypeValidator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, RequiresConfig: []string{"qualityCommands"}, FailurePolicy: FailureBlock},
	{ID: "completion-verification", Event: EventSubagentStop, Type: TypeValidator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, FailurePolicy: FailureBlock},
	{ID: "diff-scope-validation", Event: EventSubagentStop, Type: TypeGuard, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, RequiresConfig: []string{"allowedPaths"}, FailurePolicy: FailureBlock},
	{ID: "regression-detection", Event: EventSubagentStop, Type: TypeValidator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, RequiresConfig: []string{"testCommands"}, FailurePolicy: FailureBlock},
	{ID: "artifact-collection", Event: EventSubagentStop, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, FailurePolicy: FailureQueue},
	{ID: "context-distillation", Event: EventSubagentStop, Type: TypeEnricher, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, FailurePolicy: FailureQueue},
	{ID: "decision-extraction", Event: EventSubagentStop, Type: TypeTransformer, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, FailurePolicy: FailureContinue},
	{ID: "failure-classification", Event: EventSubagentStop, Type: TypeObserver, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, FailurePolicy: FailureContinue},
	{ID: "retry-escalation", Event: EventSubagentStop, Type: TypeOrchestrator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, FailurePolicy: FailureQueue},
	{ID: "checkpoint-save", Event: EventSubagentStop, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle"}, FailurePolicy: FailureQueue},
	{ID: "resource-release", Event: EventSubagentStop, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "agent_before_settle", "session_shutdown"}, FailurePolicy: FailureQueue},
	{ID: "dependency-unblock", Event: EventSubagentStop, Type: TypeOrchestrator, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "tool_result"}, FailurePolicy: FailureQueue},
	{ID: "worktree-reconcile", Event: EventSubagentStop, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "tool_result"}, FailurePolicy: FailureQueue},
	{ID: "session-digest", Event: EventSessionEnd, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, FailurePolicy: FailureQueue},
	{ID: "memory-consolidation", Event: EventSessionEnd, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, FailurePolicy: FailureQueue},
	{ID: "knowledge-index", Event: EventSessionEnd, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, FailurePolicy: FailureQueue},
	{ID: "final-quality-gate", Event: EventSessionEnd, Type: TypeValidator, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, RequiresConfig: []string{"qualityCommands"}, FailurePolicy: FailureQueue},
	{ID: "approval-gate", Event: EventSessionEnd, Type: TypeGuard, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, FailurePolicy: FailureBlock},
	{ID: "git-finalize", Event: EventSessionEnd, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"before_agent_start", "session_shutdown"}, RequiresConfig: []string{"gitPolicy"}, FailurePolicy: FailureQueue},
	{ID: "issue-sync", Event: EventSessionEnd, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, RequiresConfig: []string{"issueProvider"}, FailurePolicy: FailureQueue},
	{ID: "cost-report", Event: EventSessionEnd, Type: TypeObserver, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, FailurePolicy: FailureQueue},
	{ID: "unfinished-work", Event: EventSessionEnd, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, FailurePolicy: FailureQueue},
	{ID: "architecture-drift", Event: EventSessionEnd, Type: TypeValidator, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, FailurePolicy: FailureQueue},
	{ID: "session-export", Event: EventSessionEnd, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, FailurePolicy: FailureQueue},
	{ID: "completion-notify", Event: EventSessionEnd, Type: TypeObserver, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, RequiresConfig: []string{"notificationTarget"}, FailurePolicy: FailureQueue},
	{ID: "retrospective", Event: EventSessionEnd, Type: TypeFinalizer, Surface: SurfaceOmOExtension, NativeEvents: []string{"session_shutdown"}, FailurePolicy: FailureQueue},
	{ID: "reference-integrity", Event: EventSessionDelete, Type: TypeGuard, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, FailurePolicy: FailureBlock},
	{ID: "pre-delete-archive", Event: EventSessionDelete, Type: TypeFinalizer, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, FailurePolicy: FailureBlock},
	{ID: "worktree-cleanup", Event: EventSessionDelete, Type: TypeFinalizer, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, FailurePolicy: FailureBlock},
	{ID: "lease-cleanup", Event: EventSessionDelete, Type: TypeFinalizer, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, FailurePolicy: FailureContinue},
	{ID: "artifact-purge", Event: EventSessionDelete, Type: TypeFinalizer, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, FailurePolicy: FailureBlock},
	{ID: "memory-prune", Event: EventSessionDelete, Type: TypeFinalizer, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, FailurePolicy: FailureBlock},
	{ID: "vector-index-cleanup", Event: EventSessionDelete, Type: TypeFinalizer, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, RequiresConfig: []string{"vectorIndex"}, FailurePolicy: FailureBlock},
	{ID: "orphan-reaper", Event: EventSessionDelete, Type: TypeFinalizer, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, FailurePolicy: FailureContinue},
	{ID: "credential-revoke", Event: EventSessionDelete, Type: TypeFinalizer, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, RequiresConfig: []string{"temporaryCredentials"}, FailurePolicy: FailureContinue},
	{ID: "deletion-audit", Event: EventSessionDelete, Type: TypeFinalizer, Surface: SurfaceWebchat, WebchatEvents: []string{"chat_delete"}, FailurePolicy: FailureContinue},
}

var hookBundles = []Bundle{
	{ID: "core", HookIDs: []string{
		"session-recovery", "checkpoint-save", "unfinished-work", "trace-init", "session-digest", "resource-release",
		"worktree-cleanup", "lease-cleanup", "artifact-purge", "memory-prune", "orphan-reaper",
		"fetchDefaultBranch", "uncommittedChanges", "branchDivergence",
	}},
	{ID: "engineering", HookIDs: []string{"worktree-init", "subagent-worktree", "dependency-bootstrap", "baseline-validation", "quality-gate", "final-quality-gate", "git-finalize", "worktree-reconcile", "worktree-cleanup", "workspace-snapshot", "fetchDefaultBranch", "uncommittedChanges", "branchDivergence", "recentCommits", "dependencyChanges"}},
	{ID: "strict-engineering", HookIDs: []string{"worktree-init", "subagent-worktree", "dependency-bootstrap", "baseline-validation", "quality-gate", "final-quality-gate", "git-finalize", "worktree-reconcile", "worktree-cleanup", "regression-detection", "contract-validation", "completion-verification", "diff-scope-validation", "workspace-snapshot", "fetchDefaultBranch", "uncommittedChanges", "branchDivergence", "recentCommits", "dependencyChanges"}},
	{ID: "multi-agent", HookIDs: []string{"context-slice", "task-contract", "subagent-worktree", "permission-scope", "resource-reservation", "model-routing", "knowledge-prefetch", "conflict-detection", "trace-init", "agent-deduplication", "dependency-unblock", "resource-release"}},
	{ID: "autonomous", HookIDs: []string{"session-recovery", "retry-escalation", "failure-classification", "checkpoint-save", "unfinished-work", "agent-deduplication", "dependency-unblock", "task-lease"}},
	{ID: "cost-conscious", HookIDs: []string{"budget-init", "provider-healthcheck", "resource-reservation", "model-routing", "cost-report", "resource-release"}},
	{ID: "security", HookIDs: []string{
		"environment-preflight", "permission-scope", "quality-gate", "final-quality-gate", "diff-scope-validation", "artifact-collection",
		"credential-revoke", "reference-integrity", "pre-delete-archive", "artifact-purge", "memory-prune",
		"orphan-reaper", "lease-cleanup", "task-lease", "deletion-audit",
	}},
	{ID: "knowledge", HookIDs: []string{"context-bootstrap", "memory-hydrate", "knowledge-prefetch", "decision-extraction", "knowledge-index", "memory-consolidation", "architecture-drift", "session-digest", "session-export", "context-distillation"}},
	{ID: "observability", HookIDs: []string{"trace-init", "workspace-snapshot", "session-announce", "completion-notify", "cost-report", "session-digest", "session-export", "deletion-audit", "retrospective"}},
	{ID: "enterprise", HookIDs: []string{
		"permission-scope", "task-contract", "contract-validation", "quality-gate", "final-quality-gate", "approval-gate",
		"completion-verification", "diff-scope-validation", "regression-detection", "reference-integrity",
		"pre-delete-archive", "artifact-purge", "memory-prune", "deletion-audit", "session-digest", "issue-sync", "git-finalize",
		"credential-revoke", "completion-notify",
	}},
}

func Definitions() []Definition {
	definitions := make([]Definition, 0, len(lifecycleHooks)+len(newSessionHooks))
	for _, hook := range lifecycleHooks {
		definitions = append(definitions, cloneDefinition(hook))
	}
	for _, hook := range newSessionHooks {
		definitions = append(definitions, Definition{
			ID:            hook.id,
			Event:         EventSessionStart,
			Type:          TypeObserver,
			Surface:       SurfaceWebchat,
			WebchatEvents: []string{"chat_created"},
			FailurePolicy: FailureContinue,
			Legacy:        true,
		})
	}
	for i := range definitions {
		for _, bundle := range hookBundles {
			if slices.Contains(bundle.HookIDs, definitions[i].ID) {
				definitions[i].BundleIDs = append(definitions[i].BundleIDs, bundle.ID)
			}
		}
	}
	return definitions
}

func AllIDs() []string {
	definitions := Definitions()
	ids := make([]string, len(definitions))
	for i, definition := range definitions {
		ids[i] = definition.ID
	}
	return ids
}

func Bundles() []Bundle {
	bundles := make([]Bundle, len(hookBundles))
	for i, bundle := range hookBundles {
		bundles[i] = Bundle{ID: bundle.ID, HookIDs: slices.Clone(bundle.HookIDs)}
	}
	return bundles
}

func cloneDefinition(definition Definition) Definition {
	definition.NativeEvents = slices.Clone(definition.NativeEvents)
	definition.WebchatEvents = slices.Clone(definition.WebchatEvents)
	definition.RequiresConfig = slices.Clone(definition.RequiresConfig)
	definition.BundleIDs = slices.Clone(definition.BundleIDs)
	return definition
}

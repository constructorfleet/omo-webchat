// Package engineext ships the engine entrypoint and its project-hook modules
// to every omo engine the webchat starts.
package engineext

import (
	"bytes"
	_ "embed"
	"fmt"
	"os"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/atomicfile"
)

// FileName is the extension entrypoint's file name.
const FileName = "omo-webchat-processes.js"

//go:embed omo-webchat-processes.js
var processSource []byte

//go:embed omo-webchat-project-hooks.js
var projectHooksSource []byte

//go:embed omo-webchat-project-hooks-announce.js
var projectHooksAnnounceSource []byte

//go:embed omo-webchat-project-hooks-baseline.js
var projectHooksBaselineSource []byte

//go:embed omo-webchat-project-hooks-budget.js
var projectHooksBudgetSource []byte

//go:embed omo-webchat-project-hooks-provider.js
var projectHooksProviderSource []byte

//go:embed omo-webchat-project-hooks-permissions.js
var projectHooksPermissionsSource []byte

//go:embed omo-webchat-project-hooks-reservations.js
var projectHooksReservationsSource []byte

//go:embed omo-webchat-project-hooks-routing.js
var projectHooksRoutingSource []byte

//go:embed omo-webchat-project-hooks-lease.js
var projectHooksLeaseSource []byte

//go:embed omo-webchat-project-command.js
var projectCommandSource []byte

//go:embed omo-webchat-project-hooks-context.js
var projectHooksContextSource []byte

//go:embed omo-webchat-project-hooks-contract.js
var projectHooksContractSource []byte

//go:embed omo-webchat-project-hooks-conflicts.js
var projectHooksConflictsSource []byte

//go:embed omo-webchat-project-hooks-dedup.js
var projectHooksDedupSource []byte

//go:embed omo-webchat-project-hooks-knowledge.js
var projectHooksKnowledgeSource []byte

//go:embed omo-webchat-project-hooks-dependencies.js
var projectHooksDependenciesSource []byte

//go:embed omo-webchat-project-hooks-environment.js
var projectHooksEnvironmentSource []byte

//go:embed omo-webchat-project-hooks-recovery.js
var projectHooksRecoverySource []byte

//go:embed omo-webchat-project-hooks-snapshot.js
var projectHooksSnapshotSource []byte

//go:embed omo-webchat-project-hooks-slice.js
var projectHooksSliceSource []byte

//go:embed omo-webchat-project-hooks-trace.js
var projectHooksTraceSource []byte

//go:embed omo-webchat-project-hooks-task-context.js
var projectHooksTaskContextSource []byte

//go:embed omo-webchat-project-hooks-quality.js
var projectHooksQualitySource []byte

//go:embed omo-webchat-project-hooks-verification.js
var projectHooksVerificationSource []byte

//go:embed omo-webchat-project-hooks-scope.js
var projectHooksScopeSource []byte

//go:embed omo-webchat-project-hooks-regression.js
var projectHooksRegressionSource []byte

//go:embed omo-webchat-project-hooks-artifacts.js
var projectHooksArtifactsSource []byte

//go:embed omo-webchat-project-hooks-distill.js
var projectHooksDistillSource []byte

//go:embed omo-webchat-project-hooks-decisions.js
var projectHooksDecisionsSource []byte

//go:embed omo-webchat-project-hooks-failure.js
var projectHooksFailureSource []byte

//go:embed omo-webchat-project-hooks-retry.js
var projectHooksRetrySource []byte

//go:embed omo-webchat-project-hooks-checkpoint.js
var projectHooksCheckpointSource []byte

//go:embed omo-webchat-project-hooks-release.js
var projectHooksReleaseSource []byte

//go:embed omo-webchat-project-hooks-dependency.js
var projectHooksDependencySource []byte

//go:embed omo-webchat-project-hooks-worktree.js
var projectHooksWorktreeSource []byte

//go:embed omo-webchat-project-hooks-digest.js
var projectHooksDigestSource []byte

//go:embed omo-webchat-project-hooks-memory.js
var projectHooksMemorySource []byte

//go:embed omo-webchat-project-hooks-knowledge-index.js
var projectHooksKnowledgeIndexSource []byte

//go:embed omo-webchat-project-hooks-final-quality.js
var projectHooksFinalQualitySource []byte

//go:embed omo-webchat-project-hooks-approval.js
var projectHooksApprovalSource []byte

//go:embed omo-webchat-project-hooks-git.js
var projectHooksGitSource []byte

//go:embed omo-webchat-project-hooks-issue.js
var projectHooksIssueSource []byte

//go:embed omo-webchat-project-hooks-cost.js
var projectHooksCostSource []byte

//go:embed omo-webchat-project-hooks-unfinished.js
var projectHooksUnfinishedSource []byte

//go:embed omo-webchat-project-hooks-architecture.js
var projectHooksArchitectureSource []byte

//go:embed omo-webchat-project-hooks-export.js
var projectHooksExportSource []byte

//go:embed omo-webchat-project-hooks-notify.js
var projectHooksNotifySource []byte

//go:embed omo-webchat-project-hooks-retrospective.js
var projectHooksRetrospectiveSource []byte

//go:embed omo-webchat-hook-runner.js
var hookRunnerSource []byte

//go:embed omo-webchat-project-hooks-utils.js
var projectHooksUtilsSource []byte

//go:embed omo-webchat-project-http.js
var projectHttpSource []byte

type extensionSource struct {
	name   string
	source []byte
}

// Install writes the extension entrypoint and helper modules into dir and
// returns the entrypoint path. Identical files are left untouched.
func Install(dir string) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("engineext: create %s: %w", dir, err)
	}
	files := []extensionSource{
		{name: FileName, source: processSource},
		{name: "omo-webchat-project-hooks.js", source: projectHooksSource},
		{name: "omo-webchat-project-hooks-announce.js", source: projectHooksAnnounceSource},
		{name: "omo-webchat-project-hooks-baseline.js", source: projectHooksBaselineSource},
		{name: "omo-webchat-project-hooks-budget.js", source: projectHooksBudgetSource},
		{name: "omo-webchat-project-hooks-provider.js", source: projectHooksProviderSource},
		{name: "omo-webchat-project-hooks-permissions.js", source: projectHooksPermissionsSource},
		{name: "omo-webchat-project-hooks-reservations.js", source: projectHooksReservationsSource},
		{name: "omo-webchat-project-hooks-routing.js", source: projectHooksRoutingSource},
		{name: "omo-webchat-project-hooks-lease.js", source: projectHooksLeaseSource},
		{name: "omo-webchat-project-command.js", source: projectCommandSource},
		{name: "omo-webchat-project-hooks-context.js", source: projectHooksContextSource},
		{name: "omo-webchat-project-hooks-contract.js", source: projectHooksContractSource},
		{name: "omo-webchat-project-hooks-conflicts.js", source: projectHooksConflictsSource},
		{name: "omo-webchat-project-hooks-dedup.js", source: projectHooksDedupSource},
		{name: "omo-webchat-project-hooks-knowledge.js", source: projectHooksKnowledgeSource},
		{name: "omo-webchat-project-hooks-dependencies.js", source: projectHooksDependenciesSource},
		{name: "omo-webchat-project-hooks-environment.js", source: projectHooksEnvironmentSource},
		{name: "omo-webchat-project-hooks-recovery.js", source: projectHooksRecoverySource},
		{name: "omo-webchat-project-hooks-snapshot.js", source: projectHooksSnapshotSource},
		{name: "omo-webchat-project-hooks-slice.js", source: projectHooksSliceSource},
		{name: "omo-webchat-project-hooks-trace.js", source: projectHooksTraceSource},
		{name: "omo-webchat-project-hooks-task-context.js", source: projectHooksTaskContextSource},
		{name: "omo-webchat-project-hooks-quality.js", source: projectHooksQualitySource},
		{name: "omo-webchat-project-hooks-verification.js", source: projectHooksVerificationSource},
		{name: "omo-webchat-project-hooks-scope.js", source: projectHooksScopeSource},
		{name: "omo-webchat-project-hooks-regression.js", source: projectHooksRegressionSource},
		{name: "omo-webchat-project-hooks-artifacts.js", source: projectHooksArtifactsSource},
		{name: "omo-webchat-project-hooks-distill.js", source: projectHooksDistillSource},
		{name: "omo-webchat-project-hooks-decisions.js", source: projectHooksDecisionsSource},
		{name: "omo-webchat-project-hooks-failure.js", source: projectHooksFailureSource},
		{name: "omo-webchat-project-hooks-retry.js", source: projectHooksRetrySource},
		{name: "omo-webchat-project-hooks-checkpoint.js", source: projectHooksCheckpointSource},
		{name: "omo-webchat-project-hooks-release.js", source: projectHooksReleaseSource},
		{name: "omo-webchat-project-hooks-dependency.js", source: projectHooksDependencySource},
		{name: "omo-webchat-project-hooks-worktree.js", source: projectHooksWorktreeSource},
		{name: "omo-webchat-project-hooks-digest.js", source: projectHooksDigestSource},
		{name: "omo-webchat-project-hooks-memory.js", source: projectHooksMemorySource},
		{name: "omo-webchat-project-hooks-knowledge-index.js", source: projectHooksKnowledgeIndexSource},
		{name: "omo-webchat-project-hooks-final-quality.js", source: projectHooksFinalQualitySource},
		{name: "omo-webchat-project-hooks-approval.js", source: projectHooksApprovalSource},
		{name: "omo-webchat-project-hooks-git.js", source: projectHooksGitSource},
		{name: "omo-webchat-project-hooks-issue.js", source: projectHooksIssueSource},
		{name: "omo-webchat-project-hooks-cost.js", source: projectHooksCostSource},
		{name: "omo-webchat-project-hooks-unfinished.js", source: projectHooksUnfinishedSource},
		{name: "omo-webchat-project-hooks-architecture.js", source: projectHooksArchitectureSource},
		{name: "omo-webchat-project-hooks-export.js", source: projectHooksExportSource},
		{name: "omo-webchat-project-hooks-notify.js", source: projectHooksNotifySource},
		{name: "omo-webchat-project-hooks-retrospective.js", source: projectHooksRetrospectiveSource},
		{name: "omo-webchat-hook-runner.js", source: hookRunnerSource},
		{name: "omo-webchat-project-hooks-utils.js", source: projectHooksUtilsSource},
		{name: "omo-webchat-project-http.js", source: projectHttpSource},
	}
	for _, file := range files {
		if err := installFile(dir, file); err != nil {
			return "", err
		}
	}
	return filepath.Join(dir, FileName), nil
}

func installFile(dir string, file extensionSource) error {
	path := filepath.Join(dir, file.name)
	if current, err := os.ReadFile(path); err == nil && bytes.Equal(current, file.source) {
		return nil
	}
	if err := atomicfile.WriteBytes(path, file.source, 0o600); err != nil {
		return fmt.Errorf("engineext: install %s: %w", path, err)
	}
	return nil
}

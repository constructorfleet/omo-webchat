package engineext

import (
	"os"
	"path/filepath"
	"testing"
)

func TestInstall_writes_project_hook_modules_beside_the_process_entrypoint(t *testing.T) {
	dir := t.TempDir()

	entrypoint, err := Install(dir)
	if err != nil {
		t.Fatalf("install engine extensions: %v", err)
	}
	if want := filepath.Join(dir, FileName); entrypoint != want {
		t.Fatalf("entrypoint = %q, want %q", entrypoint, want)
	}
	for _, name := range []string{
		"omo-webchat-project-hooks.js",
		"omo-webchat-project-hooks-announce.js",
		"omo-webchat-project-hooks-baseline.js",
		"omo-webchat-project-hooks-budget.js",
		"omo-webchat-project-hooks-provider.js",
		"omo-webchat-project-hooks-permissions.js",
		"omo-webchat-project-hooks-reservations.js",
		"omo-webchat-project-hooks-routing.js",
		"omo-webchat-project-hooks-lease.js",
		"omo-webchat-project-command.js",
		"omo-webchat-project-hooks-context.js",
		"omo-webchat-project-hooks-contract.js",
		"omo-webchat-project-hooks-conflicts.js",
		"omo-webchat-project-hooks-dedup.js",
		"omo-webchat-project-hooks-knowledge.js",
		"omo-webchat-project-hooks-dependencies.js",
		"omo-webchat-project-hooks-environment.js",
		"omo-webchat-project-hooks-recovery.js",
		"omo-webchat-project-hooks-snapshot.js",
		"omo-webchat-project-hooks-slice.js",
		"omo-webchat-project-hooks-trace.js",
		"omo-webchat-project-hooks-task-context.js",
		"omo-webchat-project-hooks-quality.js",
		"omo-webchat-project-hooks-verification.js",
		"omo-webchat-project-hooks-scope.js",
		"omo-webchat-project-hooks-regression.js",
		"omo-webchat-project-hooks-artifacts.js",
		"omo-webchat-project-hooks-distill.js",
		"omo-webchat-project-hooks-decisions.js",
		"omo-webchat-project-hooks-failure.js",
		"omo-webchat-project-hooks-retry.js",
		"omo-webchat-project-hooks-checkpoint.js",
		"omo-webchat-project-hooks-release.js",
		"omo-webchat-project-hooks-dependency.js",
		"omo-webchat-project-hooks-worktree.js",
		"omo-webchat-project-hooks-digest.js",
		"omo-webchat-project-hooks-memory.js",
		"omo-webchat-project-hooks-knowledge-index.js",
		"omo-webchat-project-hooks-final-quality.js",
		"omo-webchat-project-hooks-approval.js",
		"omo-webchat-project-hooks-git.js",
		"omo-webchat-project-hooks-issue.js",
		"omo-webchat-project-hooks-cost.js",
		"omo-webchat-project-hooks-unfinished.js",
		"omo-webchat-project-hooks-architecture.js",
		"omo-webchat-project-hooks-export.js",
		"omo-webchat-project-hooks-notify.js",
		"omo-webchat-project-hooks-retrospective.js",
		"omo-webchat-hook-runner.js",
		"omo-webchat-project-hooks-utils.js",
		"omo-webchat-project-http.js",
	} {
		if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
			t.Errorf("project hook module %q was not installed: %v", name, err)
		}
	}
}

package session

import (
	"path/filepath"
	"testing"
)

func TestRuntimeOpen_preserves_task_and_goal_scope_across_private_generations(t *testing.T) {
	// Given: stable task/goal records and conflicting legacy task data in CWD.
	root := t.TempDir()
	chat := filepath.Join(root, ".omo", "webchat-runtime", "v1", "local", "chat-one")
	state := filepath.Join(chat, "state")
	writeProjectActivity(t, state, "managed-task", "durable-one")
	writeActivityStoreJSON(t, filepath.Join(state, "goal", "durable-one.json"), map[string]any{"version": 1, "goal": map[string]any{"threadId": "durable-one", "objective": "managed objective", "status": "active"}})
	for _, generation := range []string{"first", "second"} {
		t.Run(generation, func(t *testing.T) {
			cwd := filepath.Join(chat, "generations", generation, "worktrees", "primary")
			writeProjectActivity(t, filepath.Join(cwd, ".omo", "senpi-task"), "legacy-task", "durable-one")
			scope := AgentDirScope{AgentDir: t.TempDir(), CWD: cwd, DurableSessionID: "durable-one"}
			// When
			catalog, err := ReadDagCatalog(t.Context(), scope)
			goal, goalErr := ReadGoalState(t.Context(), scope)
			// Then: runtime placement does not change logical task or durable goal identity.
			if err != nil || len(catalog) != 1 || catalog[0].RunID != "run-managed-task" {
				t.Fatalf("task scope=%+v %v", catalog, err)
			}
			if goalErr != nil || goal == nil || goal.Status != "active" {
				t.Fatalf("goal scope=%+v %v", goal, goalErr)
			}
		})
	}
}

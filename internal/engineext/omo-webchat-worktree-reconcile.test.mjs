import { afterEach, describe, expect, test } from "bun:test";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat worktree reconciliation", () => {
  test("records OmO's preserved patch and conflict when an isolated merge fails", async () => {
    const cwd = await createProject({}, "worktree-reconcile");
    try {
      const session = fakeSession("chat-0123456789abcdef0123456789abcdef", cwd);
      await runBeforeAgentStart(session, "Review the isolated task results.");
      const result = await session.hook("tool_result")({
        type: "tool_result",
        toolCallId: "task-conflict",
        toolName: "task",
        input: { prompt: "Update src/app.ts." },
        content: [{ type: "text", text: "The isolated task completed with a merge conflict." }],
        details: {
          task_id: "task-conflict",
          status: "completed",
          isolation: {
            backend: "git-worktree",
            merge_result: {
              kind: "branch-merge-failed",
              changesApplied: false,
              branchName: "omo/task-conflict",
              patchPath: ".omo/tasks/task-conflict.patch",
              summaryPath: ".omo/tasks/task-conflict-summary.md",
              conflict: "both modified: src/app.ts",
              manualCommand: "git cherry-pick <task-commit>",
            },
          },
        },
        isError: false,
      }, session.context);

      expect(result?.details?.worktreeReconciliation).toMatchObject({
        status: "preserved",
        taskId: "task-conflict",
        mergeKind: "branch-merge-failed",
        branchName: "omo/task-conflict",
        patchPath: ".omo/tasks/task-conflict.patch",
        summaryPath: ".omo/tasks/task-conflict-summary.md",
        conflict: "both modified: src/app.ts",
      });
      const recordPath = join(cwd, ".omo", "webchat", "reconciliations", "task-conflict.json");
      const record = JSON.parse(await readFile(recordPath, "utf8"));
      expect(record.status).toBe("preserved");
      expect(record.mergeResult.manualCommand).toBe("git cherry-pick <task-commit>");
      expect((await stat(recordPath)).mode & 0o777).toBe(0o600);
      expect(result?.content?.at(-1)?.text).toContain("patch");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("records a successfully applied isolated result without re-merging it", async () => {
    const cwd = await createProject({}, "worktree-reconcile");
    try {
      const session = fakeSession("chat-fedcba9876543210fedcba9876543210", cwd);
      await runBeforeAgentStart(session, "Review the isolated task results.");
      const result = await session.hook("tool_result")({
        type: "tool_result",
        toolCallId: "task-applied",
        toolName: "task",
        input: { prompt: "Add the API tests." },
        content: [{ type: "text", text: "The isolated task completed." }],
        details: {
          task_id: "task-applied",
          status: "completed",
          isolation: {
            backend: "git-worktree",
            merge_result: {
              kind: "applied",
              changesApplied: true,
              filesChanged: 3,
            },
          },
        },
        isError: false,
      }, session.context);

      expect(result?.details?.worktreeReconciliation).toMatchObject({
        status: "reconciled",
        taskId: "task-applied",
        mergeKind: "applied",
        changesApplied: true,
        filesChanged: 3,
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

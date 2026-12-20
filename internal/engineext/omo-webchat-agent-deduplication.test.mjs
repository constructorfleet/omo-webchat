import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent assignment deduplication", () => {
  test("blocks equivalent active and completed child assignments", async () => {
    const cwd = await createProject({
      completedRetentionMs: 60_000,
    }, "agent-deduplication");
    try {
      const rootId = "chat-root-89abcdef0123456789abcdef01234567";
      const root = fakeSession(rootId, cwd);
      const assignment = "Investigate the database migration advisory lock.";
      await runBeforeAgentStart(root, "Coordinate the migration work.");
      const child = fakeSession("chat-child-9abcdef0123456789abcdef012345678", cwd, {
        spawnedBy: {
          parentSessionId: rootId,
          rootSessionId: rootId,
          taskId: "task-migration-lock",
        },
      });
      await runBeforeAgentStart(child, assignment);
      const duplicate = async (prompt, toolCallId) => root.hook("tool_call")({
        type: "tool_call",
        toolCallId,
        toolName: "task",
        input: { prompt },
      }, root.context);

      const active = await duplicate("  INVESTIGATE the database migration advisory lock! ", "duplicate-active");
      expect(active?.block).toBe(true);
      expect(active?.reason).toContain("active");

      child.hook("agent_settled")?.({ type: "agent_settled" });
      await child.hook("session_shutdown")();
      const completed = await duplicate(assignment, "duplicate-completed");
      expect(completed?.block).toBe(true);
      expect(completed?.reason).toContain("completed");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("rejects equivalent assignments inside one task batch", async () => {
    const cwd = await createProject({}, "agent-deduplication");
    try {
      const root = fakeSession("chat-root-abcdef0123456789abcdef0123456789", cwd);
      await runBeforeAgentStart(root, "Coordinate child work.");
      const result = await root.hook("tool_call")({
        type: "tool_call",
        toolCallId: "duplicate-batch",
        toolName: "task",
        input: {
          tasks: [
            { prompt: "Update the API contract test." },
            { prompt: "  update the API contract test! " },
          ],
        },
      }, root.context);

      expect(result?.block).toBe(true);
      expect(result?.reason).toContain("batch");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

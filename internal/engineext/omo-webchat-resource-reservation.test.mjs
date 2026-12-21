import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent resource reservation", () => {
  test("applies configured token, cost, time, and tool-call budgets to a child", async () => {
    const cwd = await createProject({
      maxConcurrentChildren: 1,
      limits: {
        tokenLimit: 100,
        costLimitUsd: 0.1,
        timeLimitMs: 60_000,
        toolCallLimit: 2,
      },
    }, "resource-reservation");
    try {
      const session = fakeSession("chat-child-abcdef0123456789abcdef0123456789", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-bcdef0123456789abcdef0123456789a",
          rootSessionId: "chat-parent-bcdef0123456789abcdef0123456789a",
          taskId: "task-budgeted-child",
        },
      });
      const start = await runBeforeAgentStart(session, "Inspect the project.");

      expect(start?.message?.content ?? "").toContain("100 tokens");
      session.hook("message_end")({
        type: "message_end",
        message: { usage: { totalTokens: 100, cost: { total: 0.1 } } },
      });
      const blocked = await session.hook("tool_call")({
        type: "tool_call",
        toolCallId: "child-read",
        toolName: "read",
        input: { path: "README.md" },
      }, session.context);

      expect(blocked?.block).toBe(true);
      expect(blocked?.reason).toContain("budget-init");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("blocks task creation at the parent limit and releases the slot at child shutdown", async () => {
    const cwd = await createProject({ maxConcurrentChildren: 1 }, "resource-reservation");
    try {
      const root = fakeSession("chat-root-cdef0123456789abcdef0123456789ab", cwd);
      await runBeforeAgentStart(root, "Coordinate child work.");
      const child = fakeSession("chat-child-def0123456789abcdef0123456789abc", cwd, {
        spawnedBy: {
          parentSessionId: "chat-root-cdef0123456789abcdef0123456789ab",
          rootSessionId: "chat-root-cdef0123456789abcdef0123456789ab",
          taskId: "task-existing-child",
        },
      });
      await runBeforeAgentStart(child, "Inspect one assigned area.");
      const taskEvent = {
        type: "tool_call",
        toolCallId: "task-second",
        toolName: "task",
        input: { prompt: "Inspect another area." },
      };

      expect((await root.hook("tool_call")(taskEvent, root.context))?.block).toBe(true);
      await child.hook("session_shutdown")();
      expect(await root.hook("tool_call")({
        ...taskEvent,
        toolCallId: "task-after-release",
        input: { prompt: "Inspect another area." },
      }, root.context)).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("rejects a batch larger than the available concurrency slots", async () => {
    const cwd = await createProject({ maxConcurrentChildren: 1 }, "resource-reservation");
    try {
      const root = fakeSession("chat-root-ef0123456789abcdef0123456789abcd", cwd);
      await runBeforeAgentStart(root, "Coordinate child work.");
      const result = await root.hook("tool_call")({
        type: "tool_call",
        toolCallId: "task-batch",
        toolName: "task",
        input: { tasks: [{ prompt: "First area." }, { prompt: "Second area." }] },
      }, root.context);

      expect(result?.block).toBe(true);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

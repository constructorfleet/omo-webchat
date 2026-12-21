import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent trace initialization", () => {
  test("exposes stable root, parent, child, and task correlation", async () => {
    const cwd = await createProject({}, "trace-init");
    try {
      const session = fakeSession("chat-child-456789abcdef0123456789abcdef0123", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-56789abcdef0123456789abcdef01234",
          rootSessionId: "chat-root-6789abcdef0123456789abcdef012345",
          taskId: "task-trace-parent-child",
        },
      });

      const result = await runBeforeAgentStart(session, "Inspect the task trace.");

      expect(result?.message?.details).toMatchObject({
        hookId: "trace-init",
        status: "correlated",
        sessionId: "chat-child-456789abcdef0123456789abcdef0123",
        parentSessionId: "chat-parent-56789abcdef0123456789abcdef01234",
        rootSessionId: "chat-root-6789abcdef0123456789abcdef012345",
        taskId: "task-trace-parent-child",
        correlationId: "chat-root-6789abcdef0123456789abcdef012345/task-trace-parent-child",
        tracePropagation: "runtime-managed",
      });
      expect(result?.message?.content).toContain("task-trace-parent-child");
      expect(result?.message?.content).toContain("OmO");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not initialize subagent trace metadata for the root session", async () => {
    const cwd = await createProject({}, "trace-init");
    try {
      const session = fakeSession("chat-root-789abcdef0123456789abcdef0123456", cwd);
      expect(await runBeforeAgentStart(session, "Run root work.")).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

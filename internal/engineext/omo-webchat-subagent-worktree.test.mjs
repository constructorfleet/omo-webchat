import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent worktree", () => {
  test("requests OmO's isolated task execution for a single child", async () => {
    const cwd = await createProject({}, "subagent-worktree");
    try {
      const session = fakeSession("chat-root-4567890abcdef0123456789abcdef012", cwd);
      const event = {
        type: "tool_call",
        toolCallId: "task-single",
        toolName: "task",
        input: { prompt: "Inspect the migration lock." },
      };

      await session.hook("tool_call")(event, session.context);

      expect(event.input.isolated).toBe(true);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("requests isolated execution for every task in a batch", async () => {
    const cwd = await createProject({}, "subagent-worktree");
    try {
      const session = fakeSession("chat-root-567890abcdef0123456789abcdef0123", cwd);
      const event = {
        type: "tool_call",
        toolCallId: "task-batch",
        toolName: "task",
        input: { tasks: [{ prompt: "Inspect the migration lock." }, { prompt: "Check the schema version." }] },
      };

      await session.hook("tool_call")(event, session.context);

      expect(event.input.tasks.map((task) => task.isolated)).toEqual([true, true]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not change task settings when disabled or affect other tools", async () => {
    const cwd = await createProject({}, "context-slice");
    try {
      const session = fakeSession("chat-root-67890abcdef0123456789abcdef01234", cwd);
      const taskEvent = {
        type: "tool_call",
        toolCallId: "task-disabled",
        toolName: "task",
        input: { prompt: "Inspect the migration lock.", isolated: false },
      };
      const bashEvent = {
        type: "tool_call",
        toolCallId: "bash",
        toolName: "bash",
        input: { command: "pwd" },
      };

      await session.hook("tool_call")(taskEvent, session.context);
      await session.hook("tool_call")(bashEvent, session.context);

      expect(taskEvent.input.isolated).toBe(false);
      expect(bashEvent.input.command).toBe("pwd");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

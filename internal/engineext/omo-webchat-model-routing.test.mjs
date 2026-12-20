import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent model routing", () => {
  test("routes by task complexity while preserving explicit targets", async () => {
    const cwd = await createProject({
      categories: {
        simple: "quick",
        standard: "unspecified-low",
        complex: "deep",
      },
    }, "model-routing");
    try {
      const session = fakeSession("chat-root-f0123456789abcdef0123456789abcde", cwd);
      await runBeforeAgentStart(session, "Plan child assignments.");
      const route = async (input) => {
        const event = { type: "tool_call", toolCallId: "task-route", toolName: "task", input };
        await session.hook("tool_call")(event, session.context);
        return event.input;
      };

      expect((await route({ prompt: "Fix a typo in README.md." })).category).toBe("quick");
      expect((await route({
        prompt: "Update the account settings handler and add a focused regression test for the new response shape.",
      })).category).toBe("unspecified-low");
      expect((await route({
        prompt: "Design a security architecture migration across session, filesystem, and task execution; verify it with integration tests.",
      })).category).toBe("deep");
      expect((await route({ prompt: "Inspect the docs.", category: "custom-review" })).category).toBe("custom-review");
      expect((await route({ prompt: "Inspect the docs.", subagent_type: "librarian" })).category).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("routes unassigned batch items independently and keeps explicit item targets", async () => {
    const cwd = await createProject({
      categories: {
        simple: "quick",
        standard: "unspecified-low",
        complex: "deep",
      },
    }, "model-routing");
    try {
      const session = fakeSession("chat-root-0123456789abcdef0123456789abcdef", cwd);
      await runBeforeAgentStart(session, "Plan child assignments.");
      const event = {
        type: "tool_call",
        toolCallId: "task-route-batch",
        toolName: "task",
        input: {
          task_summary: "Route these independent assignments.",
          tasks: [
            {
              prompt: "Rename one variable.",
              task_summary: "Small edit",
              description: "Keep the existing behavior.",
            },
            {
              prompt: "Design an auth migration across multiple packages.",
              task_summary: "Plan the change",
            },
            {
              prompt: "Research the current API.",
              category: "custom-research",
              description: "Use the explicit research target.",
            },
          ],
        },
      };

      await session.hook("tool_call")(event, session.context);

      expect(event.input).toEqual({
        task_summary: "Route these independent assignments.",
        tasks: [
          {
            prompt: "Rename one variable.",
            task_summary: "Small edit",
            description: "Keep the existing behavior.",
            category: "quick",
          },
          {
            prompt: "Design an auth migration across multiple packages.",
            task_summary: "Plan the change",
            category: "deep",
          },
          {
            prompt: "Research the current API.",
            category: "custom-research",
            description: "Use the explicit research target.",
          },
        ],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not transform tool payloads outside task calls", async () => {
    const cwd = await createProject({
      categories: { simple: "quick" },
    }, "model-routing");
    try {
      const session = fakeSession("chat-root-1123456789abcdef0123456789abcdef", cwd);
      await runBeforeAgentStart(session, "Route child assignments.");
      const event = {
        type: "tool_call",
        toolCallId: "read-route",
        toolName: "read",
        input: { path: "README.md" },
      };

      await session.hook("tool_call")(event, session.context);

      expect(event.input).toEqual({ path: "README.md" });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat resource release", () => {
  test("clears a child's unused budget reservation at final settlement", async () => {
    const cwd = await createProject({
      maxConcurrentChildren: 2,
      limits: { toolCallLimit: 0 },
    }, "resource-reservation");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("resource-release");
      config.webchat.options["resource-release"] = {};
      await writeFile(configPath, JSON.stringify(config));
      const child = fakeSession("chat-0123456789abcdef0123456789abcdef", cwd, {
        spawnedBy: {
          parentSessionId: "chat-123456789abcdef0123456789abcdef0",
          rootSessionId: "chat-123456789abcdef0123456789abcdef0",
          taskId: "task-release-budget",
        },
      });
      await runBeforeAgentStart(child, "Inspect the project.");
      expect(await child.hook("tool_call")({
        type: "tool_call",
        toolCallId: "budget-is-active",
        toolName: "read",
        input: { path: "README.md" },
      }, child.context)).toMatchObject({ block: true });

      const result = await child.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: "The assigned work is complete." }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, child.context);

      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "resource-release",
        status: "released",
        taskId: "task-release-budget",
        released: { budget: true },
      });
      expect(await child.hook("tool_call")({
        type: "tool_call",
        toolCallId: "budget-is-released",
        toolName: "read",
        input: { path: "README.md" },
      }, child.context)).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("releases a session-owned task lease when the session shuts down", async () => {
    const cwd = await createProject({ resources: ["issue:42"] }, "task-lease");
    try {
      const session = fakeSession("chat-lease-owner-one", cwd);
      await runBeforeAgentStart(session);
      const directory = join(cwd, ".omo", "webchat", "leases");
      expect(await readdir(directory)).toHaveLength(1);

      await session.hook("session_shutdown")();

      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

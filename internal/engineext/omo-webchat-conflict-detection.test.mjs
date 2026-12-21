import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent conflict detection", () => {
  test("holds file and resource claims until the owning child shuts down", async () => {
    const cwd = await createProject({}, "conflict-detection");
    const source = join(cwd, "src");
    await mkdir(source);
    await writeFile(join(source, "auth.ts"), "export const auth = true;\n");
    try {
      const rootId = "chat-root-123456789abcdef0123456789abcdef0";
      const root = fakeSession(rootId, cwd);
      const first = fakeSession("chat-child-23456789abcdef0123456789abcdef01", cwd, {
        spawnedBy: { parentSessionId: rootId, rootSessionId: rootId, taskId: "task-auth-one" },
      });
      const second = fakeSession("chat-child-3456789abcdef0123456789abcdef012", cwd, {
        spawnedBy: { parentSessionId: rootId, rootSessionId: rootId, taskId: "task-auth-two" },
      });
      await Promise.all([
        runBeforeAgentStart(first, "Edit the auth module."),
        runBeforeAgentStart(second, "Review the auth module."),
      ]);
      const edit = (session, toolCallId, toolName, input) => session.hook("tool_call")({
        type: "tool_call",
        toolCallId,
        toolName,
        input,
      }, session.context);

      expect(await edit(first, "edit-one", "edit", {
        path: "src/auth.ts",
        edits: [{ oldText: "true", newText: "false" }],
      })).toBeUndefined();
      expect(await edit(first, "resource-one", "mcp__db__query", {
        resource: "database:migrations",
      })).toBeUndefined();
      expect((await edit(second, "write-two", "write", {
        path: "src/auth.ts",
        content: "export const auth = false;\n",
      }))?.block).toBe(true);
      expect((await edit(second, "resource-two", "mcp__db__query", {
        resource: "database:migrations",
      }))?.block).toBe(true);

      first.hook("session_shutdown")();
      expect(await edit(second, "write-after-release", "write", {
        path: "src/auth.ts",
        content: "export const auth = false;\n",
      })).toBeUndefined();
      root.hook("session_shutdown")();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

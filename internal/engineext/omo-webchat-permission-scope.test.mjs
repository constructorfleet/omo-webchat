import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent permission scope", () => {
  test("limits child tools, paths, commands, and external resources", async () => {
    const cwd = await createProject({
      allowedTools: ["read", "write", "bash", "mcp__docs__fetch"],
      allowedPaths: ["docs"],
      allowedCommands: ["git status --short", "curl https://other.example.test/api"],
      allowedResources: ["https://docs.example.test"],
    }, "permission-scope");
    const docs = join(cwd, "docs");
    const outside = join(cwd, "outside");
    await Promise.all([mkdir(docs), mkdir(outside)]);
    await Promise.all([
      writeFile(join(docs, "overview.md"), "Project overview."),
      writeFile(join(outside, "private.md"), "Private data."),
      symlink(join(outside, "private.md"), join(docs, "private-link.md")),
    ]);
    try {
      const session = fakeSession("chat-child-7890abcdef0123456789abcdef012345", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-890abcdef0123456789abcdef0123456",
          rootSessionId: "chat-parent-890abcdef0123456789abcdef0123456",
          taskId: "task-permission-scope",
        },
      });
      await runBeforeAgentStart(session, "Inspect project documentation.");

      const call = async (toolName, input) => session.hook("tool_call")({
        type: "tool_call",
        toolCallId: `permission-${toolName}`,
        toolName,
        input,
      }, session.context);

      expect(await call("read", { path: "docs/overview.md" })).toBeUndefined();
      expect((await call("read", { path: "outside/private.md" }))?.block).toBe(true);
      expect((await call("read", { path: "docs/private-link.md" }))?.block).toBe(true);
      expect((await call("task_send", { to: "parent", message: "escape" }))?.block).toBe(true);
      expect(await call("bash", { command: "git status --short" })).toBeUndefined();
      expect((await call("bash", { command: "git status --short && cat .env" }))?.block).toBe(true);
      expect((await call("bash", { command: "curl https://other.example.test/api" }))?.block).toBe(true);
      expect(await call("mcp__docs__fetch", { resource: "https://docs.example.test/api" })).toBeUndefined();
      expect((await call("mcp__docs__fetch", { resource: "https://other.example.test/api" }))?.block).toBe(true);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not impose a child scope on the root session", async () => {
    const cwd = await createProject({
      allowedTools: [],
      allowedPaths: [],
    }, "permission-scope");
    try {
      const session = fakeSession("chat-root-90abcdef0123456789abcdef01234567", cwd);
      await runBeforeAgentStart(session, "Run a project check.");
      expect(await session.hook("tool_call")({
        type: "tool_call",
        toolCallId: "root-bash",
        toolName: "bash",
        input: { command: "git status --short" },
      }, session.context)).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

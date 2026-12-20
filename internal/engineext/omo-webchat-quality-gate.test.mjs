import { afterEach, describe, expect, test } from "bun:test";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent quality gate", () => {
  test("runs configured commands and gives one correction turn on failure", async () => {
    const cwd = await createProject({
      qualityCommands: [{ command: "node", args: ["quality-check.mjs"] }],
      maxCorrections: 1,
      maxOutputBytes: 2048,
    }, "quality-gate");
    const checkPath = join(cwd, "quality-check.mjs");
    try {
      await writeFile(checkPath, 'process.stdout.write("lint-failure"); process.exitCode = 1;\n');
      const session = fakeSession("chat-child-456789abcdef0123456789abcdef0123", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-56789abcdef0123456789abcdef01234",
          rootSessionId: "chat-parent-56789abcdef0123456789abcdef01234",
          taskId: "task-quality-check",
        },
      });
      await runBeforeAgentStart(session, "Update the API response.");
      const settle = () => session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: "Updated the API response." }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, session.context);

      const failed = await settle();
      expect(failed?.continue).toBe(true);
      expect(failed?.entries?.[0]?.details).toMatchObject({
        hookId: "quality-gate",
        status: "failed",
        commands: [{ command: "node", status: "failed", exitCode: 1 }],
      });
      expect(failed?.entries?.[0]?.content).toContain("lint-failure");

      await writeFile(checkPath, 'process.stdout.write("quality-pass");\n');
      const passed = await settle();
      expect(passed?.continue).not.toBe(true);
      expect(passed?.entries?.[0]?.details).toMatchObject({
        hookId: "quality-gate",
        status: "passed",
        commands: [{ command: "node", status: "passed", exitCode: 0 }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent checkpoint save", () => {
  test("persists incomplete work in the SessionStart recovery format", async () => {
    const cwd = await createProject({}, "checkpoint-save");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("session-recovery");
      config.webchat.options["session-recovery"] = {};
      await writeFile(configPath, JSON.stringify(config));
      const child = fakeSession("chat-0123456789abcdef0123456789abcdef", cwd, {
        spawnedBy: {
          parentSessionId: "chat-123456789abcdef0123456789abcdef0",
          rootSessionId: "chat-123456789abcdef0123456789abcdef0",
          taskId: "task-resumable",
        },
      });
      await runBeforeAgentStart(child, "Implement the payment parser and verify malformed input.");

      const result = await child.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: [
            "Outcome: PARTIAL",
            "Summary: Parser implemented; malformed-input checks remain.",
            "Evidence:",
            "- node verify-parser.mjs: parser checks passed",
            "Unresolved:",
            "- Add malformed-input tests.",
          ].join("\n") }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, child.context);

      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "checkpoint-save",
        status: "saved",
        taskId: "task-resumable",
        checkpointStatus: "partial",
        checkpointPath: ".omo/webchat/checkpoints/task-resumable.json",
      });
      const checkpointPath = join(cwd, ".omo", "webchat", "checkpoints", "task-resumable.json");
      const checkpoint = JSON.parse(await readFile(checkpointPath, "utf8"));
      expect(checkpoint).toMatchObject({
        version: 1,
        sessionId: "chat-0123456789abcdef0123456789abcdef",
        taskId: "task-resumable",
        status: "partial",
      });
      expect(checkpoint.summary).toContain("malformed-input tests");
      expect((await stat(checkpointPath)).mode & 0o777).toBe(0o600);

      const recovered = await runBeforeAgentStart(fakeSession("chat-fedcba9876543210fedcba9876543210", cwd));
      expect(recovered?.message?.details).toMatchObject({
        hookId: "session-recovery",
        status: "recovered",
        checkpoints: [{
          sessionId: "chat-0123456789abcdef0123456789abcdef",
          taskId: "task-resumable",
          status: "partial",
        }],
      });
      expect(recovered?.message?.content).toContain("malformed-input tests");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not persist a checkpoint for completed work without failures", async () => {
    const cwd = await createProject({}, "checkpoint-save");
    try {
      const child = fakeSession("chat-fedcba9876543210fedcba9876543210", cwd, {
        spawnedBy: {
          parentSessionId: "chat-edcba9876543210fedcba9876543210f",
          rootSessionId: "chat-edcba9876543210fedcba9876543210f",
          taskId: "task-complete",
        },
      });
      await runBeforeAgentStart(child, "Implement the parser.");
      const result = await child.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: [
            "Outcome: COMPLETE",
            "Summary: Implemented the parser.",
            "Evidence:",
            "- node verify-parser.mjs: passed",
            "Unresolved: none",
          ].join("\n") }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, child.context);

      expect(result).toBeUndefined();
      await expect(readFile(join(cwd, ".omo", "webchat", "checkpoints", "task-complete.json")))
        .rejects.toThrow();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

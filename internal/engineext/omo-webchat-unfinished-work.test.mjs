import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat unfinished work", () => {
  test("consolidates root and child partial work into the next session recovery checkpoint", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "unfinished-work");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("session-recovery");
      config.webchat.options["session-recovery"] = {};
      await writeFile(configPath, JSON.stringify(config));
      await mkdir(join(cwd, ".omo", "webchat", "handoffs"), { recursive: true });
      await writeFile(join(cwd, ".omo", "webchat", "handoffs", "task-child.json"), JSON.stringify({
        version: 1,
        taskId: "task-child",
        rootSessionId: sessionId,
        outcome: "partial",
        summary: "Parser handles valid input.",
        unresolved: ["Add malformed-input coverage."],
      }));
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Implement the payment parser.");
      await session.hook("message_end")({
        type: "message_end",
        message: {
          role: "assistant",
          content: [{ type: "text", text: [
            "Outcome: PARTIAL",
            "Summary: Parser implementation is incomplete.",
            "Unresolved:",
            "- Run the malformed-input test suite.",
          ].join("\n") }],
        },
      }, session.context);

      await session.hook("session_shutdown")();

      const checkpointPath = join(cwd, ".omo", "webchat", "checkpoints", `session-${sessionId}.json`);
      const checkpoint = JSON.parse(await readFile(checkpointPath, "utf8"));
      expect(checkpoint).toMatchObject({
        version: 1,
        sessionId,
        taskId: `session-${sessionId}`,
        status: "partial",
      });
      expect(checkpoint.summary).toContain("Run the malformed-input test suite.");
      expect(checkpoint.summary).toContain("Add malformed-input coverage.");
      const resumed = await runBeforeAgentStart(
        fakeSession("chat-fedcba9876543210fedcba9876543210", cwd),
        "Continue unfinished work.",
      );
      expect(resumed?.message?.details?.checkpoints).toContainEqual({
        sessionId,
        taskId: `session-${sessionId}`,
        status: "partial",
        updatedAt: checkpoint.updatedAt,
        summary: checkpoint.summary.slice(0, 2048),
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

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

describe("omo-webchat subagent completion verification", () => {
  test("runs independent verification commands and checks declared deliverables", async () => {
    const cwd = await createProject({
      verificationCommands: [{ command: "node", args: ["verify-result.mjs"] }],
      deliverablePaths: ["src/result.txt"],
      maxCorrections: 1,
    }, "completion-verification");
    const source = join(cwd, "src");
    await mkdir(source, { recursive: true });
    await writeFile(join(source, "result.txt"), "verified payment handler\n");
    await writeFile(join(cwd, "verify-result.mjs"), [
      'import { readFileSync } from "node:fs";',
      'if (!readFileSync("src/result.txt", "utf8").includes("verified")) process.exitCode = 1;',
    ].join("\n"));
    try {
      const session = fakeSession("chat-child-cdef0123456789abcdef0123456789ab", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-def0123456789abcdef0123456789abc",
          rootSessionId: "chat-parent-def0123456789abcdef0123456789abc",
          taskId: "task-verified-output",
        },
      });
      await runBeforeAgentStart(session, "Implement a payment handler.");
      const result = await session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: "Implemented the payment handler." }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, session.context);

      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "completion-verification",
        status: "verified",
        taskId: "task-verified-output",
        commands: [{ command: "node", status: "passed", exitCode: 0 }],
        deliverables: [{ path: "src/result.txt", status: "present" }],
      });
      expect(result?.entries?.[0]?.content).toContain("independent commands");
      expect(await readFile(join(source, "result.txt"), "utf8")).toContain("verified");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("requests repair when an independent command fails", async () => {
    const cwd = await createProject({
      verificationCommands: [{ command: "node", args: ["verify-result.mjs"] }],
      deliverablePaths: ["src/result.txt"],
      maxCorrections: 1,
    }, "completion-verification");
    await mkdir(join(cwd, "src"), { recursive: true });
    await writeFile(join(cwd, "verify-result.mjs"), "process.exitCode = 1;\n");
    try {
      const session = fakeSession("chat-child-ef0123456789abcdef0123456789abcd", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-f0123456789abcdef0123456789abcde",
          rootSessionId: "chat-parent-f0123456789abcdef0123456789abcde",
          taskId: "task-verification-failure",
        },
      });
      await runBeforeAgentStart(session, "Write src/result.txt.");
      const result = await session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: "The result is complete." }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, session.context);

      expect(result?.continue).toBe(true);
      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "completion-verification",
        status: "failed",
        deliverables: [{ path: "src/result.txt", status: "missing" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

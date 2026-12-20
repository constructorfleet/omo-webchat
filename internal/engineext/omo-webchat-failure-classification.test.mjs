import { afterEach, describe, expect, test } from "bun:test";
import { readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

function settle(session, outcome = "completed") {
  return session.hook("agent_before_settle")({
    type: "agent_before_settle",
    outcome,
    continue: false,
    entries: [],
    context: {
      contextEntries: [],
      contextMessages: [{ role: "assistant", content: [{ type: "text", text: "The task ended." }] }],
      llmMessages: [],
      pendingMessages: [],
      canContinue: false,
    },
  }, session.context);
}

function childSession(cwd, taskId, parentSessionId) {
  return fakeSession(`chat-${taskId}`, cwd, {
    spawnedBy: { parentSessionId, rootSessionId: parentSessionId, taskId },
  });
}

describe("omo-webchat subagent failure classification", () => {
  test("classifies provider connection errors as transient from tool-result evidence", async () => {
    const cwd = await createProject({}, "failure-classification");
    try {
      const session = childSession(cwd, "0123456789abcdef0123456789abcdef", "chat-123456789abcdef0123456789abcdef0");
      await runBeforeAgentStart(session, "Call the configured provider.");
      session.hook("tool_result")({
        type: "tool_result",
        toolCallId: "provider-call",
        toolName: "bash",
        input: { command: "provider-client" },
        content: [{ type: "text", text: "ECONNRESET while connecting to provider" }],
        isError: true,
      }, session.context);

      const result = await settle(session, "error");
      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "failure-classification",
        status: "classified",
        category: "transient",
        evidence: [{ source: "tool-result", toolName: "bash" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("classifies a missing executable as an environmental failure", async () => {
    const cwd = await createProject({}, "failure-classification");
    try {
      const session = childSession(cwd, "123456789abcdef0123456789abcdef0", "chat-123456789abcdef0123456789abcdef0");
      await runBeforeAgentStart(session, "Run the configured build command.");
      session.hook("tool_result")({
        type: "tool_result",
        toolCallId: "missing-command",
        toolName: "bash",
        input: { command: "missing-build-tool" },
        content: [{ type: "text", text: "ENOENT: command not found" }],
        isError: true,
      }, session.context);

      const result = await settle(session, "error");
      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "failure-classification",
        category: "environmental",
        evidence: [{ source: "tool-result", toolName: "bash" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("classifies a failed quality command as implementation-related", async () => {
    const cwd = await createProject({
      qualityCommands: [{ command: "node", args: ["quality-check.mjs"] }],
      maxCorrections: 0,
    }, "quality-gate");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      await writeFile(join(cwd, "quality-check.mjs"), "process.exitCode = 1;\n");
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("failure-classification");
      config.webchat.options["failure-classification"] = {};
      await writeFile(configPath, JSON.stringify(config));
      const session = childSession(cwd, "23456789abcdef0123456789abcdef01", "chat-123456789abcdef0123456789abcdef0");
      await runBeforeAgentStart(session, "Update the implementation.");

      const result = await settle(session);
      expect(result?.entries?.map((entry) => entry.details?.hookId)).toEqual(["quality-gate", "failure-classification"]);
      expect(result?.entries?.[1]?.details).toMatchObject({
        hookId: "failure-classification",
        category: "implementation",
        evidence: [{ source: "quality-gate", status: "failed" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("classifies an incomplete task contract as a planning failure", async () => {
    const cwd = await createProject({ maxCorrections: 0 }, "contract-validation");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("failure-classification");
      config.webchat.options["failure-classification"] = {};
      await writeFile(configPath, JSON.stringify(config));
      const session = childSession(cwd, "3456789abcdef0123456789abcdef012", "chat-123456789abcdef0123456789abcdef0");
      await runBeforeAgentStart(session, "Implement the required change.");

      const result = await settle(session);
      expect(result?.entries?.map((entry) => entry.details?.hookId)).toEqual(["contract-validation", "failure-classification"]);
      expect(result?.entries?.[1]?.details).toMatchObject({
        hookId: "failure-classification",
        category: "planning",
        evidence: [{ source: "contract-validation", status: "invalid" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

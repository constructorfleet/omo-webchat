import { afterEach, describe, expect, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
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

describe("omo-webchat subagent retry escalation", () => {
  test("switches to a configured scoped model and requests one continuation for an implementation failure", async () => {
    const cwd = await createProject({
      qualityCommands: [{ command: "node", args: ["quality-check.mjs"] }],
      maxCorrections: 0,
    }, "quality-gate");
    const configPath = join(cwd, ".senpi", "hooks.json");
    let selectedModel;
    try {
      await writeFile(join(cwd, "quality-check.mjs"), "process.exitCode = 1;\n");
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("failure-classification", "retry-escalation");
      config.webchat.options["failure-classification"] = {};
      config.webchat.options["retry-escalation"] = {
        escalationModel: "provider/strong-model",
        maxAttempts: 1,
      };
      await writeFile(configPath, JSON.stringify(config));
      const session = fakeSession("chat-0123456789abcdef0123456789abcdef", cwd, {
        model: { provider: "provider", id: "base-model" },
        scopedModels: [{ model: { provider: "provider", id: "strong-model" } }],
        setSessionModel: async (model) => {
          selectedModel = model;
          return true;
        },
        spawnedBy: {
          parentSessionId: "chat-123456789abcdef0123456789abcdef0",
          rootSessionId: "chat-123456789abcdef0123456789abcdef0",
          taskId: "task-escalate",
        },
      });
      await runBeforeAgentStart(session, "Fix the payment validation.");

      const result = await session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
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

      expect(selectedModel).toEqual({ provider: "provider", id: "strong-model" });
      expect(result?.continue).toBe(true);
      expect(result?.entries?.map((entry) => entry.details?.hookId)).toEqual([
        "quality-gate",
        "failure-classification",
        "retry-escalation",
      ]);
      expect(result?.entries?.[2]?.details).toMatchObject({
        hookId: "retry-escalation",
        status: "requested",
        action: "model-escalation",
        category: "implementation",
        from: "provider/base-model",
        to: "provider/strong-model",
        attempts: 1,
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("returns a parent reassignment request when no escalation model is configured", async () => {
    const cwd = await createProject({
      qualityCommands: [{ command: "node", args: ["quality-check.mjs"] }],
      maxCorrections: 0,
    }, "quality-gate");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      await writeFile(join(cwd, "quality-check.mjs"), "process.exitCode = 1;\n");
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("failure-classification", "retry-escalation");
      config.webchat.options["failure-classification"] = {};
      config.webchat.options["retry-escalation"] = {};
      await writeFile(configPath, JSON.stringify(config));
      const session = fakeSession("chat-fedcba9876543210fedcba9876543210", cwd, {
        spawnedBy: {
          parentSessionId: "chat-edcba9876543210fedcba9876543210f",
          rootSessionId: "chat-edcba9876543210fedcba9876543210f",
          taskId: "task-reassign",
        },
      });
      await runBeforeAgentStart(session, "Fix the payment validation.");

      const result = await session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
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

      expect(result?.continue).not.toBe(true);
      expect(result?.entries?.[2]?.details).toMatchObject({
        hookId: "retry-escalation",
        status: "requested",
        action: "reassign",
        category: "implementation",
        targetCategory: "deep",
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("retries a transient provider failure once, then requests reassignment when it persists", async () => {
    const cwd = await createProject({}, "failure-classification");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("retry-escalation");
      config.webchat.options["retry-escalation"] = { maxAttempts: 1 };
      await writeFile(configPath, JSON.stringify(config));
      const session = fakeSession("chat-abcdef0123456789abcdef0123456789", cwd, {
        spawnedBy: {
          parentSessionId: "chat-fedcba9876543210fedcba9876543210",
          rootSessionId: "chat-fedcba9876543210fedcba9876543210",
          taskId: "task-transient-retry",
        },
      });
      await runBeforeAgentStart(session, "Retry the provider-backed operation.");
      session.hook("tool_result")({
        type: "tool_result",
        toolCallId: "transient-provider-call",
        toolName: "bash",
        input: { command: "provider-client" },
        content: [{ type: "text", text: "ECONNRESET while connecting to provider" }],
        isError: true,
      }, session.context);

      const first = await settle(session, "error");
      expect(first?.continue).toBe(true);
      expect(first?.entries?.[1]?.details).toMatchObject({
        hookId: "retry-escalation",
        action: "retry",
        category: "transient",
        attempts: 1,
      });

      const second = await settle(session, "error");
      expect(second?.continue).not.toBe(true);
      expect(second?.entries?.[1]?.details).toMatchObject({
        hookId: "retry-escalation",
        action: "reassign",
        category: "transient",
        attempts: 1,
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

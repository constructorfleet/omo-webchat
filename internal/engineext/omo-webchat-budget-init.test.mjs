import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

const exhaustedBudgets = [
  {
    name: "token usage",
    limits: { tokenLimit: 10, costLimitUsd: 10, timeLimitMs: 60_000, toolCallLimit: 5 },
    usage: { totalTokens: 11, cost: { total: 0.01 } },
  },
  {
    name: "cost usage",
    limits: { tokenLimit: 100, costLimitUsd: 0.1, timeLimitMs: 60_000, toolCallLimit: 5 },
    usage: { totalTokens: 10, cost: { total: 0.2 } },
  },
  {
    name: "elapsed time",
    limits: { tokenLimit: 100, costLimitUsd: 10, timeLimitMs: 500, toolCallLimit: 5 },
    startedAt: 1000,
    nowAfterStart: 2000,
  },
];

describe("omo-webchat budget initialization", () => {
  test("provides configured token, cost, time, and tool-call limits", async () => {
    const limits = { tokenLimit: 80, costLimitUsd: 0.75, timeLimitMs: 90_000, toolCallLimit: 12 };
    const cwd = await createProject({ limits }, "budget-init");
    try {
      const result = await runBeforeAgentStart(fakeSession("chat-budget-init", cwd));

      expect(result?.message?.details).toMatchObject({
        hookId: "budget-init",
        status: "active",
        limits,
        usage: { tokens: 0, costUsd: 0, toolCalls: 0 },
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  for (const scenario of exhaustedBudgets) {
    test(`blocks the next tool call when ${scenario.name} exceeds its limit`, async () => {
      const cwd = await createProject({ limits: scenario.limits }, "budget-init");
      const originalNow = Date.now;
      try {
        if (scenario.startedAt !== undefined) Date.now = () => scenario.startedAt;
        const session = fakeSession(`chat-budget-${scenario.name.replaceAll(" ", "-")}`, cwd);
        await runBeforeAgentStart(session);
        if (scenario.usage !== undefined) {
          const messageEnd = session.hook("message_end");
          if (messageEnd === undefined) throw new Error("Missing OmO message_end handler");
          await messageEnd({ type: "message_end", message: { role: "assistant", usage: scenario.usage } }, session.context);
        }
        if (scenario.nowAfterStart !== undefined) Date.now = () => scenario.nowAfterStart;

        const blocked = await session.hook("tool_call")({
          toolName: "bash",
          toolCallId: `budget-${scenario.name}`,
          input: { command: "git status --short" },
        });

        expect(blocked).toMatchObject({ block: true });
      } finally {
        Date.now = originalNow;
        await rm(cwd, { recursive: true, force: true });
      }
    });
  }

  test("blocks tool calls after the configured invocation count", async () => {
    const cwd = await createProject({
      limits: { tokenLimit: 100, costLimitUsd: 10, timeLimitMs: 60_000, toolCallLimit: 1 },
    }, "budget-init");
    try {
      const session = fakeSession("chat-budget-tool-calls", cwd);
      await runBeforeAgentStart(session);
      const first = await session.hook("tool_call")({
        toolName: "bash",
        toolCallId: "budget-first-call",
        input: { command: "git status --short" },
      });
      const second = await session.hook("tool_call")({
        toolName: "bash",
        toolCallId: "budget-second-call",
        input: { command: "git status --short" },
      });

      expect(first).toBeUndefined();
      expect(second).toMatchObject({ block: true });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

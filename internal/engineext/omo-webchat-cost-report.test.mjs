import { afterEach, describe, expect, test } from "bun:test";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat session cost report", () => {
  test("aggregates root and child token, model, cost, and execution-time usage", async () => {
    const rootSessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "cost-report");
    try {
      const root = fakeSession(rootSessionId, cwd, {
        model: { provider: "provider", id: "root-model" },
      });
      await runBeforeAgentStart(root, "Implement the project feature.");
      const child = fakeSession("chat-123456789abcdef0123456789abcdef0", cwd, {
        model: { provider: "provider", id: "child-model" },
        spawnedBy: {
          parentSessionId: rootSessionId,
          rootSessionId,
          taskId: "task-costed",
        },
      });
      await runBeforeAgentStart(child, "Implement the parser.");
      child.hook("message_end")({
        type: "message_end",
        message: {
          role: "assistant",
          usage: {
            input: 12,
            output: 8,
            cacheRead: 2,
            cacheWrite: 1,
            totalTokens: 23,
            cost: { input: 0.02, output: 0.02, cacheRead: 0.001, cacheWrite: 0, total: 0.041 },
          },
        },
      }, child.context);
      await child.hook("session_shutdown")();
      const childRecord = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "costs", "chat-123456789abcdef0123456789abcdef0.json"),
        "utf8",
      ));
      expect(childRecord.rootSessionId).toBe(rootSessionId);

      root.hook("message_end")({
        type: "message_end",
        message: {
          role: "assistant",
          usage: {
            input: 6,
            output: 4,
            totalTokens: 10,
            cost: { input: 0.01, output: 0.01, cacheRead: 0, cacheWrite: 0, total: 0.02 },
          },
        },
      }, root.context);
      await root.hook("session_shutdown")();

      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "costs", `${rootSessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        sessionId: rootSessionId,
        usage: {
          totalTokens: 33,
          inputTokens: 18,
          outputTokens: 12,
          reportedCostUsd: 0.061,
        },
        models: [
          { model: "provider/child-model", totalTokens: 23, reportedCostUsd: 0.041 },
          { model: "provider/root-model", totalTokens: 10, reportedCostUsd: 0.02 },
        ],
        childSessions: [{ taskId: "task-costed", sessionId: "chat-123456789abcdef0123456789abcdef0" }],
      });
      expect(report.sessionElapsedMs).toBeGreaterThanOrEqual(0);
      expect(report.aggregateExecutionMs).toBeGreaterThanOrEqual(report.sessionElapsedMs);
      expect(report.childExecutionMs).toBeGreaterThanOrEqual(0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

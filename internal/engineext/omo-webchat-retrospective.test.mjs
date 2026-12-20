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

describe("omo-webchat session retrospective", () => {
  test("reports repeated observed failures, rework signals, and targeted harness improvements", async () => {
    const rootSessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "retrospective");
    try {
      const handoffs = join(cwd, ".omo", "webchat", "handoffs");
      const retrospectives = join(cwd, ".omo", "webchat", "retrospectives");
      await Promise.all([
        mkdir(handoffs, { recursive: true }),
        mkdir(retrospectives, { recursive: true }),
      ]);
      await writeFile(join(retrospectives, "previous-session.json"), JSON.stringify({
        sessionId: "chat-1123456789abcdef0123456789abcdef",
        failures: [{
          category: "environmental",
          reason: "dependency_bootstrap_unavailable",
          count: 1,
        }],
        wastedEffort: { retryRequests: 0, unresolvedTasks: 0, failedChecks: 0 },
      }));
      const failure = {
        category: "environmental",
        reason: "dependency_bootstrap_unavailable",
        evidence: [{ source: "dependency-bootstrap", status: "unavailable" }],
      };
      await writeFile(join(handoffs, "task-one.json"), JSON.stringify({
        rootSessionId,
        taskId: "task-one",
        outcome: "partial",
        failure,
        retryRequest: { reason: "environmental_failure", action: "reassign" },
        checks: [{ hookId: "quality-gate", status: "failed" }],
        unresolved: ["Install the missing package."],
      }));
      await writeFile(join(handoffs, "task-two.json"), JSON.stringify({
        rootSessionId,
        taskId: "task-two",
        outcome: "complete",
        failure,
        checks: [{ hookId: "quality-gate", status: "passed" }],
        unresolved: [],
      }));
      const session = fakeSession(rootSessionId, cwd);
      await runBeforeAgentStart(session, "Implement the feature.");

      await session.hook("session_shutdown")();

      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "retrospectives", `${rootSessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "recorded",
        failures: [{
          category: "environmental",
          reason: "dependency_bootstrap_unavailable",
          count: 2,
        }],
        recurringFailures: [{
          category: "environmental",
          reason: "dependency_bootstrap_unavailable",
          sessions: 2,
        }],
        wastedEffort: {
          retryRequests: 1,
          unresolvedTasks: 1,
          failedChecks: 1,
        },
        recommendations: [{
          code: "improve_environment_preflight",
          evidence: "dependency_bootstrap_unavailable",
        }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

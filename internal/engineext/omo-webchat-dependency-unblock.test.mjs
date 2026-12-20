import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat dependency unblock", () => {
  test("marks native OmO DAG nodes eligible when all declared dependencies completed", async () => {
    const cwd = await createProject({}, "dependency-unblock");
    try {
      const session = fakeSession("chat-0123456789abcdef0123456789abcdef", cwd);
      await runBeforeAgentStart(session, "Inspect the workflow.");
      const result = await session.hook("tool_result")({
        type: "tool_result",
        toolCallId: "workflow-snapshot",
        toolName: "workflow",
        input: { action: "snapshot", run_id: "dag-project-123" },
        content: [{ type: "text", text: "Dag run is running." }],
        details: {
          kind: "snapshot",
          run_id: "dag-project-123",
          snapshot: {
            runId: "dag-project-123",
            nodes: [
              { id: "foundation", state: "completed", dependsOn: [] },
              { id: "backend", state: "scheduled", dependsOn: ["foundation"] },
              { id: "docs", state: "pending", dependsOn: ["backend"] },
              { id: "independent", state: "scheduled", dependsOn: [] },
            ],
          },
        },
        structuredContent: { preserved: true },
      }, session.context);

      expect(result?.details?.dependencyUnblock).toMatchObject({
        status: "marked",
        runId: "dag-project-123",
        eligibleNodeIds: ["backend"],
        completedDependencyIds: ["foundation"],
      });
      expect(result?.content?.at(-1)?.text).toContain("backend");
      expect(result?.content?.[0]?.text).toBe("Dag run is running.");
      expect(result?.structuredContent).toEqual({ preserved: true });
      expect(result?.details?.dependencyUnblock?.scheduler).toBe("omo-workflow");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not mark dependencies from a failed native workflow action", async () => {
    const cwd = await createProject({}, "dependency-unblock");
    try {
      const session = fakeSession("chat-failed-workflow-0123456789abcdef0123456789abcdef", cwd);
      await runBeforeAgentStart(session, "Inspect the failed workflow.");
      const result = await session.hook("tool_result")({
        type: "tool_result",
        toolCallId: "workflow-failed-snapshot",
        toolName: "workflow",
        isError: true,
        input: { action: "snapshot", run_id: "dag-failed-123" },
        content: [{ type: "text", text: "Workflow snapshot failed." }],
        details: {
          kind: "snapshot",
          run_id: "dag-failed-123",
          snapshot: {
            runId: "dag-failed-123",
            nodes: [
              { id: "foundation", state: "completed", dependsOn: [] },
              { id: "backend", state: "scheduled", dependsOn: ["foundation"] },
            ],
          },
        },
      }, session.context);

      expect(result).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

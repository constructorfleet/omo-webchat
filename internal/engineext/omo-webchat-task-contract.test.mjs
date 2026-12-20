import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent task contract", () => {
  test("injects the assignment, configured contract, and task identity once", async () => {
    const cwd = await createProject({
      objectives: ["Identify why migration retries stall."],
      acceptanceCriteria: ["Reproduce the lock wait with a focused test."],
      constraints: ["Do not change database schema."],
      deliverables: ["Return the diagnosis and test evidence."],
    }, "task-contract");
    try {
      const session = fakeSession("chat-child-234567890abcdef0123456789abcdef0", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-0123456789abcdef0123456789abcdef",
          rootSessionId: "chat-parent-0123456789abcdef0123456789abcdef",
          taskId: "task-migration-lock",
        },
      });
      const assignment = "Investigate the database migration advisory lock.";
      const result = await runBeforeAgentStart(session, assignment);

      expect(result?.message?.details).toMatchObject({
        hookId: "task-contract",
        status: "contracted",
        taskId: "task-migration-lock",
        parentSessionId: "chat-parent-0123456789abcdef0123456789abcdef",
      });
      expect(result?.message?.content).toContain(assignment);
      expect(result?.message?.content).toContain("Identify why migration retries stall.");
      expect(result?.message?.content).toContain("Reproduce the lock wait with a focused test.");
      expect(result?.message?.content).toContain("Do not change database schema.");
      expect(result?.message?.content).toContain("Return the diagnosis and test evidence.");
      expect(await runBeforeAgentStart(session, assignment)).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not apply a subagent contract to the root session", async () => {
    const cwd = await createProject({}, "task-contract");
    try {
      const session = fakeSession("chat-root-34567890abcdef0123456789abcdef01", cwd);
      expect(await runBeforeAgentStart(session, "Implement a root-session change.")).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

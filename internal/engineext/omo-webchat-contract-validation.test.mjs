import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

function beforeSettle(session, text) {
  return session.hook("agent_before_settle")?.({
    type: "agent_before_settle",
    outcome: "completed",
    continue: false,
    entries: [],
    context: {
      contextEntries: [],
      contextMessages: [{ role: "assistant", content: [{ type: "text", text }] }],
      llmMessages: [],
      pendingMessages: [],
      canContinue: false,
    },
  }, session.context);
}

describe("omo-webchat subagent contract validation", () => {
  test("asks the child to complete missing evidence before settling", async () => {
    const cwd = await createProject({ maxCorrections: 1 }, "contract-validation");
    try {
      const session = fakeSession("chat-child-0123456789abcdef0123456789abcdef", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-123456789abcdef0123456789abcdef0",
          rootSessionId: "chat-parent-123456789abcdef0123456789abcdef0",
          taskId: "task-contract-check",
        },
      });
      const start = await runBeforeAgentStart(session, "Investigate why migration retries stall.");

      expect(start?.message?.content ?? "").toContain("Acceptance criteria");
      const invalid = await beforeSettle(session, "Implemented the change. Tests passed.");
      expect(invalid?.continue).toBe(true);
      expect(invalid?.entries?.[0]?.content).toContain("AC-1");
      expect(invalid?.entries?.[0]?.content).toContain("evidence");

      const valid = await beforeSettle(session, [
        "Contract status: complete",
        "Acceptance criteria:",
        "AC-1: PASS - reproduced the lock wait with a focused test",
        "AC-2: PASS - verified the schema version remains unchanged",
        "Evidence:",
        "- focused migration lock test passed",
        "Expected deliverables:",
        "D-1: diagnosis and test evidence",
        "D-2: unresolved items reported",
        "Unresolved:",
        "- none",
      ].join("\n"));
      expect(valid?.continue).not.toBe(true);
      expect(valid?.entries?.[0]?.details).toMatchObject({
        hookId: "contract-validation",
        status: "valid",
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not validate a root session as a subagent", async () => {
    const cwd = await createProject({}, "contract-validation");
    try {
      const session = fakeSession("chat-root-23456789abcdef0123456789abcdef01", cwd);
      await runBeforeAgentStart(session, "Run root work.");
      expect(await beforeSettle(session, "Complete.")).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent context distillation", () => {
  test("requests a compact structured handoff and persists the corrected result for its parent", async () => {
    const cwd = await createProject({ maxCorrections: 1 }, "context-distillation");
    try {
      const session = fakeSession("chat-0123456789abcdef0123456789abcdef", cwd, {
        spawnedBy: {
          parentSessionId: "chat-123456789abcdef0123456789abcdef0",
          rootSessionId: "chat-123456789abcdef0123456789abcdef0",
          taskId: "task-handoff",
        },
      });
      await runBeforeAgentStart(session, "Implement the payment parser and verify malformed input.");
      const settle = (response) => session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: response }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, session.context);

      const correction = await settle("Done; all files updated.");
      expect(correction?.continue).toBe(true);
      expect(correction?.entries?.[0]?.details).toMatchObject({
        hookId: "context-distillation",
        status: "needs-correction",
        issues: ["outcome_missing", "evidence_missing", "unresolved_missing"],
      });

      const result = await settle([
        "Outcome: COMPLETE",
        "Summary: Added the payment parser and covered malformed input.",
        "Changes:",
        "- src/payment/parser.ts",
        "Evidence:",
        "- node verify-parser.mjs: passed",
        "Unresolved: none",
      ].join("\n"));
      expect(result?.continue).not.toBe(true);
      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "context-distillation",
        status: "distilled",
        taskId: "task-handoff",
        objective: "Implement the payment parser and verify malformed input.",
        outcome: "complete",
        summary: "Added the payment parser and covered malformed input.",
        changes: ["src/payment/parser.ts"],
        evidence: ["node verify-parser.mjs: passed"],
        unresolved: [],
        handoffPath: ".omo/webchat/handoffs/task-handoff.json",
      });
      const handoffPath = join(cwd, ".omo", "webchat", "handoffs", "task-handoff.json");
      const handoff = JSON.parse(await readFile(handoffPath, "utf8"));
      expect(handoff.sessionId).toBe("chat-0123456789abcdef0123456789abcdef");
      expect(handoff.parentSessionId).toBe("chat-123456789abcdef0123456789abcdef0");
      expect(handoff.objective).toBe("Implement the payment parser and verify malformed input.");
      expect(handoff.evidence).toEqual(["node verify-parser.mjs: passed"]);
      expect((await stat(handoffPath)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

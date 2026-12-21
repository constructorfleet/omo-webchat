import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent decision extraction", () => {
  test("records architectural decisions with rationale and verified source files", async () => {
    const cwd = await createProject({ maxCorrections: 1 }, "decision-extraction");
    try {
      await mkdir(join(cwd, "internal"), { recursive: true });
      const session = fakeSession("chat-0123456789abcdef0123456789abcdef", cwd, {
        spawnedBy: {
          parentSessionId: "chat-123456789abcdef0123456789abcdef0",
          rootSessionId: "chat-123456789abcdef0123456789abcdef0",
          taskId: "task-decisions",
        },
      });
      await runBeforeAgentStart(session, "Implement project hooks.");
      const settle = () => session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: [
            "Outcome: COMPLETE",
            "Summary: Implemented the project hook event adapter.",
            "Decisions:",
            "- Decision: Use native OmO extension events for child finalization.",
            "  Rationale: This preserves OmO task lifecycle semantics.",
            "  Sources:",
            "  - internal/hooks.js",
            "Evidence:",
            "- node verify-hooks.mjs: passed",
            "Unresolved: none",
          ].join("\n") }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, session.context);

      const correction = await settle();
      expect(correction?.continue).toBe(true);
      expect(correction?.entries?.[0]?.details).toMatchObject({
        hookId: "decision-extraction",
        status: "needs-correction",
        issues: [{ code: "decision_source_missing", path: "internal/hooks.js" }],
      });

      await writeFile(join(cwd, "internal", "hooks.js"), "export function register() {}\n");
      const result = await settle();
      expect(result?.continue).not.toBe(true);
      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "decision-extraction",
        status: "validated",
        taskId: "task-decisions",
        decisions: [{
          decision: "Use native OmO extension events for child finalization.",
          rationale: "This preserves OmO task lifecycle semantics.",
          sources: [{ path: "internal/hooks.js", status: "verified" }],
        }],
        decisionPath: ".omo/webchat/decisions/task-decisions.json",
      });
      const recordPath = join(cwd, ".omo", "webchat", "decisions", "task-decisions.json");
      const record = JSON.parse(await readFile(recordPath, "utf8"));
      expect(record.decisions[0].rationale).toBe("This preserves OmO task lifecycle semantics.");
      expect((await stat(recordPath)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

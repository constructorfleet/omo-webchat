import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent diff scope validation", () => {
  test("compares child changes with its starting baseline and blocks paths outside the allowlist", async () => {
    const cwd = await createProject({
      allowedPaths: ["src/payments"],
      maxCorrections: 1,
    }, "diff-scope-validation");
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd });
      await writeFile(join(cwd, ".gitignore"), ".senpi/\n.omo/\n");
      await writeFile(join(cwd, "README.md"), "committed baseline\n");
      execFileSync("git", ["add", ".gitignore", "README.md"], { cwd });
      execFileSync("git", [
        "-c", "user.name=Row37",
        "-c", "user.email=row37@example.test",
        "commit", "-m", "initial project",
      ], { cwd });
      await writeFile(join(cwd, "README.md"), "pre-existing local change\n");

      const session = fakeSession("chat-child-0123456789abcdef0123456789abcdef", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-123456789abcdef0123456789abcdef0",
          rootSessionId: "chat-parent-123456789abcdef0123456789abcdef0",
          taskId: "task-scope-check",
        },
      });
      await runBeforeAgentStart(session, "Implement the payment handler.");
      await mkdir(join(cwd, "src", "payments"), { recursive: true });
      await writeFile(join(cwd, "src", "payments", "handler.go"), "package payments\n");
      await writeFile(join(cwd, "notes.md"), "unrelated notes\n");

      const settle = () => session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: "Implemented the payment handler." }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, session.context);

      const outOfScope = await settle();
      expect(outOfScope?.continue).toBe(true);
      expect(outOfScope?.entries?.[0]?.details).toMatchObject({
        hookId: "diff-scope-validation",
        status: "failed",
        taskId: "task-scope-check",
        attempts: 1,
        outOfScope: [{ path: "notes.md", change: "added", status: "out-of-scope" }],
        changedPaths: [
          { path: "notes.md", change: "added", status: "out-of-scope" },
          { path: "src/payments/handler.go", change: "added", status: "allowed" },
        ],
      });

      await rm(join(cwd, "notes.md"));
      const inScope = await settle();
      expect(inScope?.continue).not.toBe(true);
      expect(inScope?.entries?.[0]?.details).toMatchObject({
        hookId: "diff-scope-validation",
        status: "passed",
        taskId: "task-scope-check",
        attempts: 1,
        outOfScope: [],
        changedPaths: [{ path: "src/payments/handler.go", change: "added", status: "allowed" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

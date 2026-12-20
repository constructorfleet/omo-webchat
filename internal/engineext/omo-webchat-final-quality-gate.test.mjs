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

describe("omo-webchat final quality gate", () => {
  test("validates configured commands and aggregates completed child handoffs at SessionEnd", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({
      qualityCommands: [{ command: "node", args: ["final-check.mjs"] }],
    }, "final-quality-gate");
    try {
      await writeFile(join(cwd, "final-check.mjs"), 'process.stdout.write("final checks passed\\n");\n');
      const handoffDirectory = join(cwd, ".omo", "webchat", "handoffs");
      await mkdir(handoffDirectory, { recursive: true });
      await writeFile(join(handoffDirectory, "task-api.json"), JSON.stringify({
        version: 1,
        taskId: "task-api",
        rootSessionId: sessionId,
        outcome: "complete",
        summary: "Added API ownership coverage.",
        checks: [{ hookId: "completion-verification", status: "verified" }],
        unresolved: [],
      }));
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Complete the project API work.");

      await session.hook("session_shutdown")();

      const reportPath = join(cwd, ".omo", "webchat", "final-quality", `${sessionId}.json`);
      const report = JSON.parse(await readFile(reportPath, "utf8"));
      expect(report).toMatchObject({
        version: 1,
        sessionId,
        status: "passed",
        commands: [{ command: "node", status: "passed", exitCode: 0 }],
        childTasks: [{
          taskId: "task-api",
          outcome: "complete",
          summary: "Added API ownership coverage.",
        }],
      });
      expect((await stat(reportPath)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("records a failed integrated command without preventing session cleanup", async () => {
    const sessionId = "chat-fedcba9876543210fedcba9876543210";
    const cwd = await createProject({
      qualityCommands: [{ command: "node", args: ["final-check.mjs"] }],
    }, "final-quality-gate");
    try {
      await writeFile(join(cwd, "final-check.mjs"), "process.exitCode = 1;\n");
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Finalize the project work.");

      await session.hook("session_shutdown")();

      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "final-quality", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "failed",
        commands: [{ command: "node", status: "failed", exitCode: 1 }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("cancels a running quality command at the OmO shutdown deadline and skips later hooks", async () => {
    const sessionId = "chat-2123456789abcdef0123456789abcdef";
    const cwd = await createProject({
      qualityCommands: [{
        command: "node",
        args: ["-e", "setInterval(() => {}, 1000)"],
        timeoutMs: 5000,
      }],
    }, "final-quality-gate");
    try {
      const configPath = join(cwd, ".senpi", "hooks.json");
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("git-finalize", "session-digest");
      config.webchat.options["git-finalize"] = { gitPolicy: { commit: false } };
      config.webchat.options["session-digest"] = {};
      await writeFile(configPath, JSON.stringify(config));

      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Finish the session checks.");
      const controller = new AbortController();
      const shutdown = session.hook("session_shutdown")({
        type: "session_shutdown",
        reason: "quit",
        signal: controller.signal,
      }, session.context);
      controller.abort();
      await shutdown;

      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "final-quality", `${sessionId}.json`),
        "utf8",
      ));
      expect(report.commands[0].status).toBe("cancelled");
      const digest = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "digests", `${sessionId}.json`),
        "utf8",
      ));
      expect(digest.hookRunAudit.map(({ event, hookId, status }) => [event, hookId, status])).toEqual([
        ["SessionEnd", "final-quality-gate", "cancelled"],
        ["SessionEnd", "git-finalize", "cancelled"],
        ["SessionEnd", "session-digest", "cancelled"],
      ]);
      await expect(readFile(
        join(cwd, ".omo", "webchat", "git-finalize", `${sessionId}.json`),
        "utf8",
      )).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

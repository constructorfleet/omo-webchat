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

describe("omo-webchat session digest", () => {
  test("summarizes the root objective, outcome, child decisions, and unresolved work at shutdown", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "session-digest");
    try {
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Update the workspace session handling.");
      await session.hook("message_end")({
        type: "message_end",
        message: {
          role: "assistant",
          content: [{ type: "text", text: [
            "Outcome: PARTIAL",
            "Summary: Session handling is updated and the API checks pass.",
            "Unresolved:",
            "- Capture the mobile workflow screenshot.",
          ].join("\n") }],
        },
      }, session.context);

      await mkdir(join(cwd, ".omo", "webchat", "handoffs"), { recursive: true });
      await mkdir(join(cwd, ".omo", "webchat", "decisions"), { recursive: true });
      await writeFile(join(cwd, ".omo", "webchat", "handoffs", "task-api.json"), JSON.stringify({
        version: 1,
        taskId: "task-api",
        rootSessionId: sessionId,
        outcome: "complete",
        summary: "Added session ownership coverage.",
        unresolved: [],
        decisions: [],
      }));
      await writeFile(join(cwd, ".omo", "webchat", "decisions", "task-api.json"), JSON.stringify({
        version: 1,
        taskId: "task-api",
        rootSessionId: sessionId,
        status: "validated",
        decisions: [{
          decision: "Keep project ownership at the API boundary.",
          rationale: "Routes already resolve project roles.",
          sources: [{ path: "internal/api/authz.go", status: "verified" }],
        }],
      }));

      await session.hook("session_shutdown")();

      const digestPath = join(cwd, ".omo", "webchat", "digests", `${sessionId}.json`);
      const digest = JSON.parse(await readFile(digestPath, "utf8"));
      expect(digest).toMatchObject({
        sessionId,
        objective: "Update the workspace session handling.",
        outcome: "partial",
        summary: "Session handling is updated and the API checks pass.",
        unresolved: ["Capture the mobile workflow screenshot."],
        childTasks: [{
          taskId: "task-api",
          status: "complete",
          summary: "Added session ownership coverage.",
        }],
        decisions: [{
          decision: "Keep project ownership at the API boundary.",
          rationale: "Routes already resolve project roles.",
        }],
      });
      expect((await stat(digestPath)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("records preceding Enterprise finalizer outcomes in the final session digest", async () => {
    const sessionId = "chat-1123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "session-digest");
    try {
      const configPath = join(cwd, ".senpi", "hooks.json");
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks = ["approval-gate", "git-finalize", "issue-sync", "session-digest"];
      config.webchat.options["approval-gate"] = {};
      config.webchat.options["git-finalize"] = { gitPolicy: { commit: true } };
      config.webchat.options["issue-sync"] = {
        issueProvider: "github",
        issueId: "42",
        repository: "owner/repo",
      };
      await writeFile(configPath, JSON.stringify(config));

      const session = fakeSession(sessionId, cwd, {
        ui: {
          async confirm() {
            return false;
          },
        },
      });
      await runBeforeAgentStart(session, "Finish the Enterprise workflow.");
      await session.hook("session_shutdown")({
        type: "session_shutdown",
        reason: "quit",
      }, session.context);

      const digest = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "digests", `${sessionId}.json`),
        "utf8",
      ));
      expect(digest).toMatchObject({
        approvalGate: { status: "denied", approved: false },
        gitFinalize: { status: "approval-denied" },
        issueSync: { status: "approval-denied" },
      });
      expect(digest.hookRunAudit.map(({ event, hookId, status }) => [event, hookId, status])).toEqual([
        ["SessionStart", "workspace-snapshot", "completed"],
        ["SessionEnd", "approval-gate", "completed"],
        ["SessionEnd", "git-finalize", "completed"],
        ["SessionEnd", "issue-sync", "completed"],
      ]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

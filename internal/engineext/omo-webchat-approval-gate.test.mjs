import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat enterprise approval gate", () => {
  test("asks before configured Git finalization and blocks it when declined", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "approval-gate");
    const prompts = [];
    try {
      await mkdir(join(cwd, ".senpi"), { recursive: true });
      await writeFile(join(cwd, ".senpi", "hooks.json"), JSON.stringify({
        hooks: {},
        webchat: {
          version: 1,
          enabledHooks: ["approval-gate", "git-finalize", "issue-sync"],
          options: {
            "approval-gate": {},
            "git-finalize": { gitPolicy: { commit: true } },
            "issue-sync": {
              issueProvider: "github",
              issueId: "42",
              repository: "owner/repo",
            },
          },
        },
      }));
      const session = fakeSession(sessionId, cwd, {
        ui: {
          async confirm(title, message, options) {
            prompts.push({ title, message, options });
            return false;
          },
        },
      });
      await runBeforeAgentStart(session, "Change a source file.");

      await session.hook("session_shutdown")({
        type: "session_shutdown",
        reason: "quit",
      }, session.context);

      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toMatchObject({
        title: "Approve configured enterprise actions",
        options: { timeout: 8000, audience: "session" },
      });
      expect(prompts[0].message).toContain("git-finalize");
      expect(prompts[0].message).toContain("issue-sync");
      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "git-finalize", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "approval-denied",
        issues: [{ code: "enterprise_approval_denied" }],
      });
      const issueReport = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "issue-sync", `${sessionId}.json`),
        "utf8",
      ));
      expect(issueReport).toMatchObject({
        status: "approval-denied",
        issues: [{ code: "enterprise_approval_denied" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("fails closed when the session has no approval UI", async () => {
    const sessionId = "chat-3123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "approval-gate");
    try {
      await mkdir(join(cwd, ".senpi"), { recursive: true });
      await writeFile(join(cwd, ".senpi", "hooks.json"), JSON.stringify({
        hooks: {},
        webchat: {
          version: 1,
          enabledHooks: ["approval-gate", "git-finalize"],
          options: {
            "approval-gate": {},
            "git-finalize": { gitPolicy: { commit: true } },
          },
        },
      }));
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Finish the source change.");

      await session.hook("session_shutdown")({
        type: "session_shutdown",
        reason: "quit",
      }, session.context);

      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "git-finalize", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "approval-denied",
        issues: [{ code: "enterprise_approval_denied" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not prompt when no external action is configured", async () => {
    const sessionId = "chat-4123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "approval-gate");
    const prompts = [];
    try {
      const session = fakeSession(sessionId, cwd, {
        ui: {
          async confirm(...args) {
            prompts.push(args);
            return true;
          },
        },
      });
      await runBeforeAgentStart(session, "Review the repository.");

      await session.hook("session_shutdown")({
        type: "session_shutdown",
        reason: "quit",
      }, session.context);

      expect(prompts).toHaveLength(0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not prompt on runtime reloads", async () => {
    const sessionId = "chat-1123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "approval-gate");
    const prompts = [];
    try {
      await mkdir(join(cwd, ".senpi"), { recursive: true });
      await writeFile(join(cwd, ".senpi", "hooks.json"), JSON.stringify({
        hooks: {},
        webchat: {
          version: 1,
          enabledHooks: ["approval-gate", "git-finalize"],
          options: {
            "approval-gate": {},
            "git-finalize": { gitPolicy: { commit: true } },
          },
        },
      }));
      const session = fakeSession(sessionId, cwd, {
        ui: {
          async confirm(title, message) {
            prompts.push({ title, message });
            return true;
          },
        },
      });
      await runBeforeAgentStart(session, "Continue the source edit.");

      await session.hook("session_shutdown")({
        type: "session_shutdown",
        reason: "reload",
      }, session.context);

      expect(prompts).toHaveLength(0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("allows configured finalization after the user approves", async () => {
    const sessionId = "chat-2123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "approval-gate");
    const prompts = [];
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd });
      await mkdir(join(cwd, ".senpi"), { recursive: true });
      await writeFile(join(cwd, ".senpi", "hooks.json"), JSON.stringify({
        hooks: {},
        webchat: {
          version: 1,
          enabledHooks: ["approval-gate", "git-finalize"],
          options: {
            "approval-gate": {},
            "git-finalize": { gitPolicy: { commit: true } },
          },
        },
      }));
      const session = fakeSession(sessionId, cwd, {
        ui: {
          async confirm(title, message) {
            prompts.push({ title, message });
            return true;
          },
        },
      });
      await runBeforeAgentStart(session, "Finish the code change.");

      await session.hook("session_shutdown")({
        type: "session_shutdown",
        reason: "quit",
      }, session.context);

      expect(prompts).toHaveLength(1);
      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "git-finalize", `${sessionId}.json`),
        "utf8",
      ));
      expect(report.status).toBe("blocked");
      expect(report.issues).toContainEqual({ code: "commit_paths_required" });
      expect(report.issues).not.toContainEqual({ code: "enterprise_approval_denied" });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat issue sync", () => {
  test("updates the configured GitHub issue body, acceptance status, label, and close policy", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({
      issueProvider: "github",
      issueId: 42,
      repository: "owner/project",
      closeOnComplete: true,
      statusLabels: { complete: "done", partial: "in progress", blocked: "blocked" },
      acceptanceCriteria: ["Implement the parser", "Verify malformed input"],
    }, "issue-sync");
    const fakeBin = join(cwd, ".omo", "qa", "bin");
    const logPath = join(cwd, ".omo", "qa", "gh.log");
    const ghPath = join(fakeBin, "gh");
    const originalPath = process.env.PATH;
    try {
      await mkdir(fakeBin, { recursive: true });
      await writeFile(ghPath, [
        "#!/bin/sh",
        'if [ "$2" = "view" ]; then',
        "  printf '%s\\n' '{\"number\":42,\"title\":\"Parser issue\",\"body\":\"# Existing issue details\\n\",\"state\":\"OPEN\",\"url\":\"https://github.com/owner/project/issues/42\",\"labels\":[]}'",
        "else",
        `  printf '%s\\n' "$@" >> '${logPath}'`,
        "  printf '%s\\n' 'updated'",
        "fi",
        "",
      ].join("\n"));
      await chmod(ghPath, 0o755);
      process.env.PATH = `${fakeBin}:${originalPath ?? ""}`;
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Implement the payment parser.");
      await session.hook("message_end")({
        type: "message_end",
        message: {
          role: "assistant",
          content: [{ type: "text", text: [
            "Outcome: COMPLETE",
            "Summary: Implemented the payment parser and verified malformed input.",
            "Acceptance criteria:",
            "AC-1: PASS - Implement the parser.",
            "AC-2: PASS - Verify malformed input.",
            "Unresolved: none",
          ].join("\n") }],
        },
      }, session.context);

      await session.hook("session_shutdown")();

      const log = await readFile(logPath, "utf8");
      expect(log).toContain("issue");
      expect(log).toContain("--add-label");
      expect(log).toContain("done");
      expect(log).toContain("AC-1");
      expect(log).toContain("AC-2");
      expect(log).toContain("Existing issue details");
      expect(log).toContain("close");
      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "issue-sync", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "synced",
        provider: "github",
        issueId: "42",
        outcome: "complete",
        issueUrl: "https://github.com/owner/project/issues/42",
        closed: true,
      });
    } finally {
      process.env.PATH = originalPath;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not close an issue for an incomplete session", async () => {
    const sessionId = "chat-fedcba9876543210fedcba9876543210";
    const cwd = await createProject({
      issueProvider: "github",
      issueId: 42,
      repository: "owner/project",
      closeOnComplete: true,
      statusLabels: { complete: "done", partial: "in progress", blocked: "blocked" },
    }, "issue-sync");
    const fakeBin = join(cwd, ".omo", "qa", "bin");
    const logPath = join(cwd, ".omo", "qa", "gh.log");
    const ghPath = join(fakeBin, "gh");
    const originalPath = process.env.PATH;
    try {
      await mkdir(fakeBin, { recursive: true });
      await writeFile(ghPath, [
        "#!/bin/sh",
        'if [ "$2" = "view" ]; then printf "%s\\n" \'{\"number\":42,\"title\":\"Parser issue\",\"body\":\"\",\"state\":\"OPEN\",\"url\":\"https://github.com/owner/project/issues/42\",\"labels\":[]}\';',
        `else printf '%s\\n' "$@" >> '${logPath}'; printf '%s\\n' 'updated'; fi`,
        "",
      ].join("\n"));
      await chmod(ghPath, 0o755);
      process.env.PATH = `${fakeBin}:${originalPath ?? ""}`;
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Finish the parser.");
      await session.hook("message_end")({
        type: "message_end",
        message: {
          role: "assistant",
          content: [{ type: "text", text: [
            "Outcome: PARTIAL",
            "Summary: Parser works; malformed-input cases remain.",
            "Unresolved:",
            "- Add malformed-input coverage.",
          ].join("\n") }],
        },
      }, session.context);

      await session.hook("session_shutdown")();

      const log = await readFile(logPath, "utf8");
      expect(log).toContain("in progress");
      expect(log).not.toContain("close");
      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "issue-sync", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "synced",
        outcome: "partial",
        closed: false,
      });
    } finally {
      process.env.PATH = originalPath;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("supports the configured GitLab provider without closing incomplete work", async () => {
    const sessionId = "chat-abcdef0123456789abcdef0123456789";
    const cwd = await createProject({
      issueProvider: "gitlab",
      issueId: 9,
      repository: "group/project",
      closeOnComplete: true,
      statusLabels: { complete: "done", partial: "doing", blocked: "blocked" },
    }, "issue-sync");
    const fakeBin = join(cwd, ".omo", "qa", "bin");
    const logPath = join(cwd, ".omo", "qa", "glab.log");
    const glabPath = join(fakeBin, "glab");
    const originalPath = process.env.PATH;
    try {
      await mkdir(fakeBin, { recursive: true });
      await writeFile(glabPath, [
        "#!/bin/sh",
        'if [ "$2" = "view" ]; then printf "%s\\n" \'{\"iid\":9,\"title\":\"Parser issue\",\"description\":\"Existing description\\n\",\"state\":\"opened\",\"web_url\":\"https://gitlab.com/group/project/-/issues/9\",\"labels\":[]}\';',
        `else printf '%s\\n' "$@" >> '${logPath}'; printf '%s\\n' 'updated'; fi`,
        "",
      ].join("\n"));
      await chmod(glabPath, 0o755);
      process.env.PATH = `${fakeBin}:${originalPath ?? ""}`;
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Finish the parser.");
      await session.hook("message_end")({
        type: "message_end",
        message: {
          role: "assistant",
          content: [{ type: "text", text: [
            "Outcome: PARTIAL",
            "Summary: Parser works; malformed-input cases remain.",
            "Unresolved:",
            "- Add malformed-input coverage.",
          ].join("\n") }],
        },
      }, session.context);

      await session.hook("session_shutdown")();

      const log = await readFile(logPath, "utf8");
      expect(log).toContain("--description");
      expect(log).toContain("doing");
      expect(log).not.toContain("close");
      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "issue-sync", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "synced",
        provider: "gitlab",
        issueId: "9",
        issueUrl: "https://gitlab.com/group/project/-/issues/9",
        outcome: "partial",
        closed: false,
      });
    } finally {
      process.env.PATH = originalPath;
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

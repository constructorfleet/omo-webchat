import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat session Git finalization", () => {
  test("commits only configured paths and pushes the policy-selected branch", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({
      gitPolicy: {
        commit: true,
        push: true,
        openPullRequest: false,
        remote: "origin",
        branchName: "webchat/session-finalize",
        commitMessage: "Add the payment parser",
        commitPaths: ["src/parser.mjs"],
      },
    }, "git-finalize");
    const remote = join(cwd, ".omo", "qa", "remote.git");
    try {
      await writeFile(join(cwd, ".gitignore"), ".senpi/\n.omo/\n");
      await writeFile(join(cwd, "README.md"), "initial project\n");
      execFileSync("git", ["init", "-b", "main"], { cwd });
      execFileSync("git", ["config", "user.name", "Row37"], { cwd });
      execFileSync("git", ["config", "user.email", "row37@example.test"], { cwd });
      execFileSync("git", ["add", ".gitignore", "README.md"], { cwd });
      execFileSync("git", ["commit", "-m", "initial project"], { cwd });
      await mkdir(join(cwd, ".omo", "qa"), { recursive: true });
      execFileSync("git", ["init", "--bare", remote]);
      execFileSync("git", ["remote", "add", "origin", remote], { cwd });
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Implement the payment parser.");
      await mkdir(join(cwd, "src"), { recursive: true });
      await writeFile(join(cwd, "src", "parser.mjs"), "export function parse() { return true; }\n");
      await writeFile(join(cwd, "unrelated.txt"), "must not be staged\n");

      await session.hook("session_shutdown")();

      expect(execFileSync("git", ["branch", "--show-current"], { cwd, encoding: "utf8" }).trim())
        .toBe("webchat/session-finalize");
      expect(execFileSync("git", ["log", "-1", "--format=%s"], { cwd, encoding: "utf8" }).trim())
        .toBe("Add the payment parser");
      expect(execFileSync("git", ["show-ref", "--verify", "refs/heads/webchat/session-finalize"], {
        cwd: remote,
        encoding: "utf8",
      }).trim()).toContain("refs/heads/webchat/session-finalize");
      expect(execFileSync("git", ["status", "--short"], { cwd, encoding: "utf8" })).toContain("unrelated.txt");
      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "git-finalize", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "pushed",
        branchName: "webchat/session-finalize",
        commit: {
          status: "committed",
          message: "Add the payment parser",
          paths: ["src/parser.mjs"],
        },
        push: { status: "pushed", remote: "origin" },
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not commit a pre-existing dirty path without an explicit safe path policy", async () => {
    const sessionId = "chat-fedcba9876543210fedcba9876543210";
    const cwd = await createProject({
      gitPolicy: { commit: true },
    }, "git-finalize");
    try {
      await writeFile(join(cwd, ".gitignore"), ".senpi/\n.omo/\n");
      await writeFile(join(cwd, "README.md"), "initial project\n");
      execFileSync("git", ["init", "-b", "main"], { cwd });
      execFileSync("git", ["config", "user.name", "Row37"], { cwd });
      execFileSync("git", ["config", "user.email", "row37@example.test"], { cwd });
      execFileSync("git", ["add", ".gitignore", "README.md"], { cwd });
      execFileSync("git", ["commit", "-m", "initial project"], { cwd });
      await writeFile(join(cwd, "README.md"), "pre-existing local change\n");
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Inspect the existing change.");

      await session.hook("session_shutdown")();

      expect(execFileSync("git", ["log", "-1", "--format=%s"], { cwd, encoding: "utf8" }).trim())
        .toBe("initial project");
      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "git-finalize", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "blocked",
        issues: [{ code: "commit_paths_required" }],
      });
      expect(execFileSync("git", ["status", "--short"], { cwd, encoding: "utf8" })).toContain("README.md");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("opens a pull request only when the policy enables it and push succeeds", async () => {
    const sessionId = "chat-abcdef0123456789abcdef0123456789";
    const cwd = await createProject({
      gitPolicy: {
        commit: true,
        push: true,
        openPullRequest: true,
        remote: "origin",
        branchName: "webchat/session-pr",
        commitMessage: "Add the API response report",
        commitPaths: ["report.md"],
        pullRequestTitle: "Add the API response report",
        pullRequestBody: "This change adds the response report.",
        baseBranch: "main",
      },
    }, "git-finalize");
    const remote = join(cwd, ".omo", "qa", "remote.git");
    const bin = join(cwd, ".omo", "qa", "bin");
    const originalPath = process.env.PATH;
    try {
      await writeFile(join(cwd, ".gitignore"), ".senpi/\n.omo/\n");
      await writeFile(join(cwd, "README.md"), "initial project\n");
      execFileSync("git", ["init", "-b", "main"], { cwd });
      execFileSync("git", ["config", "user.name", "Row37"], { cwd });
      execFileSync("git", ["config", "user.email", "row37@example.test"], { cwd });
      execFileSync("git", ["add", ".gitignore", "README.md"], { cwd });
      execFileSync("git", ["commit", "-m", "initial project"], { cwd });
      await mkdir(join(cwd, ".omo", "qa"), { recursive: true });
      execFileSync("git", ["init", "--bare", remote]);
      execFileSync("git", ["remote", "add", "origin", remote], { cwd });
      await mkdir(bin, { recursive: true });
      const fakeGh = join(bin, "gh");
      await writeFile(fakeGh, '#!/bin/sh\nprintf "https://example.test/pull/7\\n"\nprintf "%s\\n" "$@"\n');
      await chmod(fakeGh, 0o755);
      process.env.PATH = `${bin}:${originalPath ?? ""}`;
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Create an API report.");
      await writeFile(join(cwd, "report.md"), "# API response report\n");

      await session.hook("session_shutdown")();

      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "git-finalize", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "pull-request-created",
        branchName: "webchat/session-pr",
        push: { status: "pushed" },
        pullRequest: {
          status: "created",
          title: "Add the API response report",
          base: "main",
        },
      });
      expect(report.pullRequest.result.output).toContain("https://example.test/pull/7");
    } finally {
      process.env.PATH = originalPath;
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

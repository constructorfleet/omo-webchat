import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent artifact collection", () => {
  test("archives a Git patch and configured reports and screenshots before settlement", async () => {
    const cwd = await createProject({
      artifactPaths: ["report.md", "screenshots/mobile.png"],
    }, "artifact-collection");
    try {
      await writeFile(join(cwd, ".gitignore"), ".senpi/\n.omo/\n");
      await writeFile(join(cwd, "app.txt"), "before\n");
      execFileSync("git", ["init", "-b", "main"], { cwd });
      execFileSync("git", ["add", ".gitignore", "app.txt"], { cwd });
      execFileSync("git", [
        "-c", "user.name=Row37",
        "-c", "user.email=row37@example.test",
        "commit", "-m", "initial artifact fixture",
      ], { cwd });

      const session = fakeSession("chat-0123456789abcdef0123456789abcdef", cwd, {
        spawnedBy: {
          parentSessionId: "chat-123456789abcdef0123456789abcdef0",
          rootSessionId: "chat-123456789abcdef0123456789abcdef0",
          taskId: "task-artifacts",
        },
      });
      await runBeforeAgentStart(session, "Update app.txt and capture evidence.");
      await writeFile(join(cwd, "app.txt"), "after\n");
      const sourceReport = "artifact report\napi_key=artifact-secret\n";
      await writeFile(join(cwd, "report.md"), sourceReport);
      await mkdir(join(cwd, "screenshots"), { recursive: true });
      await writeFile(join(cwd, "screenshots", "mobile.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      const result = await session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: "The implementation is complete." }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, session.context);

      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "artifact-collection",
        status: "collected",
        taskId: "task-artifacts",
        patch: { status: "collected", path: ".omo/webchat/artifacts/task-artifacts/changes.patch" },
        artifacts: [
          { source: "report.md", status: "collected" },
          { source: "screenshots/mobile.png", status: "collected" },
        ],
      });
      const archive = join(cwd, ".omo", "webchat", "artifacts", "task-artifacts");
      expect(await readFile(join(archive, "changes.patch"), "utf8")).toContain("+after");
      const report = await readFile(join(archive, "report.md"), "utf8");
      expect(report).not.toBe(sourceReport);
      expect((await readFile(join(archive, "screenshots", "mobile.png"))).toString("hex")).toBe("89504e47");
      expect((await stat(join(archive, "manifest.json"))).mode & 0o777).toBe(0o600);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("rejects configured artifacts that escape through symlinks", async () => {
    const cwd = await createProject({ artifactPaths: ["report.md"] }, "artifact-collection");
    const outside = join(dirname(cwd), `${basename(cwd)}-external.txt`);
    try {
      await writeFile(join(cwd, ".gitignore"), ".senpi/\n.omo/\n");
      await writeFile(join(cwd, "README.md"), "artifact fixture\n");
      execFileSync("git", ["init", "-b", "main"], { cwd });
      execFileSync("git", ["add", ".gitignore", "README.md"], { cwd });
      execFileSync("git", [
        "-c", "user.name=Row37",
        "-c", "user.email=row37@example.test",
        "commit", "-m", "initial artifact security fixture",
      ], { cwd });
      await writeFile(outside, "private external content\n");
      await symlink(outside, join(cwd, "report.md"));
      const session = fakeSession("chat-fedcba9876543210fedcba9876543210", cwd, {
        spawnedBy: {
          parentSessionId: "chat-edcba9876543210fedcba9876543210f",
          rootSessionId: "chat-edcba9876543210fedcba9876543210f",
          taskId: "task-artifact-symlink",
        },
      });
      await runBeforeAgentStart(session, "Collect the report.");

      const result = await session.hook("agent_before_settle")({
        type: "agent_before_settle",
        outcome: "completed",
        continue: false,
        entries: [],
        context: {
          contextEntries: [],
          contextMessages: [{ role: "assistant", content: [{ type: "text", text: "The report is ready." }] }],
          llmMessages: [],
          pendingMessages: [],
          canContinue: false,
        },
      }, session.context);

      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "artifact-collection",
        status: "partial",
        artifacts: [{ source: "report.md", status: "rejected" }],
        issues: [{ code: "artifact_source_rejected", path: "report.md" }],
      });
      expect(await readFile(outside, "utf8")).toBe("private external content\n");
      await expect(readFile(join(cwd, ".omo", "webchat", "artifacts", "task-artifact-symlink", "report.md")))
        .rejects.toThrow();
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(outside, { force: true });
    }
  });
});

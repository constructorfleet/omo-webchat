import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat baseline validation", () => {
  test("records initial test failures before the agent starts working", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({
      testCommands: [{ command: "bun", args: ["run", "baseline-check.mjs"] }],
    }, "baseline-validation");
    try {
      await writeFile(join(cwd, "baseline-check.mjs"), 'process.stdout.write("baseline-fixture-failure\\n"); process.exitCode = 1;\n');
      const session = fakeSession(sessionId, cwd);
      const result = await runBeforeAgentStart(session);

      expect(result?.message?.details).toMatchObject({
        hookId: "baseline-validation",
        status: "recorded",
        commands: [{ command: "bun", status: "failed", exitCode: 1 }],
        initialFailures: ["bun"],
      });
      const record = JSON.parse(await readFile(join(cwd, ".omo", "webchat", "baselines", `${sessionId}.json`), "utf8"));
      expect(record.commands[0].commandId).toMatch(/^[a-f0-9]{64}$/);
      expect(record.commands[0].output).toContain("baseline-fixture-failure");
      expect(record.initialFailures).toEqual(["bun"]);
      expect(await session.hook("tool_call")({
        toolName: "bash",
        toolCallId: "baseline-failure-does-not-block-work",
        input: { command: "git status --short" },
      })).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not create baseline data through a project state symlink", async () => {
    const sessionId = "chat-fedcba9876543210fedcba9876543210";
    const cwd = await createProject({
      testCommands: [{ command: "bun", args: ["run", "baseline-check.mjs"] }],
    }, "baseline-validation");
    const outside = join(dirname(cwd), `${basename(cwd)}-external`);
    try {
      await writeFile(join(cwd, "baseline-check.mjs"), 'process.stdout.write("baseline-fixture-pass\\n");\n');
      await mkdir(outside, { recursive: true });
      await mkdir(join(cwd, ".omo"), { recursive: true });
      await symlink(outside, join(cwd, ".omo", "webchat"));

      const result = await runBeforeAgentStart(fakeSession(sessionId, cwd));

      expect(result?.message?.details).toMatchObject({
        hookId: "baseline-validation",
        status: "partial",
        issues: [{ code: "baseline_path_rejected" }],
      });
      expect(existsSync(join(outside, "baselines"))).toBe(false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});

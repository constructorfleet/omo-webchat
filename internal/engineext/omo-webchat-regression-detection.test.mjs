import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

async function enableRegressionDetection(cwd) {
  const configPath = join(cwd, ".senpi", "hooks.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  config.webchat.enabledHooks.push("regression-detection");
  config.webchat.options["regression-detection"] = { maxCorrections: 1 };
  await writeFile(configPath, JSON.stringify(config));
}

function settle(session) {
  return session.hook("agent_before_settle")({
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
}

describe("omo-webchat subagent regression detection", () => {
  test("distinguishes new test failures from failures recorded at session start", async () => {
    const rootSessionId = "chat-0123456789abcdef0123456789abcdef";
    const childSessionId = "chat-123456789abcdef0123456789abcdef0";
    const cwd = await createProject({
      testCommands: [
        { command: "node", args: ["regression-check.mjs"] },
        { command: "node", args: ["preexisting-check.mjs"] },
      ],
    }, "baseline-validation");
    try {
      await enableRegressionDetection(cwd);
      const checkPath = join(cwd, "regression-check.mjs");
      await writeFile(checkPath, 'process.stdout.write("baseline-pass\\n");\n');
      await writeFile(join(cwd, "preexisting-check.mjs"), "process.exitCode = 1;\n");
      await runBeforeAgentStart(fakeSession(rootSessionId, cwd));
      const record = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "baselines", `${rootSessionId}.json`),
        "utf8",
      ));
      expect(record.commands[0].status).toBe("passed");
      expect(record.commands[1].status).toBe("failed");
      expect(record.commands[0].commandId).not.toBe(record.commands[1].commandId);

      const child = fakeSession(childSessionId, cwd, {
        spawnedBy: {
          parentSessionId: rootSessionId,
          rootSessionId,
          taskId: "task-regression-check",
        },
      });
      await runBeforeAgentStart(child, "Update the implementation.");
      await writeFile(checkPath, 'process.stdout.write("new-regression\\n"); process.exitCode = 1;\n');

      const regression = await settle(child);
      expect(regression?.continue).toBe(true);
      expect(regression?.entries?.[0]?.details).toMatchObject({
        hookId: "regression-detection",
        status: "failed",
        taskId: "task-regression-check",
        regressions: [{
          command: "node",
          initialStatus: "passed",
          currentStatus: "failed",
        }],
        preexistingFailures: ["node"],
      });

      await writeFile(checkPath, 'process.stdout.write("fixed-regression\\n");\n');
      const recovered = await settle(child);
      expect(recovered?.continue).not.toBe(true);
      expect(recovered?.entries?.[0]?.details).toMatchObject({
        hookId: "regression-detection",
        status: "passed",
        regressions: [],
        preexistingFailures: ["node"],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("reports a failure already present in the initial baseline without treating it as new", async () => {
    const rootSessionId = "chat-fedcba9876543210fedcba9876543210";
    const childSessionId = "chat-edcba9876543210fedcba9876543210f";
    const cwd = await createProject({
      testCommands: [{ command: "node", args: ["regression-check.mjs"] }],
    }, "baseline-validation");
    try {
      await enableRegressionDetection(cwd);
      await writeFile(join(cwd, "regression-check.mjs"), 'process.exitCode = 1;\n');
      await runBeforeAgentStart(fakeSession(rootSessionId, cwd));
      const child = fakeSession(childSessionId, cwd, {
        spawnedBy: {
          parentSessionId: rootSessionId,
          rootSessionId,
          taskId: "task-existing-failure",
        },
      });
      await runBeforeAgentStart(child, "Improve the implementation.");

      const result = await settle(child);
      expect(result?.continue).not.toBe(true);
      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "regression-detection",
        status: "passed",
        regressions: [],
        preexistingFailures: ["node"],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("reads the root session baseline when a child runs in an isolated Git worktree", async () => {
    const rootSessionId = "chat-abcdef0123456789abcdef0123456789";
    const childSessionId = "chat-bcdef0123456789abcdef0123456789a";
    const cwd = await createProject({
      testCommands: [{ command: "node", args: ["regression-check.mjs"] }],
    }, "baseline-validation");
    const childCwd = join(cwd, ".omo", "worktrees", "task-regression");
    try {
      await enableRegressionDetection(cwd);
      await writeFile(join(cwd, ".gitignore"), ".senpi/\n.omo/\n");
      await writeFile(join(cwd, "regression-check.mjs"), 'process.stdout.write("baseline-pass\\n");\n');
      execFileSync("git", ["init", "-b", "main"], { cwd });
      execFileSync("git", ["add", ".gitignore", "regression-check.mjs"], { cwd });
      execFileSync("git", [
        "-c", "user.name=Row37",
        "-c", "user.email=row37@example.test",
        "commit", "-m", "initial regression fixture",
      ], { cwd });
      await runBeforeAgentStart(fakeSession(rootSessionId, cwd));
      await mkdir(join(cwd, ".omo", "worktrees"), { recursive: true });
      execFileSync("git", ["worktree", "add", "--detach", childCwd, "HEAD"], { cwd });

      const child = fakeSession(childSessionId, childCwd, {
        spawnedBy: {
          parentSessionId: rootSessionId,
          rootSessionId,
          taskId: "task-isolated-regression",
        },
      });
      await runBeforeAgentStart(child, "Update the implementation.");
      await writeFile(join(childCwd, "regression-check.mjs"), 'process.exitCode = 1;\n');

      const result = await settle(child);
      expect(result?.continue).toBe(true);
      expect(result?.entries?.[0]?.details).toMatchObject({
        hookId: "regression-detection",
        status: "failed",
        rootSessionId,
        regressions: [{
          command: "node",
          initialStatus: "passed",
          currentStatus: "failed",
        }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

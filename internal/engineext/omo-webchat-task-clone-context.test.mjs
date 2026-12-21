import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, test } from "bun:test";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
  writeProjectHookRuntimeConfig,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat project context in OmO task clones", () => {
  test("recovers ignored project hooks and native rules in an external Git worktree", async () => {
    const qaTemp = join(process.cwd(), ".omo", "qa", "tmp");
    await mkdir(qaTemp, { recursive: true });
    const root = await mkdtemp(join(qaTemp, "task-clone-"));
    const clone = join(root, ".omo", "worktrees", "task-0123456789abcdef0123456789abcdef");
    await Promise.all([
      mkdir(join(root, ".senpi"), { recursive: true }),
      mkdir(join(root, ".omo", "rules"), { recursive: true }),
      mkdir(join(root, "docs", "api"), { recursive: true }),
      mkdir(join(root, ".omo", "worktrees"), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(join(root, ".gitignore"), ".senpi/\n.omo/*\n"),
      writeFile(join(root, "AGENTS.md"), "Project instructions apply to every child."),
      writeFile(join(root, "docs", "api", "payments.md"), "Payment retries reuse the same idempotency key."),
      writeFile(join(root, ".senpi", "hooks.json"), JSON.stringify({
        hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo native" }] }] },
      })),
      writeFile(join(root, ".omo", "rules", "payments.md"), "Use idempotency keys for payment retries."),
    ]);
    try {
      await writeProjectHookRuntimeConfig(root, {
        enabledHooks: ["context-slice"],
        options: { "context-slice": { files: ["docs/api/payments.md"] } },
      });
      execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "Webchat Test"], { cwd: root, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "webchat-test@example.invalid"], { cwd: root, stdio: "ignore" });
      execFileSync("git", ["add", ".gitignore", "AGENTS.md", "docs/api/payments.md"], { cwd: root, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "test fixture"], { cwd: root, stdio: "ignore" });
      execFileSync("git", ["worktree", "add", "--force", "--detach", clone, "HEAD"], { cwd: root, stdio: "ignore" });

      await expect(access(join(clone, ".senpi", "hooks.json"))).rejects.toThrow();
      await expect(access(join(clone, ".omo", "rules", "payments.md"))).rejects.toThrow();
      const session = fakeSession("chat-child-abcdef0123456789abcdef0123456789", clone, {
        spawnedBy: {
          parentSessionId: "chat-parent-bcdef0123456789abcdef0123456789a",
          rootSessionId: "chat-parent-bcdef0123456789abcdef0123456789a",
          taskId: "task-payment-api",
        },
      });
      const result = await runBeforeAgentStart(session, "Update payment retries to preserve idempotency.");

      expect(result?.message?.details).toMatchObject({
        hookId: "context-slice",
        status: "sliced",
        files: [{ path: "docs/api/payments.md" }],
      });
      expect(result?.message?.content).toContain("idempotency key");
      expect(await readFile(join(clone, ".omo", "rules", "payments.md"), "utf8"))
        .toContain("Use idempotency keys");
      expect(JSON.parse(await readFile(join(clone, ".senpi", "hooks.json"), "utf8")).hooks)
        .toEqual({ SessionStart: [{ hooks: [{ type: "command", command: "echo native" }] }] });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

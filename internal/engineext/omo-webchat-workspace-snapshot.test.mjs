import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat workspace snapshot", () => {
  test("records the initial Git head, dirty paths, and tracked diff before agent work", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "workspace-snapshot");
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd });
      await writeFile(join(cwd, ".gitignore"), ".senpi/\n.omo/\n");
      await writeFile(join(cwd, "tracked.md"), "initial snapshot content\n");
      execFileSync("git", ["add", ".gitignore", "tracked.md"], { cwd });
      execFileSync("git", [
        "-c", "user.name=Row37",
        "-c", "user.email=row37@example.test",
        "commit", "-m", "initial snapshot",
      ], { cwd });
      const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
      await writeFile(join(cwd, "tracked.md"), "changed after snapshot\n");
      await writeFile(join(cwd, "untracked.md"), "new worktree file\n");
      const diff = execFileSync("git", ["diff", "--binary", "HEAD"], { cwd });

      const result = await runBeforeAgentStart(fakeSession(sessionId, cwd));

      expect(result?.message?.details).toMatchObject({
        hookId: "workspace-snapshot",
        status: "captured",
        sessionId,
        head,
        paths: [
          { path: "tracked.md", indexStatus: " ", worktreeStatus: "M" },
          { path: "untracked.md", indexStatus: "?", worktreeStatus: "?" },
        ],
        diffHash: createHash("sha256").update(diff).digest("hex"),
        diffBytes: diff.length,
      });
      const snapshot = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "snapshots", `${sessionId}.json`),
        "utf8",
      ));
      expect(snapshot.head).toBe(head);
      expect(snapshot.paths.map((entry) => entry.path)).toEqual(["tracked.md", "untracked.md"]);
      expect(snapshot.untrackedFiles).toEqual([{
        path: "untracked.md",
        sha256: createHash("sha256").update("new worktree file\n").digest("hex"),
        size: Buffer.byteLength("new worktree file\n"),
      }]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

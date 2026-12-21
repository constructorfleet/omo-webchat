import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat knowledge index", () => {
  test("rebuilds the generated index from project memory and decision documents", async () => {
    const cwd = await createProject({}, "knowledge-index");
    try {
      const memoryDirectory = join(cwd, ".omo", "memory");
      const decisionDirectory = join(cwd, "docs", "decisions");
      await Promise.all([
        mkdir(memoryDirectory, { recursive: true }),
        mkdir(decisionDirectory, { recursive: true }),
      ]);
      const memory = "# Provider request routing\nRoute provider requests through the selected model.\n";
      const decision = "# Project hook ownership\nKeep project hook configuration in the workspace.\n";
      await Promise.all([
        writeFile(join(memoryDirectory, "provider-routing.md"), memory),
        writeFile(join(decisionDirectory, "hook-ownership.md"), decision),
      ]);

      const session = fakeSession("chat-0123456789abcdef0123456789abcdef", cwd);
      await runBeforeAgentStart(session, "Review the project knowledge.");
      await session.hook("session_shutdown")();

      const indexPath = join(cwd, ".omo", "webchat", "knowledge-index.json");
      const index = JSON.parse(await readFile(indexPath, "utf8"));
      expect(index).toMatchObject({
        version: 1,
        entries: [
          {
            path: ".omo/memory/provider-routing.md",
            kind: "memory",
            title: "Provider request routing",
            sha256: createHash("sha256").update(memory).digest("hex"),
          },
          {
            path: "docs/decisions/hook-ownership.md",
            kind: "decision",
            title: "Project hook ownership",
            sha256: createHash("sha256").update(decision).digest("hex"),
          },
        ],
      });
      expect((await readFile(indexPath, "utf8"))).not.toContain(memory);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

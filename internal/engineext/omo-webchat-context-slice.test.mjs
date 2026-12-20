import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat subagent context slice", () => {
  test("enriches a child assignment with only relevant project documents", async () => {
    const cwd = await createProject({
      files: ["docs/database.md", "docs/interface.md"],
      maxItems: 3,
    }, "context-slice");
    const docs = join(cwd, "docs");
    await mkdir(docs, { recursive: true });
    await Promise.all([
      writeFile(join(cwd, "AGENTS.md"), "Repository conventions for all contributors."),
      writeFile(join(cwd, "DESIGN.md"), "The frontend uses a split chat pane and project tools."),
      writeFile(join(docs, "database.md"), "Database migrations use advisory locks to guard schema version updates."),
      writeFile(join(docs, "interface.md"), "The compose button opens a new project chat."),
    ]);
    try {
      const session = fakeSession("chat-child-0123456789abcdef0123456789abcdef", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-0123456789abcdef0123456789abcdef",
          rootSessionId: "chat-parent-0123456789abcdef0123456789abcdef",
          taskId: "task-database-migration",
        },
      });
      const result = await runBeforeAgentStart(session, "Investigate the database migration advisory lock and schema version.");

      expect(result?.message?.details).toMatchObject({
        hookId: "context-slice",
        status: "sliced",
        taskId: "task-database-migration",
        files: [{ path: "docs/database.md" }],
      });
      expect(result?.message?.content).toContain("advisory locks");
      expect(result?.message?.content).not.toContain("compose button");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

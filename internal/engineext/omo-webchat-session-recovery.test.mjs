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

describe("omo-webchat session recovery", () => {
  test("recovers unfinished checkpoints from previous project sessions", async () => {
    const cwd = await createProject({}, "session-recovery");
    const checkpoints = join(cwd, ".omo", "webchat", "checkpoints");
    await mkdir(checkpoints, { recursive: true });
    const records = [
      {
        version: 1,
        sessionId: "chat-prior-one",
        taskId: "task-older",
        status: "partial",
        updatedAt: "2026-11-28T10:00:00.000Z",
        summary: "Finish the remaining API coverage.",
      },
      {
        version: 1,
        sessionId: "chat-prior-two",
        taskId: "task-latest",
        status: "in_progress",
        updatedAt: "2026-12-01T10:00:00.000Z",
        summary: "Verify the container ownership boundary.",
      },
      {
        version: 1,
        sessionId: "chat-prior-two",
        taskId: "task-completed",
        status: "completed",
        updatedAt: "2026-12-02T10:00:00.000Z",
        summary: "This task no longer needs recovery.",
      },
    ];
    try {
      await Promise.all(records.map((record) =>
        writeFile(join(checkpoints, `${record.taskId}.json`), JSON.stringify(record))));
      const result = await runBeforeAgentStart(fakeSession("chat-current", cwd));

      expect(result?.message?.details).toMatchObject({
        hookId: "session-recovery",
        status: "recovered",
        checkpoints: [
          { sessionId: "chat-prior-two", taskId: "task-latest", status: "in_progress" },
          { sessionId: "chat-prior-one", taskId: "task-older", status: "partial" },
        ],
      });
      expect(result?.message?.content).toContain("Verify the container ownership boundary.");
      expect(result?.message?.content).not.toContain("This task no longer needs recovery.");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

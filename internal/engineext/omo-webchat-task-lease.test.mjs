import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";
import { taskLease } from "./omo-webchat-project-hooks-lease.js";

afterEach(resetRegistry);

describe("omo-webchat task lease", () => {
  test("one concurrent session acquires a project resource while the other is blocked", async () => {
    const cwd = await createProject({ resources: ["issue:42"] }, "task-lease");
    try {
      await mkdir(join(cwd, ".omo"), { recursive: true });
      const sessions = [
        fakeSession("chat-lease-owner-one", cwd),
        fakeSession("chat-lease-owner-two", cwd),
      ];
      const results = await Promise.all(sessions.map((session) => runBeforeAgentStart(session)));
      const details = results.map((result) => result?.message?.details);

      expect(details.map((entry) => entry?.status).sort()).toEqual(["acquired", "blocked"]);
      const blockedIndex = details.findIndex((entry) => entry?.status === "blocked");
      const blocked = await sessions[blockedIndex].hook("tool_call")({
        toolName: "bash",
        toolCallId: "task-lease-conflict",
        input: { command: "git status --short" },
      });
      expect(blocked).toMatchObject({ block: true });

      const leases = join(cwd, ".omo", "webchat", "leases");
      const files = await readdir(leases);
      expect(files).toHaveLength(1);
      const record = JSON.parse(await readFile(join(leases, files[0]), "utf8"));
      const acquired = details.find((entry) => entry?.status === "acquired");
      expect(record.sessionId).toBe(acquired?.sessionId);
      expect(record.rootSessionId).toBe(acquired?.sessionId);
      expect(record.resourceHash).toBe(acquired?.resources?.[0]?.resourceHash);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("records the root chat for a subagent-owned lease", async () => {
    const rootSessionId = "chat-3123456789abcdef0123456789abcdef";
    const childSessionId = "chat-4123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "task-lease");
    try {
      await mkdir(join(cwd, ".omo"), { recursive: true });
      const owner = {
        sessionId: childSessionId,
        parentSessionId: rootSessionId,
        rootSessionId,
        taskId: "task-child",
      };
      const result = await taskLease({
        owner,
        cwd,
        sessionId: childSessionId,
        options: { resources: ["issue:42"] },
      });
      expect(result.details.status).toBe("acquired");

      const leases = join(cwd, ".omo", "webchat", "leases");
      const files = await readdir(leases);
      expect(files).toHaveLength(1);
      const record = JSON.parse(await readFile(join(leases, files[0]), "utf8"));
      expect(record.sessionId).toBe(childSessionId);
      expect(record.rootSessionId).toBe(rootSessionId);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

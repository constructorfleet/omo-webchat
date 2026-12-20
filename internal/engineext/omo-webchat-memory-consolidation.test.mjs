import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

async function writeDecision(cwd, sessionId, status, sourcePath) {
  const directory = join(cwd, ".omo", "webchat", "decisions");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "task-architecture.json"), JSON.stringify({
    version: 1,
    taskId: "task-architecture",
    parentSessionId: "chat-123456789abcdef0123456789abcdef0",
    rootSessionId: sessionId,
    status,
    decisions: [{
      decision: "Keep project ownership checks at the API boundary.",
      rationale: "Every project route resolves its effective role there.",
      sources: [{ path: sourcePath, status: sourcePath === "internal/api/authz.go" ? "verified" : "missing" }],
    }],
    checks: [{ hookId: "quality-gate", status: "passed" }],
    issues: [],
    recordedAt: "2026-12-18T12:00:00.000Z",
  }));
}

describe("omo-webchat memory consolidation", () => {
  test("promotes validated discoveries into project memory that later sessions hydrate", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "memory-consolidation");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      await mkdir(join(cwd, "internal", "api"), { recursive: true });
      await writeFile(join(cwd, "internal", "api", "authz.go"), "package api\n");
      await writeDecision(cwd, sessionId, "validated", "internal/api/authz.go");
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("session-digest");
      config.webchat.options["session-digest"] = {};
      await writeFile(configPath, JSON.stringify(config));
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Update API project ownership checks.");
      await session.hook("message_end")({
        type: "message_end",
        message: {
          role: "assistant",
          content: [{ type: "text", text: [
            "Outcome: COMPLETE",
            "Summary: Ownership checks remain at the API boundary.",
            "Unresolved: none",
          ].join("\n") }],
        },
      }, session.context);

      await session.hook("session_shutdown")();

      const memoryDirectory = join(cwd, ".omo", "memory");
      const files = await readdir(memoryDirectory);
      expect(files).toHaveLength(1);
      const memoryPath = join(memoryDirectory, files[0]);
      const memory = await readFile(memoryPath, "utf8");
      expect(memory).toContain("Keep project ownership checks at the API boundary.");
      expect(memory).toContain("Every project route resolves its effective role there.");
      expect(memory).toContain("internal/api/authz.go");
      expect((await stat(memoryPath)).mode & 0o777).toBe(0o600);

      const refreshed = JSON.parse(await readFile(configPath, "utf8"));
      refreshed.webchat.enabledHooks = ["memory-hydrate"];
      refreshed.webchat.options = { "memory-hydrate": {} };
      await writeFile(configPath, JSON.stringify(refreshed));
      const hydrated = await runBeforeAgentStart(
        fakeSession("chat-fedcba9876543210fedcba9876543210", cwd),
        "Review the API ownership boundary.",
      );
      expect(hydrated?.message?.details?.memories?.map((entry) => entry.path)).toEqual([`.omo/memory/${files[0]}`]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("does not promote unvalidated or stale-source decisions", async () => {
    const sessionId = "chat-fedcba9876543210fedcba9876543210";
    const cwd = await createProject({}, "memory-consolidation");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      await writeDecision(cwd, sessionId, "unvalidated", "internal/missing.go");
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("session-digest");
      config.webchat.options["session-digest"] = {};
      await writeFile(configPath, JSON.stringify(config));
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Review the project architecture.");
      await session.hook("session_shutdown")();

      await expect(readdir(join(cwd, ".omo", "memory"))).rejects.toThrow();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("defers validated decisions when the configured final quality gate fails", async () => {
    const sessionId = "chat-abcdef0123456789abcdef0123456789";
    const cwd = await createProject({}, "memory-consolidation");
    const configPath = join(cwd, ".senpi", "hooks.json");
    try {
      await mkdir(join(cwd, "internal", "api"), { recursive: true });
      await writeFile(join(cwd, "internal", "api", "authz.go"), "package api\n");
      await writeFile(join(cwd, "final-check.mjs"), "process.exitCode = 1;\n");
      await writeDecision(cwd, sessionId, "validated", "internal/api/authz.go");
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("final-quality-gate");
      config.webchat.options["final-quality-gate"] = {
        qualityCommands: [{ command: "node", args: ["final-check.mjs"] }],
      };
      await writeFile(configPath, JSON.stringify(config));
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Review the API ownership boundary.");

      await session.hook("session_shutdown")();

      await expect(readdir(join(cwd, ".omo", "memory"))).rejects.toThrow();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

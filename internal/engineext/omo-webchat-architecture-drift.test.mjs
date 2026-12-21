import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat architecture drift", () => {
  test("reports documented implementation paths that no longer exist", async () => {
    const sessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({ architectureFiles: ["DESIGN.md"] }, "architecture-drift");
    try {
      await writeFile(join(cwd, "DESIGN.md"), [
        "# Architecture",
        "",
        "The authorization boundary is implemented in `internal/api/authz.go`.",
        "The retired adapter remains at `internal/api/removed-authz.go`.",
      ].join("\n"));
      await mkdir(join(cwd, "internal", "api"), { recursive: true });
      await writeFile(join(cwd, "internal", "api", "authz.go"), "package api\n");
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Review project architecture.");

      await session.hook("session_shutdown")();

      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "architecture-drift", `${sessionId}.json`),
        "utf8",
      ));
      expect(report).toMatchObject({
        status: "drift",
        documents: ["DESIGN.md"],
        references: [
          { document: "DESIGN.md", path: "internal/api/authz.go", status: "present" },
          { document: "DESIGN.md", path: "internal/api/removed-authz.go", status: "missing" },
        ],
        missingReferences: [{
          document: "DESIGN.md",
          path: "internal/api/removed-authz.go",
          status: "missing",
        }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("runs configured architecture checks and records failures", async () => {
    const sessionId = "chat-1123456789abcdef0123456789abcdef";
    const cwd = await createProject({
      architectureCommands: [{
        command: "node",
        args: ["-e", "process.stdout.write('architecture mismatch');process.exit(7)"],
      }],
    }, "architecture-drift");
    try {
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Review project architecture.");

      await session.hook("session_shutdown")();

      const report = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "architecture-drift", `${sessionId}.json`),
        "utf8",
      ));
      expect(report.status).toBe("drift");
      expect(report.commands).toMatchObject([{
        command: "node",
        status: "failed",
        exitCode: 7,
        output: "architecture mismatch",
      }]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

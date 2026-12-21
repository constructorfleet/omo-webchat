import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { createProject, fakeSession, resetRegistry, runBeforeAgentStart } from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat environment preflight", () => {
  test("blocks work and identifies a missing required credential", async () => {
    const cwd = await createProject({ requiredEnv: ["OMO_TEST_PREFLIGHT_REQUIRED_7B39"] });
    const environmentKey = "OMO_TEST_PREFLIGHT_REQUIRED_7B39";
    const previousEnvironmentValue = process.env[environmentKey];
    delete process.env[environmentKey];
    try {
      const session = fakeSession("preflight-credentials", cwd);
      const result = await runBeforeAgentStart(session);

      expect(result?.message?.details).toMatchObject({
        hookId: "environment-preflight",
        status: "blocked",
        issues: [{ code: "required_environment_missing", name: environmentKey }],
      });
      const blocked = await session.hook("tool_call")({
        toolName: "bash",
        toolCallId: "blocked-credential-call",
        input: { command: "go test ./..." },
      });
      expect(blocked).toMatchObject({ block: true });
      expect(blocked.reason).toContain(environmentKey);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      if (previousEnvironmentValue === undefined) delete process.env[environmentKey];
      else process.env[environmentKey] = previousEnvironmentValue;
    }
  });

  test("blocks work when a package manifest declares dependencies without an install tree", async () => {
    const cwd = await createProject({});
    try {
      await writeFile(join(cwd, "package.json"), JSON.stringify({
        dependencies: { "preflight-fixture-package": "1.0.0" },
      }));
      const session = fakeSession("preflight-dependencies", cwd);
      const result = await runBeforeAgentStart(session);

      expect(result?.message?.details).toMatchObject({
        hookId: "environment-preflight",
        status: "blocked",
        issues: [{ code: "node_dependencies_missing", manifest: "package.json" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("blocks work when a configured dependency command is unavailable", async () => {
    const cwd = await createProject({ requiredCommands: ["omo-webchat-preflight-missing-84317"] });
    try {
      const session = fakeSession("preflight-command", cwd);
      const result = await runBeforeAgentStart(session);

      expect(result?.message?.details).toMatchObject({
        hookId: "environment-preflight",
        status: "blocked",
        issues: [{ code: "required_command_missing", name: "omo-webchat-preflight-missing-84317" }],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("blocks an unavailable service without exposing configured environment secrets", async () => {
    let cwd;
    const environmentKey = "OMO_TEST_PREFLIGHT_SERVICE_SECRET_39C4";
    const previousEnvironmentValue = process.env[environmentKey];
    process.env[environmentKey] = "secret-value";
    const server = createServer(() => undefined);
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("Missing local service address");
      cwd = await createProject({
        requiredEnv: [environmentKey],
        requiredServices: [{
          name: "fixture-service",
          url: `http://127.0.0.1:${address.port}/health`,
          timeoutMs: 50,
        }],
      });
      const session = fakeSession("preflight-service", cwd);
      const result = await runBeforeAgentStart(session);

      expect(result?.message?.details).toMatchObject({
        hookId: "environment-preflight",
        status: "blocked",
        issues: [{ code: "required_service_unavailable", name: "fixture-service" }],
      });
      expect(JSON.stringify(result)).not.toContain("secret-value");
    } finally {
      if (server.listening) {
        await new Promise((resolve, reject) => {
          server.close((error) => error === undefined ? resolve() : reject(error));
        });
      }
      if (cwd !== undefined) await rm(cwd, { recursive: true, force: true });
      if (previousEnvironmentValue === undefined) delete process.env[environmentKey];
      else process.env[environmentKey] = previousEnvironmentValue;
    }
  });

  test("runs once at the start of a root session", async () => {
    const environmentKey = "OMO_TEST_PREFLIGHT_ONCE_845A";
    const previousEnvironmentValue = process.env[environmentKey];
    delete process.env[environmentKey];
    const cwd = await createProject({ requiredEnv: [environmentKey] });
    try {
      const session = fakeSession("preflight-root", cwd);
      const first = await runBeforeAgentStart(session);
      const second = await runBeforeAgentStart(session);

      expect(first?.message?.details).toMatchObject({
        hookId: "environment-preflight",
        status: "blocked",
        issues: [{ code: "required_environment_missing", name: environmentKey }],
      });
      expect(second).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
      if (previousEnvironmentValue === undefined) delete process.env[environmentKey];
      else process.env[environmentKey] = previousEnvironmentValue;
    }
  });

  test("loads project hook settings from the workspace root of a session worktree", async () => {
    const environmentKey = "OMO_TEST_PREFLIGHT_WORKTREE_58D1";
    const previousEnvironmentValue = process.env[environmentKey];
    delete process.env[environmentKey];
    const projectRoot = await createProject({ requiredEnv: [environmentKey] });
    const sessionCwd = join(projectRoot, ".omo", "worktrees", "chat-0123456789abcdef0123456789abcdef");
    try {
      await mkdir(sessionCwd, { recursive: true });
      const session = fakeSession("preflight-worktree", sessionCwd);
      const result = await runBeforeAgentStart(session);

      expect(result?.message?.details).toMatchObject({
        hookId: "environment-preflight",
        status: "blocked",
        issues: [{ code: "required_environment_missing", name: environmentKey }],
      });
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
      if (previousEnvironmentValue === undefined) delete process.env[environmentKey];
      else process.env[environmentKey] = previousEnvironmentValue;
    }
  });

});

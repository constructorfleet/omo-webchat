import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { rm } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat session announce", () => {
  test("posts only configured session details to a local webhook", async () => {
    const urlEnvironmentKey = "OMO_TEST_SESSION_ANNOUNCE_URL";
    const secretEnvironmentKey = "OMO_TEST_SESSION_ANNOUNCE_SECRET";
    const previousUrl = process.env[urlEnvironmentKey];
    const previousSecret = process.env[secretEnvironmentKey];
    const cwd = await createProject({
      notificationTarget: { kind: "webhook", urlEnv: urlEnvironmentKey },
    }, "session-announce");
    const server = createServer();
    let resolveRequest;
    let requestTimer;
    const requestReceived = new Promise((resolve, reject) => {
      requestTimer = setTimeout(() => reject(new Error("Session announce did not reach the webhook")), 1500);
      resolveRequest = (request) => {
        clearTimeout(requestTimer);
        resolve(request);
      };
    });
    server.on("request", (request, response) => {
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.once("end", () => {
        resolveRequest({
          method: request.method,
          contentType: request.headers["content-type"],
          body: Buffer.concat(chunks).toString("utf8"),
        });
        response.writeHead(204);
        response.end();
      });
    });
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("Missing local webhook address");
      process.env[urlEnvironmentKey] = `http://127.0.0.1:${address.port}/announce`;
      process.env[secretEnvironmentKey] = "announce-secret-fixture";

      const sessionId = "chat-announce-0123456789abcdef0123456789abcdef";
      const result = await runBeforeAgentStart(fakeSession(sessionId, cwd, {
        model: { provider: "anthropic", id: "claude-sonnet-4-5" },
      }));
      const received = await requestReceived;

      expect(received.method).toBe("POST");
      expect(received.contentType).toContain("application/json");
      expect(JSON.parse(received.body)).toMatchObject({
        event: "SessionStart",
        sessionId,
        projectName: basename(cwd),
        provider: "anthropic",
        model: "claude-sonnet-4-5",
      });
      expect(received.body).not.toContain("announce-secret-fixture");
      expect(result?.message?.details).toMatchObject({
        hookId: "session-announce",
        status: "sent",
        targetKind: "webhook",
      });
    } finally {
      if (server.listening) {
        await new Promise((resolve, reject) => {
          server.close((error) => error === undefined ? resolve() : reject(error));
        });
      }
      clearTimeout(requestTimer);
      await rm(cwd, { recursive: true, force: true });
      if (previousUrl === undefined) delete process.env[urlEnvironmentKey];
      else process.env[urlEnvironmentKey] = previousUrl;
      if (previousSecret === undefined) delete process.env[secretEnvironmentKey];
      else process.env[secretEnvironmentKey] = previousSecret;
    }
  });

  test("records notification failure without blocking SessionStart", async () => {
    const urlEnvironmentKey = "OMO_TEST_SESSION_ANNOUNCE_FAILURE_URL";
    const previousUrl = process.env[urlEnvironmentKey];
    const cwd = await createProject({
      notificationTarget: { kind: "webhook", urlEnv: urlEnvironmentKey },
    }, "session-announce");
    const server = createServer((_request, response) => {
      response.writeHead(503);
      response.end();
    });
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("Missing local webhook address");
      process.env[urlEnvironmentKey] = `http://127.0.0.1:${address.port}/announce`;

      const session = fakeSession("chat-announce-failed-0123456789abcdef0123456789abcdef", cwd);
      const result = await runBeforeAgentStart(session);

      expect(result?.message?.customType).toBe("omo-webchat.hook");
      expect(result?.message?.display).toBe(false);
      expect(result?.message?.content).toContain("other SessionStart hooks will continue");
      expect(result?.message?.details).toMatchObject({
        hookId: "session-announce",
        status: "partial",
        responseStatus: 503,
      });
      expect(await runBeforeAgentStart(session)).toBeUndefined();
    } finally {
      if (server.listening) {
        await new Promise((resolve, reject) => {
          server.close((error) => error === undefined ? resolve() : reject(error));
        });
      }
      await rm(cwd, { recursive: true, force: true });
      if (previousUrl === undefined) delete process.env[urlEnvironmentKey];
      else process.env[urlEnvironmentKey] = previousUrl;
    }
  });
});

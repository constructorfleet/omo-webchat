import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat completion notification", () => {
  test("notifies on quit with the reported outcome and suppresses runtime reloads", async () => {
    const urlEnvironmentKey = "OMO_TEST_COMPLETION_NOTIFY_URL";
    const previousUrl = process.env[urlEnvironmentKey];
    const cwd = await createProject({
      notificationTarget: { kind: "webhook", urlEnv: urlEnvironmentKey },
    }, "completion-notify");
    const server = createServer();
    const requests = [];
    let resolveRequests;
    const receivedRequests = new Promise((resolve) => {
      resolveRequests = resolve;
    });
    server.on("request", (request, response) => {
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.once("end", () => {
        requests.push({
          method: request.method,
          body: Buffer.concat(chunks).toString("utf8"),
        });
        if (requests.length === 2) resolveRequests();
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
      process.env[urlEnvironmentKey] = `http://127.0.0.1:${address.port}/complete`;

      for (const [sessionId, outcome] of [
        ["chat-complete-0123456789abcdef0123456789abcdef", "complete"],
        ["chat-blocked-0123456789abcdef0123456789abcdef", "blocked"],
      ]) {
        const session = fakeSession(sessionId, cwd, {
          model: { provider: "provider", id: "test-model" },
        });
        await runBeforeAgentStart(session, "Finish the project task.");
        session.hook("message_end")({
          type: "message_end",
          message: { role: "assistant", content: `Outcome: ${outcome}\nSummary: finished` },
        }, session.context);
        await session.hook("session_shutdown")({ type: "session_shutdown", reason: "quit" });
      }
      await receivedRequests;

      const completed = JSON.parse(requests[0].body);
      const blocked = JSON.parse(requests[1].body);
      expect(requests.map((request) => request.method)).toEqual(["POST", "POST"]);
      expect(completed).toMatchObject({
        event: "SessionEnd",
        outcome: "complete",
        shutdownReason: "quit",
        sessionId: "chat-complete-0123456789abcdef0123456789abcdef",
        provider: "provider",
        model: "test-model",
      });
      expect(blocked).toMatchObject({
        event: "SessionEnd",
        outcome: "blocked",
        shutdownReason: "quit",
      });
      expect(requests[0].body).not.toContain(String(address.port));

      const reloaded = fakeSession("chat-reload-0123456789abcdef0123456789abcdef", cwd);
      await runBeforeAgentStart(reloaded, "Continue the project task.");
      await reloaded.hook("session_shutdown")({ type: "session_shutdown", reason: "reload" });
      expect(requests).toHaveLength(2);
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

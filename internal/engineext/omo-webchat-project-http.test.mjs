import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { requestProjectHttp } from "./omo-webchat-project-http.js";

describe("omo-webchat bounded project HTTP", () => {
  let server;

  afterEach(async () => {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error));
      });
    }
  });

  test("cancels an in-flight request when its owning hook is aborted", async () => {
    server = createServer();
    let resolveRequest;
    const requestReceived = new Promise((resolve) => {
      resolveRequest = resolve;
    });
    server.on("request", resolveRequest);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("Missing test HTTP server address");

    const controller = new AbortController();
    const pending = requestProjectHttp({
      url: new URL(`http://127.0.0.1:${address.port}/wait`),
      method: "GET",
      timeoutMs: 1000,
      signal: controller.signal,
    });
    await requestReceived;
    controller.abort();

    expect(await pending).toEqual({ status: "cancelled" });
  });
});

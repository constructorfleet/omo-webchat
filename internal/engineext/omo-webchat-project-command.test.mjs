import { describe, expect, test } from "bun:test";
import { runProjectCommand } from "./omo-webchat-project-command.js";

describe("omo-webchat project command runner", () => {
  test("does not start a command after the owning hook is cancelled", async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await runProjectCommand({
      command: process.execPath,
      args: ["-e", "process.stdout.write('command-ran')"],
      cwd: process.cwd(),
      timeoutMs: 1000,
      maxOutputBytes: 128,
      signal: controller.signal,
    });

    expect(result.status).toBe("cancelled");
    expect(result.output).not.toContain("command-ran");
  });

  test("kills an in-flight command when its owning hook is cancelled", async () => {
    const controller = new AbortController();
    const pending = runProjectCommand({
      command: process.execPath,
      args: ["-e", "process.stdout.write('started'); setInterval(() => {}, 1000)"],
      cwd: process.cwd(),
      timeoutMs: 1000,
      maxOutputBytes: 128,
      signal: controller.signal,
    });
    controller.abort();

    const result = await pending;
    expect(result.status).toBe("cancelled");
  });

  test("terminates a command at its configured deadline", async () => {
    const result = await runProjectCommand({
      command: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      cwd: process.cwd(),
      timeoutMs: 80,
      maxOutputBytes: 128,
    });

    expect(result.status).toBe("timeout");
  });
});

import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { isRecord, projectCommandEnvironment, redactContext } from "./omo-webchat-project-hooks-utils.js";

export async function runProjectCommand({
  command,
  args,
  cwd,
  timeoutMs,
  maxOutputBytes = 0,
  hashOutput = false,
  rawOutput = false,
  environment = {},
  signal,
}) {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    let outputBytes = 0;
    let capturedBytes = 0;
    const chunks = [];
    const digest = hashOutput ? createHash("sha256") : undefined;
    const finish = (status, exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortForSignal);
      const captured = Buffer.concat(chunks);
      resolve({
        status,
        ...(exitCode === undefined ? {} : { exitCode }),
        output: redactContext(captured.toString("utf8")),
        outputBytes,
        truncated: capturedBytes < outputBytes,
        ...(rawOutput ? { rawOutput: captured } : {}),
        ...(digest === undefined ? {} : { outputHash: digest.digest("hex") }),
      });
    };
    const abortForSignal = () => {
      cancelled = true;
      controller.abort();
    };
    if (signal?.aborted) {
      abortForSignal();
    } else {
      signal?.addEventListener("abort", abortForSignal, { once: true });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const capture = (chunk) => {
      outputBytes += chunk.length;
      digest?.update(chunk);
      const remaining = maxOutputBytes - capturedBytes;
      if (remaining <= 0) return;
      const visible = chunk.subarray(0, remaining);
      chunks.push(visible);
      capturedBytes += visible.length;
    };
    if (cancelled) {
      finish("cancelled");
      return;
    }
    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env: { ...projectCommandEnvironment(), ...environment },
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      reject(error);
      return;
    }
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);
    child.once("error", (error) => {
      if (error instanceof Error && error.name === "AbortError") {
        finish(timedOut ? "timeout" : "cancelled");
      } else if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) {
        finish("unavailable");
      } else if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
    child.once("close", (code) => {
      finish(timedOut ? "timeout" : cancelled ? "cancelled" : code === 0 ? "passed" : "failed", code ?? undefined);
    });
  });
}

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

describe("omo-webchat subagent knowledge prefetch", () => {
  test("adds relevant API docs, examples, and decisions to a child assignment", async () => {
    const cwd = await createProject({
      maxItems: 5,
      maxBytes: 12 * 1024,
    }, "knowledge-prefetch");
    await Promise.all([
      mkdir(join(cwd, "docs", "api"), { recursive: true }),
      mkdir(join(cwd, "docs", "decisions"), { recursive: true }),
      mkdir(join(cwd, "examples"), { recursive: true }),
      mkdir(join(cwd, "docs", "ui"), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(join(cwd, "docs", "api", "stripe.md"), "Stripe payment requests use an Idempotency-Key header. Retry the request with the same key."),
      writeFile(join(cwd, "docs", "decisions", "payments.md"), "Payment retries preserve the original audit trail and charge ID."),
      writeFile(join(cwd, "examples", "payment-retry.md"), "Example: reuse the idempotency key when retrying a payment request."),
      writeFile(join(cwd, "docs", "ui", "compose.md"), "The compose button opens a new project chat."),
    ]);
    try {
      const session = fakeSession("chat-child-23456789abcdef0123456789abcdef01", cwd, {
        spawnedBy: {
          parentSessionId: "chat-parent-3456789abcdef0123456789abcdef012",
          rootSessionId: "chat-parent-3456789abcdef0123456789abcdef012",
          taskId: "task-payment-retry",
        },
      });
      const result = await runBeforeAgentStart(
        session,
        "Implement payment retry with Stripe idempotency keys and preserve the existing audit trail.",
      );

      expect(result?.message?.details).toMatchObject({
        hookId: "knowledge-prefetch",
        status: "prefetched",
        taskId: "task-payment-retry",
        files: [
          { path: "docs/api/stripe.md" },
          { path: "docs/decisions/payments.md" },
          { path: "examples/payment-retry.md" },
        ],
      });
      expect(result?.message?.content).toContain("Idempotency-Key");
      expect(result?.message?.content).toContain("audit trail");
      expect(result?.message?.content).not.toContain("compose button");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

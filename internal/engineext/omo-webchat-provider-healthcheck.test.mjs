import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat provider healthcheck", () => {
  test("reports the selected model and its runtime-published quota windows", async () => {
    const cwd = await createProject({}, "provider-healthcheck");
    const runtime = {
      model: {
        id: "claude-sonnet-4-5",
        provider: "anthropic",
        api: "anthropic-messages",
        name: "Claude Sonnet",
      },
      subscriptionLimits: [
        {
          provider: "anthropic",
          account: "env",
          plan: "Max",
          reportedAt: "2026-12-18T12:00:00.000Z",
          windows: [{
            id: "claude:5h",
            label: "5h",
            usedPercent: 42,
            windowMinutes: 300,
            resetsAt: "2026-12-18T17:00:00.000Z",
          }],
        },
        {
          provider: "openai",
          account: "default",
          reportedAt: "2026-12-18T12:00:00.000Z",
          windows: [{ id: "codex:primary", label: "5h", usedPercent: 25 }],
        },
      ],
    };
    try {
      const result = await runBeforeAgentStart(fakeSession("chat-provider-healthcheck", cwd, runtime));

      expect(result?.message?.details).toMatchObject({
        hookId: "provider-healthcheck",
        status: "observed",
        availability: "configured",
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        quotaStatus: "reported",
        quotas: [{
          account: "env",
          plan: "Max",
          windows: [{
            id: "claude:5h",
            label: "5h",
            usedPercent: 42,
            windowMinutes: 300,
            resetsAt: "2026-12-18T17:00:00.000Z",
          }],
        }],
      });
      expect(result?.message?.details?.quotas).toHaveLength(1);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

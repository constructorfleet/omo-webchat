import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat context enrichers", () => {
  test("composes project instructions and relevant memory without replacing the task prompt", async () => {
    const cwd = await createProject({
      files: ["AGENTS.md"],
    }, "context-bootstrap");
    const projectInstructions = "Fixture instruction: preserve the public session contract.";
    const memoryDirectory = join(cwd, ".omo", "memory");
    const prompt = "Implement session recovery and preserve the original session identifier.";
    try {
      await Promise.all([
        mkdir(memoryDirectory, { recursive: true }),
        writeFile(join(cwd, "AGENTS.md"), projectInstructions),
      ]);
      await writeFile(
        join(memoryDirectory, "session-lifecycle.md"),
        "Decision: session recovery keeps the original session identifier.",
      );
      const configPath = join(cwd, ".senpi", "hooks.json");
      const config = JSON.parse(await readFile(configPath, "utf8"));
      config.webchat.enabledHooks.push("memory-hydrate");
      config.webchat.options["memory-hydrate"] = { maxItems: 2 };
      await writeFile(configPath, JSON.stringify(config));

      const session = fakeSession("chat-enricher-composition", cwd);
      const event = {
        type: "before_agent_start",
        prompt,
        trigger: "prompt",
        systemPrompt: "Existing OmO system prompt.",
        systemPromptOptions: {},
      };
      const result = await session.hook("before_agent_start")(event, session.context);

      expect(event.prompt).toBe(prompt);
      expect(event.systemPrompt).toBe("Existing OmO system prompt.");
      expect(result?.message?.customType).toBe("omo-webchat.hook");
      expect(result?.message?.details?.hooks.map((hook) => hook.hookId)).toEqual([
        "memory-hydrate",
        "context-bootstrap",
      ]);
      expect(result?.message?.content).toContain("Fixture instruction: preserve the public session contract.");
      expect(result?.message?.content).toContain("session recovery keeps the original session identifier.");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

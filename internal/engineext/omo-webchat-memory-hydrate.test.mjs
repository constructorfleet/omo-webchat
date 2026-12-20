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

describe("omo-webchat memory hydration", () => {
  test("adds relevant project memories and decisions to the session context", async () => {
    const cwd = await createProject({ maxItems: 3 }, "memory-hydrate");
    const memoryDirectory = join(cwd, ".omo", "memory");
    const decisionsDirectory = join(cwd, "docs", "decisions");
    await Promise.all([
      mkdir(memoryDirectory, { recursive: true }),
      mkdir(decisionsDirectory, { recursive: true }),
    ]);
    await Promise.all([
      writeFile(
        join(memoryDirectory, "runtime.md"),
        "Decision: the OmO Dockerfile runtime version is pinned to 5.1.135.",
      ),
      writeFile(
        join(memoryDirectory, "interface.md"),
        "The session tree compose glyph uses a chat bubble with a plus.",
      ),
      writeFile(
        join(decisionsDirectory, "runtime-compatibility.md"),
        "OmO Dockerfile runtime version must match the image build input.",
      ),
    ]);
    try {
      const result = await runBeforeAgentStart(fakeSession("memory-hydrate-current", cwd), "Check the OmO Dockerfile runtime version.");

      expect(result?.message?.details).toMatchObject({
        hookId: "memory-hydrate",
        status: "hydrated",
      });
      expect(result?.message?.details?.memories?.map((memory) => memory.path).sort()).toEqual([
        ".omo/memory/runtime.md",
        "docs/decisions/runtime-compatibility.md",
      ]);
      expect(result?.message?.content).toContain("5.1.135");
      expect(result?.message?.content).not.toContain("chat bubble with a plus");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

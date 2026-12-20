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

describe("omo-webchat context bootstrap", () => {
  test("enriches session start with project instructions and configured architecture docs", async () => {
    const cwd = await createProject({ files: ["docs/architecture.md"] }, "context-bootstrap");
    await mkdir(join(cwd, "docs"), { recursive: true });
    await Promise.all([
      writeFile(join(cwd, "AGENTS.md"), "Project conventions fixture"),
      writeFile(join(cwd, "DESIGN.md"), "Architecture overview fixture"),
      writeFile(join(cwd, "README.md"), "Project purpose fixture"),
      writeFile(join(cwd, "docs", "architecture.md"), "Component boundaries fixture"),
    ]);
    try {
      const result = await runBeforeAgentStart(fakeSession("context-bootstrap-root", cwd));

      expect(result?.message?.details).toMatchObject({
        hookId: "context-bootstrap",
        status: "enriched",
        files: ["AGENTS.md", "DESIGN.md", "README.md", "docs/architecture.md"],
      });
      expect(result?.message?.content).toContain("Project conventions fixture");
      expect(result?.message?.content).toContain("Component boundaries fixture");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("rejects unsafe context paths and redacts credential assignments", async () => {
    const cwd = await createProject({ files: ["../outside.md", "docs/secrets.md"] }, "context-bootstrap");
    await writeFile(join(cwd, "AGENTS.md"), "API_KEY=fixture-secret-value");
    try {
      const result = await runBeforeAgentStart(fakeSession("context-bootstrap-redaction", cwd));

      expect(result?.message?.details).toMatchObject({
        hookId: "context-bootstrap",
        status: "partial",
        files: ["AGENTS.md"],
      });
      expect(result?.message?.details?.issues).toEqual([
        { code: "context_file_path_rejected", name: "../outside.md" },
        { code: "context_file_path_rejected", name: "docs/secrets.md" },
      ]);
      expect(result?.message?.content).toContain("API_KEY=[redacted]");
      expect(result?.message?.content).not.toContain("fixture-secret-value");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("bounds the context added from project files", async () => {
    const cwd = await createProject({ files: ["AGENTS.md"], maxBytes: 1024 }, "context-bootstrap");
    const tail = "CONTEXT-TAIL-SENTINEL";
    await writeFile(join(cwd, "AGENTS.md"), `${"A".repeat(1500)}${tail}`);
    try {
      const result = await runBeforeAgentStart(fakeSession("context-bootstrap-budget", cwd));

      expect(result?.message?.details).toMatchObject({
        hookId: "context-bootstrap",
        status: "partial",
        files: ["AGENTS.md"],
        truncatedFiles: ["AGENTS.md"],
      });
      expect(result?.message?.content).toContain("[truncated]");
      expect(result?.message?.content).not.toContain(tail);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

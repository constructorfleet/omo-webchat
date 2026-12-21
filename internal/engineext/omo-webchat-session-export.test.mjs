import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createProject,
  fakeSession,
  resetRegistry,
  runBeforeAgentStart,
} from "./omo-webchat-hook-test-support.mjs";

afterEach(resetRegistry);

describe("omo-webchat session export", () => {
  test("exports a redacted transcript, correlated child records, decisions, and artifacts", async () => {
    const rootSessionId = "chat-0123456789abcdef0123456789abcdef";
    const cwd = await createProject({}, "session-export");
    const userPrompt = "Implement the parser.";
    try {
      const handoffs = join(cwd, ".omo", "webchat", "handoffs");
      const decisions = join(cwd, ".omo", "webchat", "decisions");
      const artifacts = join(cwd, ".omo", "webchat", "artifacts", "task-export");
      await Promise.all([
        mkdir(handoffs, { recursive: true }),
        mkdir(decisions, { recursive: true }),
        mkdir(artifacts, { recursive: true }),
      ]);
      await writeFile(join(handoffs, "task-export.json"), JSON.stringify({
        rootSessionId,
        taskId: "task-export",
        sessionId: "child-0123456789abcdef0123456789abcdef",
        outcome: "completed",
        summary: "Implemented the parser.",
      }));
      await writeFile(join(decisions, "task-export.json"), JSON.stringify({
        rootSessionId,
        taskId: "task-export",
        decisions: [{ decision: "Keep parsing in the API boundary.", rationale: "It already owns validation." }],
      }));
      await writeFile(join(artifacts, "summary.md"), "Result: token=artifact-secret\n");
      const session = fakeSession(rootSessionId, cwd);
      session.context.sessionManager.entries = async function* entries() {
        yield {
          type: "message",
          id: "entry-user",
          parentId: null,
          timestamp: "2026-12-18T10:00:00.000Z",
          message: { role: "user", content: [{ type: "text", text: userPrompt }] },
        };
        yield {
          type: "message",
          id: "entry-assistant",
          parentId: "entry-user",
          timestamp: "2026-12-18T10:01:00.000Z",
          message: { role: "assistant", content: [{ type: "text", text: "Done; apiKey=transcript-secret" }] },
        };
      };
      await runBeforeAgentStart(session, userPrompt);

      await session.hook("session_shutdown")();

      const exportRoot = join(cwd, ".omo", "webchat", "exports", rootSessionId);
      const transcript = await readFile(join(exportRoot, "transcript.jsonl"), "utf8");
      const trace = JSON.parse(await readFile(join(exportRoot, "traces.json"), "utf8"));
      const decisionExport = JSON.parse(await readFile(join(exportRoot, "decisions.json"), "utf8"));
      const manifest = JSON.parse(await readFile(join(exportRoot, "manifest.json"), "utf8"));

      expect(manifest.taskIds).toEqual(["task-export"]);
      const exportedEntries = transcript.trim().split("\n").map((line) => JSON.parse(line));
      const exportedUserEntry = exportedEntries.find((entry) => entry.id === "entry-user");
      expect(exportedUserEntry).toMatchObject({
        type: "message",
        role: "user",
        content: userPrompt,
      });
      const artifact = await readFile(join(exportRoot, "artifacts", "task-export", "summary.md"), "utf8");
      expect(transcript).not.toContain("transcript-secret"); // test-junk-ok: prose-pin secret absence is the redaction security contract
      expect(trace).toMatchObject({
        rootSessionId,
        childTasks: [{ taskId: "task-export", sessionId: "child-0123456789abcdef0123456789abcdef" }],
      });
      expect(decisionExport.decisions).toMatchObject([
        { taskId: "task-export", decision: "Keep parsing in the API boundary." },
      ]);
      expect(artifact).not.toContain("artifact-secret"); // test-junk-ok: prose-pin secret absence is the artifact redaction security contract
      expect(manifest.files).toContain("transcript.jsonl");
      expect(manifest.files).toContain("traces.json");
      expect(manifest.files).toContain("decisions.json");
      expect(manifest.files).toContain("artifacts/task-export/summary.md");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test("honors explicit export policy exclusions", async () => {
    const sessionId = "chat-2123456789abcdef0123456789abcdef";
    const cwd = await createProject({
      exportPolicy: {
        includeTranscript: false,
        includeTraces: false,
        includeDecisions: false,
        includeArtifacts: false,
      },
    }, "session-export");
    try {
      const session = fakeSession(sessionId, cwd);
      await runBeforeAgentStart(session, "Review the implementation.");

      await session.hook("session_shutdown")();

      const manifest = JSON.parse(await readFile(
        join(cwd, ".omo", "webchat", "exports", sessionId, "manifest.json"),
        "utf8",
      ));
      expect(manifest).toMatchObject({
        transcript: { status: "omitted" },
        taskIds: [],
        files: [],
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

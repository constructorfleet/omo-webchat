import { describe, expect, it } from "vitest";
import { parseSubagentTranscript } from "./subagentTranscriptParse";

const valid = {
  task: { task_id: "st_b", name: "replay-diff", status: "running", model: "anthropic/claude", depth: 2, task_summary: "" },
  lineage: [{ task_id: "st_a", name: "patch" }],
  sessionId: "child-b",
  mode: "delta",
  entries: [{ type: "message", id: "e1" }],
  historyComplete: false,
};

describe("parseSubagentTranscript", () => {
  it("accepts a well-formed read and drops empty optional text", () => {
    expect(parseSubagentTranscript(valid)).toEqual({
      task: { taskId: "st_b", name: "replay-diff", status: "running", model: "anthropic/claude" },
      lineage: [{ taskId: "st_a", name: "patch" }],
      sessionId: "child-b",
      mode: "delta",
      entries: [{ type: "message", id: "e1" }],
      historyComplete: false,
    });
  });

  it.each([
    ["a non-object", "nope"],
    ["an unknown mode", { ...valid, mode: "replace" }],
    ["a task without status", { ...valid, task: { task_id: "st_b", name: "x" } }],
    ["a mistyped optional field", { ...valid, task: { ...valid.task, model: 4 } }],
    ["a malformed ancestor", { ...valid, lineage: [{ task_id: "st_a" }] }],
    ["entries that are not a list", { ...valid, entries: {} }],
  ])("rejects %s", (_name, body) => {
    expect(parseSubagentTranscript(body)).toBeNull();
  });
});

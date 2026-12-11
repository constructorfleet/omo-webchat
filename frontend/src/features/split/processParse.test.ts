import { describe, expect, it } from "vitest";
import { parseProcessListing, parseProcessOutput, parseProcessSnapshot, runningProcessCount } from "./processParse";

describe("processParse", () => {
  it("keeps well-formed owners and processes and drops the rest", () => {
    const parsed = parseProcessSnapshot({
      at: 5,
      owners: [
        { sessionId: "root", depth: 0, processes: [
          { id: "bash_1", kind: "shell", status: "running", command: "npm run dev", startedAtMs: 1 },
          { id: "bash_2", kind: "daemon", status: "running" },
          { id: "bash_3", kind: "monitor", status: "terminating", description: "watch ci" },
          "junk",
        ] },
        { depth: 1, processes: [] },
      ],
    });
    expect(parsed).toEqual({
      at: 5,
      owners: [{
        sessionId: "root",
        depth: 0,
        processes: [
          { id: "bash_1", kind: "shell", status: "running", command: "npm run dev", startedAtMs: 1, paused: false, persistent: false },
          { id: "bash_3", kind: "monitor", status: "terminating", command: "watch ci", description: "watch ci", paused: false, persistent: false },
        ],
      }],
    });
    expect(runningProcessCount(parsed)).toBe(2);
  });

  it("rejects envelopes without a timestamp, owners or listing flags", () => {
    expect(parseProcessSnapshot({ owners: [] })).toBeNull();
    expect(parseProcessSnapshot({ at: 1, owners: {} })).toBeNull();
    expect(parseProcessListing({ at: 1, owners: [] })).toBeNull();
    expect(parseProcessListing({ at: 1, owners: [], live: true, available: false })).toEqual({ at: 1, owners: [], live: true, available: false });
    expect(parseProcessOutput({ id: "bash_1", running: true })).toBeNull();
  });
});

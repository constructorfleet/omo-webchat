import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HISTORY_STALL_MS, useChatFrameState } from "./useChatFrameState";

let root: Root;
let state: ReturnType<typeof useChatFrameState>;
let generation: number;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  root = createRoot(document.createElement("div"));
  function Probe() {
    state = useChatFrameState();
    return null;
  }
  act(() => root.render(<Probe />));
  act(() => { generation = state.markOpen(); });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reports a slow open instead of failing while the server is still opening a long session", () => {
  act(() => vi.advanceTimersByTime(30_001));
  expect(state.historyStatus).toBe("loading");
  expect(state.historySlow).toBe(true);
  expect(state.historyFailedEmpty).toBe(false);
});

it("keeps waiting through the server's ten-minute open budget", () => {
  act(() => vi.advanceTimersByTime(600_000));
  expect(state.historyStatus).toBe("loading");
  expect(state.historySlow).toBe(true);
});

it("still fails an open the server never answers", () => {
  act(() => vi.advanceTimersByTime(HISTORY_STALL_MS));
  expect(state.historyStatus).toBe("failed");
  expect(state.historySlow).toBe(false);
});

it("clears the slow state once history arrives", () => {
  act(() => vi.advanceTimersByTime(30_001));
  act(() => state.handleFrame({ type: "ready", sessionId: "s", resumed: true, piSessionId: "durable" }, generation));
  act(() => state.handleFrame({
    type: "entries", sessionId: "s", historySessionId: "durable",
    entries: [{ type: "message", id: "tail", message: { role: "user", content: "tail" } }], final: true, historyComplete: true,
  }, generation));
  expect(state.historyStatus).toBe("loaded");
  expect(state.historySlow).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

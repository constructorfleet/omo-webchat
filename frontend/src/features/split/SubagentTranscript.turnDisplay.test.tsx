import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import type { TurnBlockType, ResolvedTurnDisplay } from "../../lib/turnDisplaySettings";
import { i18n } from "./chatPaneTestHarness";
import { SubagentTranscript } from "./SubagentTranscript";

const expanded = {
  thinking: { mode: "expanded", source: "user" },
  tools: { mode: "collapsed", source: "default" },
  subagents: { mode: "collapsed", source: "default" },
  summaries: { mode: "expanded", source: "user" },
  hooks: { mode: "collapsed", source: "default" },
  answers: { mode: "collapsed", source: "default" },
} satisfies Readonly<Record<TurnBlockType, ResolvedTurnDisplay>>;

function response(): Response {
  return new Response(JSON.stringify({
    task: { task_id: "st_agent", name: "agent", status: "completed" },
    lineage: [],
    sessionId: "child-session",
    mode: "tail",
    entries: [
      { type: "message", id: "thought", message: { role: "assistant", content: [{ type: "thinking", thinking: "Reasoning shown expanded" }] } },
      { type: "compaction", id: "summary", summary: "Summary shown expanded" },
    ],
    historyComplete: true,
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("SubagentTranscript turn display settings", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response()));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("renders thinking and summary disclosures expanded from resolved conversation settings", async () => {
    await act(async () => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <SubagentTranscript wsId="ws1" chatId="chat1" chatName="Parent" taskId="st_agent"
            focused onNavigate={() => undefined} turnDisplay={expanded} />
        </I18nContext.Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector(".th-chat-thinking-head")?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".th-chat-thinking-body")?.textContent).toContain("Reasoning shown expanded");
    expect(container.querySelector(".th-notice-summary")?.hasAttribute("open")).toBe(true);
    expect(container.querySelector(".th-notice-summary-full")?.textContent).toContain("Summary shown expanded");
  });
});

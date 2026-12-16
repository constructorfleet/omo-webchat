import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { ChatTranscript } from "./ChatTranscript";
import { i18n, requireElement } from "./chatPaneTestHarness";
import { SubagentNavigationContext, SubagentTasksContext } from "./subagentNavigation";
import { makeTask } from "./RunSidebar.support";
import type { TranscriptItem } from "./useChatFrameState";

describe("issue 60 transcript actions", () => {
  let root: Root;
  let container: HTMLDivElement;
  const writeText = vi.fn(async (_text: string) => undefined);
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    writeText.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
  function render(items: readonly TranscriptItem[], open = (_id: string) => undefined) {
    act(() => root.render(<I18nContext.Provider value={i18n}><SubagentNavigationContext.Provider value={open}>
      <SubagentTasksContext.Provider value={new Map([["task-a", makeTask({ taskId: "task-a", category: "deep" })]])}>
        <ChatTranscript items={items} historyLoaded streaming="" thinking="" toolCalls={{}} doneReason={null} error="" restoreVersion={0} focused />
      </SubagentTasksContext.Provider></SubagentNavigationContext.Provider></I18nContext.Provider>));
  }
  it("copies a user message without author or action labels", async () => {
    // Given a user message with exact whitespace.
    const text = "Original\n  user text";
    render([{ kind: "message", message: { id: "u", role: "user", blocks: [{ kind: "text", text }] } }]);
    // When its persistent copy action is activated.
    await act(async () => requireElement(container.querySelector<HTMLButtonElement>(".th-chat-row--user > .th-copy-control .th-copy-control-button"), "user copy").click());
    // Then only the user's content is copied.
    expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
    const row = requireElement(container.querySelector<HTMLElement>(".th-chat-row--user"), "user row");
    const copy = requireElement(row.querySelector<HTMLElement>(":scope > .th-copy-control"), "user copy control");
    const bubble = requireElement(row.querySelector<HTMLElement>(".th-chat-msg--user"), "user bubble");
    expect(copy.closest(".th-chat-msg--user")).toBeNull();
    expect(copy.closest(".th-chat-row--user")).toBe(row);
    expect(row.firstElementChild).toBe(bubble);
    expect(row.querySelector(":scope > .th-copy-control")).toBe(copy);
  });
  it("keeps response actions in a persistent footer with reported metadata", () => {
    // Given a completed assistant response carrying metadata.
    render([{ kind: "message", message: { id: "a", role: "assistant", ts: 1000, model: "model-a", usage: { totalTokens: 42 }, blocks: [{ kind: "text", text: "Response" }] } }]);
    // When it is rendered at rest.
    const actions = requireElement(container.querySelector(".th-turn-copy-controls"), "actions");
    // Then actions need no disclosure, with hover tools and a metadata footer.
    expect(actions.tagName).not.toBe("DETAILS");
    const toolbar = requireElement(actions.querySelector<HTMLElement>('[role="toolbar"]'), "turn action toolbar");
    expect(toolbar.classList.contains("th-turn-hover-actions")).toBe(true);
    expect(toolbar.querySelectorAll(".th-copy-menu-copy")).toHaveLength(1);
    expect(toolbar.querySelectorAll('[role="menu"] [role="menuitem"]')).toHaveLength(2);
    expect(toolbar.querySelectorAll('[role="menu"] [role="menuitemcheckbox"]')).toHaveLength(2);
    expect(actions.querySelectorAll(".th-turn-metadata")).toHaveLength(1);
    expect(actions.querySelector(".th-turn-copy-menu")).toBeNull();
    expect(actions.querySelector("time")?.getAttribute("datetime")).toBe(new Date(1000).toISOString());
    expect(actions.querySelector("[data-turn-model]")?.textContent).toBe("model-a");
    expect(actions.querySelector("[data-turn-usage]")).not.toBeNull();
  });
  it("summarizes consecutive tools without combining their disclosures", () => {
    // Given two adjacent read calls.
    render([{ kind: "message", message: { id: "tools", role: "assistant", blocks: [
      { kind: "tool", id: "one", name: "read", arguments: { path: "one.ts" } },
      { kind: "tool", id: "two", name: "read", arguments: { path: "two.ts" } },
    ] } }]);
    // When the reader opens only the first invocation.
    act(() => requireElement(container.querySelector<HTMLButtonElement>('[data-tool-call-id="one"] .th-tool-head'), "first tool").click());
    // Then the shared summary coexists with independently addressable state.
    expect(container.querySelectorAll("[data-tool-group-summary]")).toHaveLength(1);
    expect(container.querySelector('[data-tool-call-id="one"] .th-tool-head')?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector('[data-tool-call-id="two"] .th-tool-head')?.getAttribute("aria-expanded")).toBe("false");
  });
  it("opens a dedicated subagent card using its canonical task identity", () => {
    const opened: string[] = [];
    // Given a restored launch plus authoritative activity timestamps.
    render([{ kind: "message", message: { id: "task", role: "assistant", blocks: [
      { kind: "tool", id: "call", name: "task", arguments: { description: "Inspect", prompt: "Private task instruction" }, details: { task_id: "task-a", status: "running" } },
    ] } }], (id) => { opened.push(id); });
    // When its transcript action is activated.
    act(() => requireElement(container.querySelector<HTMLButtonElement>("[data-subagent-card] [data-subagent-open]"), "transcript action").click());
    // Then the right transcript opens, with elapsed metadata and no raw args.
    expect(opened).toEqual(["task-a"]);
    expect(container.querySelector("[data-subagent-elapsed]")).not.toBeNull();
    expect(container.querySelector("[data-subagent-card]")?.textContent).not.toContain("Private task instruction");
  });
});

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Virtualizer } from "@tanstack/react-virtual";
import { afterEach, expect, it, vi } from "vitest";
import type { I18nValue } from "../../i18n";
import { I18nContext } from "../../i18n";
import { ChatTranscript } from "./ChatTranscript";
import type { TranscriptItem } from "./useChatFrameState";

const observed = vi.hoisted(() => ({ current: undefined as Virtualizer<Element, Element> | undefined }));
vi.mock("@tanstack/react-virtual", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-virtual")>();
  return {
    ...actual,
    useVirtualizer: (...args: Parameters<typeof actual.useVirtualizer>) => {
      const instance = actual.useVirtualizer(...args);
      observed.current = instance;
      return instance;
    },
  };
});

const i18n: I18nValue = {
  lang: "en", setLang: () => undefined, font: "system", setFont: () => undefined,
  fontSize: 13, setFontSize: () => undefined, t: (key) => key,
};

const items: readonly TranscriptItem[] = [
  { kind: "message", message: { id: "tool", role: "assistant", blocks: [
    { kind: "toolCall", id: "failed", name: "bash", arguments: { command: "exit 1" }, text: "failed output", isError: true },
  ] } },
  { kind: "message", message: { id: "thinking", role: "assistant", blocks: [
    { kind: "thinking", id: "thought", thinking: "Following reasoning" },
  ] } },
  { kind: "message", message: { id: "tail", role: "user", blocks: [{ kind: "text", text: "After the records" }] } },
];

afterEach(() => {
  observed.current = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("re-measures tool and thinking rows in the disclosure commit before ResizeObserver delivers", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    if (this.matches('.th-chat-row[data-index="0"]')) return this.querySelector(".th-tool-body") ? 400 : 100;
    if (this.matches('.th-chat-row[data-index="1"]')) return this.querySelector(".th-chat-thinking--open") ? 180 : 60;
    return 40;
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <I18nContext.Provider value={i18n}>
        <ChatTranscript items={items} streaming="" thinking="" toolCalls={{}}
          doneReason={null} error="" restoreVersion={0} focused={false} historyLoaded />
      </I18nContext.Provider>,
    ));
    const virtualizer = observed.current;
    if (!virtualizer) throw new Error("missing virtualizer");
    expect(virtualizer.measurementsCache.slice(0, 2).map((row) => row.size)).toEqual([400, 60]);

    const toggle = async (selector: string): Promise<void> => {
      const button = container.querySelector<HTMLButtonElement>(selector);
      if (!button) throw new Error(`missing ${selector}`);
      await act(async () => button.click());
    };
    await toggle(".th-tool-head");
    expect(virtualizer.measurementsCache.slice(0, 2).map((row) => row.size)).toEqual([100, 60]);
    expect(virtualizer.getTotalSize()).toBe(200);
    await toggle(".th-chat-thinking-head");
    expect(virtualizer.measurementsCache.slice(0, 2).map((row) => row.size)).toEqual([100, 180]);
    await toggle(".th-chat-thinking-head");
    expect(virtualizer.measurementsCache.slice(0, 2).map((row) => row.size)).toEqual([100, 60]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("keeps a manual thinking choice across appended messages and applies the type mode to new blocks", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    if (this.matches('.th-chat-row[data-index="0"]')) return this.querySelector(".th-chat-thinking--open") ? 180 : 60;
    return 40;
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const settings = {
    thinking: { mode: "expanded", source: "user" },
    tools: { mode: "collapsed", source: "default" },
    subagents: { mode: "collapsed", source: "default" },
    summaries: { mode: "collapsed", source: "default" },
    hooks: { mode: "collapsed", source: "default" },
    answers: { mode: "collapsed", source: "default" },
  } as const;
  const first = { kind: "message" as const, message: { id: "thought-1", role: "assistant" as const,
    blocks: [{ kind: "thinking" as const, id: "reason-1", thinking: "First thought" },
      { kind: "text" as const, text: "First response" }] } };
  const tail = { kind: "message" as const, message: { id: "user-1", role: "user" as const,
    blocks: [{ kind: "text" as const, text: "Continue" }] } };
  const render = async (items: readonly TranscriptItem[]): Promise<void> => {
    await act(async () => root.render(
      <I18nContext.Provider value={i18n}>
        <ChatTranscript items={items} streaming="" thinking="" toolCalls={{}}
          doneReason={null} error="" restoreVersion={0} focused={false} historyLoaded
          turnDisplay={settings} />
      </I18nContext.Provider>,
    ));
  };
  try {
    await render([first, tail]);
    const firstHead = container.querySelector<HTMLButtonElement>('.th-chat-row[data-index="0"] .th-chat-thinking-head');
    if (firstHead === null) throw new Error("first thinking disclosure missing");
    expect(firstHead.getAttribute("aria-expanded")).toBe("true");

    await act(async () => firstHead.click());
    expect(firstHead.getAttribute("aria-expanded")).toBe("false");

    const second = { kind: "message" as const, message: { id: "thought-2", role: "assistant" as const,
      blocks: [{ kind: "thinking" as const, id: "reason-2", thinking: "Second thought" },
        { kind: "text" as const, text: "Second response" }] } };
    await render([first, tail, second]);

    expect(container.querySelector('.th-chat-row[data-index="0"] .th-chat-thinking-head')?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('.th-chat-row[data-index="2"] .th-chat-thinking-head')?.getAttribute("aria-expanded")).toBe("true");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

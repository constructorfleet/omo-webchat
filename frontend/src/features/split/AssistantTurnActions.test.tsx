import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext, translate, type I18nValue } from "../../i18n";
import { AssistantTurnActions } from "./AssistantTurnActions";
import type { UiMessage } from "./chatEntries";

class FakeClipboardItem {
  constructor(readonly representations: Readonly<Record<string, Blob>>) {}
}

const i18n: I18nValue = {
  lang: "en",
  setLang: () => undefined,
  font: "system",
  setFont: () => undefined,
  fontSize: 13,
  setFontSize: () => undefined,
  t: (key, vars) => translate("en", key, vars),
};

const turn: UiMessage = {
  role: "assistant",
  id: "msg-7",
  blocks: [
    { kind: "thinking", thinking: "Check the worktree first." },
    { kind: "text", text: "Rendered **reply**" },
    { kind: "tool", id: "call-1", name: "bash", arguments: { command: "git status" }, text: "clean" },
  ],
};

describe("AssistantTurnActions", () => {
  let container: HTMLDivElement;
  let root: Root;
  let write: ReturnType<typeof vi.fn>;
  let writeText: ReturnType<typeof vi.fn>;

  const button = (label: string): HTMLButtonElement => {
    const found = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((candidate) => candidate.getAttribute("aria-label") === label || candidate.textContent === label);
    if (found === undefined) throw new Error(`button missing: ${label}`);
    return found;
  };
  const message = (): HTMLElement => {
    const element = container.querySelector<HTMLElement>(".th-chat-msg");
    if (element === null) throw new Error("message missing");
    return element;
  };

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    write = vi.fn(async (_items: readonly unknown[]) => undefined);
    writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { clipboard: { write, writeText } });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(
      <I18nContext.Provider value={i18n}>
        <div className="th-chat-msg">
          <AssistantTurnActions message={turn} link="#ws=w&chat=c&turn=msg-7" />
        </div>
      </I18nContext.Provider>,
    ));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("copies the turn's prose as Markdown by default and leaves thinking and tools out", async () => {
    await act(async () => button("Copy as Markdown").click());

    expect(writeText).toHaveBeenCalledWith("Rendered **reply**");
  });

  it("carries thinking once it is included, and the highlight says so before the click", async () => {
    await act(async () => button("More copy options").click());
    await act(async () => button("Include thinking").click());

    expect(message().getAttribute("data-copy-scope")).toBe("turn");
    expect(message().getAttribute("data-copy-thinking")).toBe("true");
    expect(message().getAttribute("data-copy-tools")).toBe("false");

    await act(async () => button("Copy as Markdown").click());
    const copied = String(writeText.mock.calls.at(-1)?.[0]);
    expect(copied).toContain("Check the worktree first.");
    expect(copied).toContain("Rendered **reply**");
    expect(copied).not.toContain("git status");
  });

  it("copies rich HTML with a plain-text alternative from the overflow menu", async () => {
    await act(async () => button("More copy options").click());
    await act(async () => button("Copy as HTML").click());

    expect(write).toHaveBeenCalledTimes(1);
    const item = write.mock.calls[0]?.[0][0];
    if (!(item instanceof FakeClipboardItem)) throw new Error("rich clipboard item missing");
    expect(await item.representations["text/plain"]?.text()).toBe("Rendered reply");
    expect(await item.representations["text/html"]?.text()).toContain("<strong>reply</strong>");
  });

  it("copies an absolute link that names the turn", async () => {
    await act(async () => button("Copy link").click());

    const link = new URL(String(writeText.mock.calls[0]?.[0]));
    expect(new URLSearchParams(link.hash.slice(1)).get("turn")).toBe("msg-7");
  });
});

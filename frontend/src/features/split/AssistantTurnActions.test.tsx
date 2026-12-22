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

const secretWarningTurn: UiMessage = {
  ...turn,
  blocks: [
    { kind: "text", text: "See the deployment result." },
    {
      kind: "tool",
      id: "call-secret",
      name: "bash",
      arguments: { command: "export API_KEY=sk-1234567890abcdef1234567890abcdef" },
      text: "done",
    },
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
  const dialogButton = (label: string): HTMLButtonElement => {
    const found = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find((candidate) => candidate.textContent === label);
    if (found === undefined) throw new Error(`dialog button missing: ${label}`);
    return found;
  };
  const renderSecretTurn = async (): Promise<void> => {
    await act(async () => root.render(
      <I18nContext.Provider value={i18n}>
        <div className="th-chat-msg">
          <AssistantTurnActions message={secretWarningTurn} />
        </div>
      </I18nContext.Provider>,
    ));
    await act(async () => button("More copy options").click());
    await act(async () => button("Include tool calls").click());
    await act(async () => button("Copy as Markdown").click());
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

  it("warns and names the tool block before copying a likely secret", async () => {
    const secretTurn: UiMessage = {
      ...turn,
      blocks: [
        { kind: "text", text: "See the deployment result." },
        {
          kind: "tool",
          id: "call-secret",
          name: "bash",
          arguments: { command: "export API_KEY=sk-1234567890abcdef1234567890abcdef" },
          text: "done",
        },
      ],
    };
    await act(async () => root.render(
      <I18nContext.Provider value={i18n}>
        <div className="th-chat-msg">
          <AssistantTurnActions message={secretTurn} />
        </div>
      </I18nContext.Provider>,
    ));
    await act(async () => button("More copy options").click());
    await act(async () => button("Include tool calls").click());
    await act(async () => button("Copy as Markdown").click());

    expect(writeText).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("bash");
  });

  it("leaves the clipboard untouched when the secret warning is cancelled", async () => {
    await renderSecretTurn();

    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => dialogButton("Cancel").click());

    expect(writeText).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("writes the formatted content after choosing copy anyway", async () => {
    await renderSecretTurn();

    await act(async () => dialogButton("Copy anyway").click());

    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = String(writeText.mock.calls[0]?.[0]);
    expect(copied).toContain("See the deployment result.");
    expect(copied).toContain("<summary>bash</summary>");
    expect(copied).toContain("sk-1234567890abcdef1234567890abcdef");
  });

  it("copies included tool calls without a warning when no secret matches", async () => {
    await act(async () => button("More copy options").click());
    await act(async () => button("Include tool calls").click());
    await act(async () => button("Copy as Markdown").click());

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(String(writeText.mock.calls[0]?.[0])).toContain("git status");
  });

  it("copies an absolute link that names the turn", async () => {
    await act(async () => button("Copy link").click());

    const link = new URL(String(writeText.mock.calls[0]?.[0]));
    expect(new URLSearchParams(link.hash.slice(1)).get("turn")).toBe("msg-7");
  });
});

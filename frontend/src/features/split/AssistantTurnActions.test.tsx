import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext, translate, type I18nValue } from "../../i18n";
import { AssistantTurnActions } from "./AssistantTurnActions";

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

describe("AssistantTurnActions", () => {
  let container: HTMLDivElement;
  let root: Root;
  let write: ReturnType<typeof vi.fn>;
  let writeText: ReturnType<typeof vi.fn>;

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
          <p>Rendered <strong>reply</strong></p>
          <AssistantTurnActions markdown={"Rendered **reply**\n\n```md\nMore\n```"} />
        </div>
      </I18nContext.Provider>,
    ));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function openMenu(): Promise<void> {
    const summary = container.querySelector<HTMLElement>(".th-turn-copy-trigger");
    if (summary === null) throw new Error("turn copy menu missing");
    await act(async () => summary.click());
  }

  it("copies an assistant turn as plain text and Markdown", async () => {
    await openMenu();
    const plain = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent === "Copy as plain text");
    const markdown = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent === "Copy as Markdown");
    if (plain === undefined || markdown === undefined) throw new Error("copy format action missing");

    await act(async () => plain.click());
    expect(writeText).toHaveBeenCalledWith("Rendered reply");
    await act(async () => markdown.click());
    expect(writeText).toHaveBeenCalledWith("Rendered **reply**\n\n```md\nMore\n```");
  });

  it("copies rendered assistant HTML with a plain-text alternative", async () => {
    await openMenu();
    const html = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent === "Copy as HTML");
    if (html === undefined) throw new Error("HTML copy action missing");

    await act(async () => html.click());

    expect(write).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    const item = write.mock.calls[0]?.[0][0];
    expect(item).toBeInstanceOf(FakeClipboardItem);
    if (!(item instanceof FakeClipboardItem)) throw new Error("rich clipboard item missing");
    expect(await item.representations["text/plain"]?.text()).toBe("Rendered reply");
    expect(await item.representations["text/html"]?.text()).toContain("<strong>reply</strong>");
  });
});

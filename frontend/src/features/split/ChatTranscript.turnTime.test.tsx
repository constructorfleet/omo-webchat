import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { I18nContext } from "../../i18n";
import { ChatTranscript } from "./ChatTranscript";
import { i18n } from "./chatPaneTestHarness";
import type { TranscriptItem } from "./useChatFrameState";

describe("transcript gutter turn time", () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  function render(items: readonly TranscriptItem[]) {
    act(() => root.render(<I18nContext.Provider value={i18n}>
      <ChatTranscript items={items} historyLoaded streaming="" thinking="" toolCalls={{}} doneReason={null} error="" restoreVersion={0} focused />
    </I18nContext.Provider>));
  }
  const text = [{ kind: "text" as const, text: "hello" }];

  it("renders the localized short time with the full date in the title for timestamped turns", () => {
    const ts = Date.UTC(2026, 0, 2, 3, 4, 5);
    render([
      { kind: "message", message: { id: "u", role: "user", ts, blocks: text } },
      { kind: "message", message: { id: "a", role: "assistant", ts, blocks: text } },
    ]);
    const times = [...container.querySelectorAll<HTMLElement>(".th-chat-row > .th-chat-turn-time")];
    expect(times).toHaveLength(2);
    const date = new Date(ts);
    for (const time of times) {
      expect(time.getAttribute("datetime")).toBe(date.toISOString());
      expect(time.textContent).toBe(new Intl.DateTimeFormat(i18n.lang, { timeStyle: "short" }).format(date));
      expect(time.title).toBe(new Intl.DateTimeFormat(i18n.lang, { dateStyle: "medium", timeStyle: "medium" }).format(date));
    }
  });

  it("renders nothing for a turn without a timestamp", () => {
    render([{ kind: "message", message: { id: "u", role: "user", blocks: text } }]);
    expect(container.querySelector(".th-chat-turn-time")).toBeNull();
  });
});

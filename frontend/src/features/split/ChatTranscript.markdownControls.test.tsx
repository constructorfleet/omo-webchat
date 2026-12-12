import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatTranscript } from "./ChatTranscript";

const baseProps = {
  streaming: "",
  thinking: "",
  toolCalls: {},
  doneReason: null,
  error: "",
  restoreVersion: 0,
  focused: true,
  historyLoaded: true,
};

describe("agent Markdown controls", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("keeps code-block copy actions without a redundant text-chunk action", () => {
    const item = {
      kind: "message" as const,
      message: {
        id: "assistant-markdown",
        role: "assistant" as const,
        blocks: [{
          kind: "text" as const,
          text: "A chunk\n\n```md\n**Rendered preview**\n```\n\n```\nplain code\n```",
        }],
      },
    };
    act(() => root.render(<ChatTranscript {...baseProps} items={[item]} />));

    const chunkCopyButtons = Array.from(container.querySelectorAll<HTMLButtonElement>(".th-chat-markdown button"))
      .filter((button) => button.closest(".th-markdown-code-block") === null);
    expect(chunkCopyButtons).toHaveLength(0);
    expect(container.querySelectorAll(".th-markdown-code-block .th-copy-control-button")).toHaveLength(2);
    const turnActions = container.querySelector(".th-turn-copy-controls");
    expect(turnActions).not.toBeNull();
    expect(turnActions?.querySelectorAll('[role="toolbar"]')).toHaveLength(1);
    expect(turnActions?.querySelectorAll(".th-turn-hover-actions")).toHaveLength(1);
    expect(turnActions?.querySelectorAll(".th-turn-copy-menu")).toHaveLength(0);
    expect(turnActions?.querySelectorAll(".th-turn-metadata")).toHaveLength(1);
    expect(container.querySelectorAll(".th-chat-scroll-bottom")).toHaveLength(0);
    const preview = container.querySelector<HTMLButtonElement>(".th-markdown-preview-toggle");
    if (preview === null) throw new Error("fenced Markdown preview toggle missing");
    expect(container.querySelector(".th-markdown-preview")).toBeNull();

    act(() => preview.click());

    expect(container.querySelector(".th-markdown-preview strong")?.textContent).toBe("Rendered preview");
    expect(preview.getAttribute("aria-pressed")).toBe("true");
  });
});

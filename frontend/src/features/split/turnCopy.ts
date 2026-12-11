import type { UiMessage } from "./chatEntries";

export interface RenderedTurnCopy {
  readonly plainText: string;
  readonly html: string;
}

export function assistantTurnMarkdown(message: UiMessage): string {
  return (message.blocks ?? [])
    .filter((block) => block.kind !== "thinking"
      && block.kind !== "image"
      && block.kind !== "image_ref"
      && block.kind !== "tool"
      && block.kind !== "toolCall"
      && block.kind !== "toolResult"
      && typeof block.text === "string"
      && block.text.length > 0)
    .map((block) => block.text ?? "")
    .join("\n\n");
}

export function renderedTurnCopyContent(messageElement: HTMLElement): RenderedTurnCopy {
  const clone = messageElement.cloneNode(true);
  if (!(clone instanceof HTMLElement)) throw new TypeError("Transcript message clone is not an element");
  clone.querySelectorAll(
    ".th-copy-control, .th-turn-copy-controls, .th-markdown-code-controls, " +
      ".th-chat-thinking, .th-tool, .th-hook, .th-chat-notice",
  ).forEach((element) => element.remove());
  const text = typeof clone.innerText === "string" ? clone.innerText : clone.textContent ?? "";
  return { plainText: text.trim(), html: clone.innerHTML };
}

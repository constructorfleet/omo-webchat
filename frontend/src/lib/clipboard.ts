export class ClipboardWriteError extends Error {
  constructor() {
    super("Clipboard write failed");
    this.name = "ClipboardWriteError";
  }
}

export async function copyToClipboard(text: string, html?: string): Promise<void> {
  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
  if (html !== undefined && typeof ClipboardItem !== "undefined" && clipboard?.write) {
    try {
      await clipboard.write([new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      })]);
      return;
    } catch (error: unknown) {
      if (!(error instanceof DOMException)) throw error;
    }
  }

  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
      return;
    } catch (error: unknown) {
      if (!(error instanceof DOMException)) throw error;
    }
  }

  if (typeof document.execCommand !== "function") throw new ClipboardWriteError();
  const input = document.createElement("textarea");
  input.value = text;
  input.setAttribute("readonly", "");
  input.style.position = "fixed";
  input.style.opacity = "0";
  const activeElement = document.activeElement;
  document.body.appendChild(input);
  let copied = false;
  try {
    input.select();
    copied = document.execCommand("copy");
  } finally {
    input.remove();
    if (activeElement instanceof HTMLElement) activeElement.focus();
  }
  if (!copied) throw new ClipboardWriteError();
}

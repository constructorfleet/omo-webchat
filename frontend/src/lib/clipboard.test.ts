import { afterEach, describe, expect, it, vi } from "vitest";
import { copyToClipboard } from "./clipboard";

class FakeClipboardItem {
  readonly representations: Readonly<Record<string, Blob>>;

  constructor(representations: Record<string, Blob>) {
    this.representations = representations;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("copyToClipboard", () => {
  it("writes plain text and HTML in one rich clipboard item", async () => {
    const write = vi.fn(async (_items: readonly unknown[]) => undefined);
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    vi.stubGlobal("navigator", { clipboard: { write, writeText } });

    await copyToClipboard("plain text", "<p>rich text</p>");

    expect(write).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    const item = write.mock.calls[0]?.[0][0];
    expect(item).toBeInstanceOf(FakeClipboardItem);
    if (!(item instanceof FakeClipboardItem)) throw new Error("missing clipboard item");
    expect(await item.representations["text/plain"]?.text()).toBe("plain text");
    expect(await item.representations["text/html"]?.text()).toBe("<p>rich text</p>");
  });

  it("falls back to plain text when rich clipboard items are unavailable", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("ClipboardItem", undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    await copyToClipboard("plain fallback", "<p>rich content</p>");

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("plain fallback");
  });

  it("falls back to plain text after a rich clipboard permission failure", async () => {
    const write = vi.fn(async (_items: readonly unknown[]) => {
      throw new DOMException("permission denied", "NotAllowedError");
    });
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    vi.stubGlobal("navigator", { clipboard: { write, writeText } });

    await copyToClipboard("plain fallback", "<p>rich content</p>");

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("plain fallback");
  });
});

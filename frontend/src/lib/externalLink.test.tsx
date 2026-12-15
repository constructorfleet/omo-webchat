import { act } from "react";
import { createRoot } from "react-dom/client";
import ReactMarkdown from "react-markdown";
import { describe, expect, it, vi } from "vitest";
import { isExternalHref, MarkdownLink } from "./externalLink";

describe("isExternalHref", () => {
  it("treats other origins and non-http schemes as external", () => {
    expect(isExternalHref("https://example.com/a")).toBe(true);
    expect(isExternalHref("//example.com/a")).toBe(true);
    expect(isExternalHref("mailto:a@example.com")).toBe(true);
  });

  it("keeps relative, hash, and same-origin links internal", () => {
    expect(isExternalHref("/chat/1")).toBe(false);
    expect(isExternalHref("docs/readme.md")).toBe(false);
    expect(isExternalHref("#section")).toBe(false);
    expect(isExternalHref(`${window.location.origin}/x`)).toBe(false);
    expect(isExternalHref(undefined)).toBe(false);
    expect(isExternalHref("")).toBe(false);
  });
});

describe("MarkdownLink", () => {
  it("opens external markdown links in a new tab and leaves relative links alone", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <ReactMarkdown components={{ a: MarkdownLink }}>
          {"[out](https://example.com) and [in](/chat/1)"}
        </ReactMarkdown>,
      );
    });
    const [out, internal] = Array.from(container.querySelectorAll("a"));
    expect(out?.getAttribute("target")).toBe("_blank");
    expect(out?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(internal?.hasAttribute("target")).toBe(false);
    expect(internal?.hasAttribute("rel")).toBe(false);
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
});

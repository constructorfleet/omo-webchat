import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { i18n, requireElement } from "./chatPaneTestHarness";
import { ToolCardBody } from "./ToolCardBody";

describe("tool section copy", () => {
  let root: Root;
  let container: HTMLDivElement;
  const writeText = vi.fn(async (_text: string) => undefined);
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    writeText.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  it.each(["command", "input", "output"] as const)("copies the complete %s rather than its viewport", async (section) => {
    // Given a value much longer than the bounded output viewport.
    const value = "  complete\n".repeat(500);
    act(() => root.render(<I18nContext.Provider value={i18n}><ToolCardBody
      {...(section === "command" ? { command: value } : section === "input" ? { inputJson: value } : {})}
      text={section === "output" ? value : ""} /></I18nContext.Provider>));
    const copy = requireElement(container.querySelector<HTMLButtonElement>(".th-copy-control-button"), "section copy");
    // When the reader copies this section.
    await act(async () => copy.click());
    // Then the complete underlying value reaches the clipboard.
    expect(writeText).toHaveBeenCalledExactlyOnceWith(value);
  });
  it("offers no copy controls for missing sections", () => {
    // Given an invocation with no argument or output section.
    // When it is rendered.
    act(() => root.render(<ToolCardBody text="" />));
    // Then absent values cannot be copied.
    expect(container.querySelector("button")).toBeNull();
  });
});

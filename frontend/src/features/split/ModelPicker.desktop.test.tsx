import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelPicker } from "./ModelPicker";

const catalog = [
  { provider: "provider-a", modelId: "model-a", name: "Model A" },
  { provider: "provider-b", modelId: "model-b", name: "Model B" },
  { provider: "provider-c", modelId: "model-b", name: "Model B" },
  ...Array.from({ length: 50 }, (_, i) => ({ provider: "long-provider", modelId: `long-${i}`, name: `Long model ${i}` })),
];
function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing picker control");
  return value;
}
function key(key: string, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  required(document.activeElement).dispatchEvent(event);
  return event;
}

describe("bounded desktop ModelPicker", () => {
  let container: HTMLDivElement;
  let mount: HTMLElement;
  let root: Root;
  let resize: () => void;
  let anchorTop: number;
  let capsuleTop: number;
  const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    if (!originalScrollIntoView) Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value() {} });
    vi.stubGlobal("innerHeight", 900);
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe(): void { /* Explicit geometry delivery. */ }
      disconnect(): void { /* No async work. */ }
    });
    anchorTop = 817;
    capsuleTop = 0;
    // jsdom has no layout. These are natural fixed chrome/row measurements,
    // not scroll mocks; actual Chrome validates all geometry in the SPA runner.
    // Fixed chrome (identity + search) plus one 40px row needs 130px.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.matches(".th-chat-main")) return new DOMRect(0, 44, 1176, 856);
      if (this.matches(".th-chat-input-inner")) return new DOMRect(0, capsuleTop, 800, 120);
      if (this.matches(".th-model-picker")) return new DOMRect(0, anchorTop, 100, 24);
      if (this.matches(".th-model-picker-current,.th-model-picker-search,[role=option]")) return new DOMRect(0, 0, 260, 40);
      return new DOMRect(0, 0, 260, 280);
    });
    container = document.createElement("div"); container.className = "th-chat-main";
    mount = container;
    document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    if (originalScrollIntoView) Object.defineProperty(Element.prototype, "scrollIntoView", originalScrollIntoView);
    else Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });
  function render() {
    const selected = vi.fn();
    act(() => root.render(<ModelPicker models={catalog} currentModelKey="provider-a/model-a"
      placeholder="Model" searchPlaceholder="Search" onSelect={selected} />));
    const trigger = required(mount.querySelector<HTMLButtonElement>(".th-model-picker-btn"));
    act(() => trigger.click());
    return { trigger, selected, popup: required(document.querySelector<HTMLElement>(".th-model-picker-popover")) };
  }
  it.each([769, 166, 99, 91, 41, 0])("uses a fixed desktop panel when %spx cannot fit chrome plus one option", available => {
    anchorTop = available + 48;
    const { popup, trigger } = render();
    const panel = available < 130;
    expect(popup.classList.contains("th-model-picker-popover--panel")).toBe(panel);
    expect(popup.parentElement).toBe(panel ? document.body : trigger.parentElement);
    expect(popup.style.maxHeight).toBe(panel ? "" : `${Math.min(480, available)}px`);
    expect(popup.querySelectorAll('[role="option"]')).toHaveLength(53);
  });
  it("measures the upward bound from the capsule top so the popup never covers the input", () => {
    // Given the trigger in a footer below the textarea, inside the capsule.
    vi.stubGlobal("visualViewport", { height: 900, addEventListener() {}, removeEventListener() {} });
    act(() => root.unmount());
    const capsule = document.createElement("div"); capsule.className = "th-chat-input-inner";
    container.appendChild(capsule);
    root = createRoot(capsule); mount = capsule;
    capsuleTop = 348; anchorTop = 817;
    // When the popup opens.
    const { popup } = render();
    // Then only the space above the capsule bounds it.
    expect(popup.classList.contains("th-model-picker-popover--panel")).toBe(false);
    expect(popup.style.maxHeight).toBe("300px");
  });
  it("clamps the open popup to the viewport-proportional bound before the fixed 480px maximum", () => {
    vi.stubGlobal("innerHeight", 600);
    vi.stubGlobal("visualViewport", { height: 600, addEventListener() {}, removeEventListener() {} });
    const { popup } = render();
    expect(popup.classList.contains("th-model-picker-popover--panel")).toBe(false);
    expect(popup.style.maxHeight).toBe("420px");
  });
  it("clamps the open popup to the measured local upward bound in normal placement", () => {
    vi.stubGlobal("visualViewport", { height: 900, addEventListener() {}, removeEventListener() {} });
    anchorTop = 348;
    const { popup } = render();
    expect(popup.classList.contains("th-model-picker-popover--panel")).toBe(false);
    expect(popup.style.maxHeight).toBe("300px");
  });
  it("moves to a panel on local resize, preserving query, navigation and search focus", () => {
    const { popup, selected } = render();
    const search = required(popup.querySelector<HTMLInputElement>("input"));
    act(() => {
      search.focus();
      required(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set).call(search, "long-provider");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => key("ArrowUp"));
    const active = search.getAttribute("aria-activedescendant");
    act(() => { anchorTop = 89; resize(); });
    const panel = required(document.querySelector<HTMLElement>(".th-model-picker-popover--panel"));
    expect(panel.parentElement).toBe(document.body);
    expect(panel.querySelector("input")?.value).toBe("long-provider");
    expect(panel.querySelectorAll('[role="option"]')).toHaveLength(50);
    expect(panel.querySelector("input")?.getAttribute("aria-activedescendant")).toBe(active);
    expect(document.activeElement).toBe(panel.querySelector("input"));
    expect(selected).not.toHaveBeenCalled();
  });
  it("uses dense chrome in a short viewport and traps focus without including all model options", () => {
    vi.stubGlobal("innerHeight", 120); anchorTop = 89;
    const { popup, trigger } = render();
    expect(popup.classList.contains("th-model-picker-popover--dense")).toBe(true);
    const close = required(popup.querySelector<HTMLButtonElement>(".th-btn-icon"));
    act(() => { popup.focus(); key("Tab"); }); expect(document.activeElement).toBe(close);
    act(() => key("Tab")); expect(document.activeElement).toBe(popup.querySelector("input"));
    act(() => key("Tab")); expect(document.activeElement).toBe(close);
    act(() => key("Escape")); expect(document.querySelector(".th-model-picker-popover")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  it("scrolls only the desktop list to reveal the active option, never chrome or a hidden ancestor", () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    const { popup } = render();
    const list = required(popup.querySelector<HTMLElement>(".th-model-picker-list"));
    const options = popup.querySelectorAll<HTMLElement>('[role="option"]');
    Object.defineProperty(list, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 100, 260, 120) });
    vi.spyOn(list, "clientHeight", "get").mockReturnValue(118);
    vi.spyOn(list, "clientTop", "get").mockReturnValue(1);
    list.scrollTop = 0;
    Object.defineProperty(required(options[1]), "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 300, 250, 50) });
    act(() => key("ArrowDown"));
    expect(list.scrollTop).toBe(131); expect(popup.scrollTop).toBe(0); expect(container.scrollTop).toBe(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
  it("keeps a hovered visible final model in place without moving focus", () => {
    const { popup, selected } = render();
    const search = required(popup.querySelector<HTMLInputElement>("input"));
    const last = required(popup.querySelector<HTMLButtonElement>('[role="option"]:last-child'));
    const list = required(popup.querySelector<HTMLElement>(".th-model-picker-list"));
    Object.defineProperty(list, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 100, 260, 100) });
    vi.spyOn(list, "clientHeight", "get").mockReturnValue(100);
    Object.defineProperty(last, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 150, 250, 40) });
    list.scrollTop = 1576;
    act(() => { search.focus(); last.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    expect(search.getAttribute("aria-activedescendant")).toBe(last.id);
    expect(list.scrollTop).toBe(1576); expect(popup.scrollTop).toBe(0);
    expect(document.activeElement).toBe(search); expect(selected).not.toHaveBeenCalled();
  });
  it.each([false, true])("opens with non-text focus, reaches search by Tab, then exits (reverse=%s)", reverse => {
    const { popup, trigger } = render();
    const search = required(popup.querySelector<HTMLInputElement>("input"));
    expect(document.activeElement).toBe(popup);
    act(() => key("Tab")); expect(document.activeElement).toBe(search);
    let exit: KeyboardEvent | undefined; act(() => { exit = key("Tab", reverse); });
    // Reverse returns to the trigger; forward continues natively from it.
    expect(exit?.defaultPrevented).toBe(reverse);
    expect(document.querySelector(".th-model-picker-popover")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

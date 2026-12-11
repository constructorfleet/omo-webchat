import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMediaQuery } from "../lib/useMediaQuery";
import {
  MOBILE_QUERY,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  Sidebar,
} from "./Sidebar";

vi.mock("../lib/useMediaQuery", () => ({ useMediaQuery: vi.fn() }));

describe("Sidebar desktop resizing", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.mocked(useMediaQuery).mockReturnValue(false);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function Harness() {
    const [collapsed, setCollapsed] = useState(false);
    return (
      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((value) => !value)}
        workspaces={[]}
        activeTerminalId={null}
        placedSessions={new Set()}
        liveSessions={new Set()}
        expanded={new Set()}
        sessionLists={new Map()}
        sessionPages={new Map()}
        onToggleExpanded={() => undefined}
        onLoadMoreSessions={() => undefined}
        onSelectTerminal={() => undefined}
        onOpenSession={async () => undefined}
        onAddWorkspace={() => undefined}
        onAddTerminal={() => undefined}
        onDeleteWorkspace={() => undefined}
        onDeleteTerminal={() => undefined}
        onRenameWorkspace={async () => undefined}
        onRenameTerminal={async () => undefined}
        onLogout={() => undefined}
        notify={() => undefined}
      />
    );
  }

  function render(): HTMLElement {
    act(() => root.render(<Harness />));
    const sidebar = container.querySelector<HTMLElement>(".th-sidebar");
    if (sidebar === null) throw new Error("Missing sidebar");
    return sidebar;
  }

  it("supports keyboard resizing, reset, and collapse retention", () => {
    const sidebar = render();
    let grip = container.querySelector<HTMLElement>(".th-sidebar-resize");
    if (grip === null) throw new Error("Missing resize grip");

    expect(grip.getAttribute("role")).toBe("separator");
    expect(grip.getAttribute("aria-valuemin")).toBe(String(SIDEBAR_MIN_WIDTH));
    expect(grip.getAttribute("aria-valuemax")).toBe(String(SIDEBAR_MAX_WIDTH));
    act(() => grip?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(sidebar.style.getPropertyValue("--th-sidebar-w")).toBe(`${SIDEBAR_DEFAULT_WIDTH + 24}px`);

    act(() => container.querySelector<HTMLButtonElement>(".th-sidebar-nav .th-sidebar-toggle")?.click());
    expect(container.querySelector(".th-sidebar-resize")).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>(".th-sidebar-rail .th-sidebar-toggle")?.click());
    grip = container.querySelector<HTMLElement>(".th-sidebar-resize");
    expect(grip?.getAttribute("aria-valuenow")).toBe(String(SIDEBAR_DEFAULT_WIDTH + 24));

    act(() => grip?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(sidebar.style.getPropertyValue("--th-sidebar-w")).toBe(`${SIDEBAR_DEFAULT_WIDTH}px`);
  });

  it("clamps pointer resizing to the desktop bounds", () => {
    const sidebar = render();
    vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: SIDEBAR_DEFAULT_WIDTH, bottom: 800,
      width: SIDEBAR_DEFAULT_WIDTH, height: 800, toJSON: () => ({}),
    });
    const grip = container.querySelector<HTMLElement>(".th-sidebar-resize");
    if (grip === null) throw new Error("Missing resize grip");

    act(() => {
      grip.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: SIDEBAR_DEFAULT_WIDTH }));
      document.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: SIDEBAR_MAX_WIDTH + 100 }));
    });
    expect(sidebar.style.getPropertyValue("--th-sidebar-w")).toBe(`${SIDEBAR_MAX_WIDTH}px`);

    act(() => {
      document.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 1 }));
      document.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    });
    expect(sidebar.style.getPropertyValue("--th-sidebar-w")).toBe(`${SIDEBAR_MIN_WIDTH}px`);
  });

  it("does not expose a resize grip in the mobile drawer", () => {
    vi.mocked(useMediaQuery).mockImplementation((query) => query === MOBILE_QUERY);
    const sidebar = render();
    expect(container.querySelector(".th-sidebar-resize")).toBeNull();
    expect(sidebar.style.getPropertyValue("--th-sidebar-w")).toBe("");
  });
});

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import { useMediaQuery } from "../lib/useMediaQuery";
import type { Workspace, WorkspaceSession } from "../features/workspace/workspace";

vi.mock("../lib/useMediaQuery", () => ({ useMediaQuery: vi.fn() }));

const workspace: Workspace = {
  id: "ws-1",
  name: "Workspace",
  path: "/work",
  chats: [
    { id: "tm-run", name: "Running chat", provider: "omo" },
    { id: "tm-idle", name: "Idle chat", provider: "omo" },
  ],
};

const sessions: readonly WorkspaceSession[] = [
  { id: "tm-run", name: "Running chat", source: "stored", recencyMs: 4 },
  { id: "tm-idle", name: "Idle chat", source: "stored", recencyMs: 3 },
  { id: "disk-off", name: "Offline chat", source: "stored", recencyMs: 2 },
  { id: "lost", name: "Lost chat", source: "stored", recencyMs: 1, dangling: true },
];

const LIVE_RESPONSE = {
  sessions: [
    { id: "tm-run", title: "Running chat", active: true, running: { agents: 1 }, done: 0 },
    { id: "tm-idle", title: "Idle chat", active: false, running: { agents: 0 }, done: 0 },
  ],
};

function okResponse(body: unknown): Response {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) } as unknown as Response;
}

describe("Sidebar session filter", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn(async () => okResponse(LIVE_RESPONSE)));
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

  async function renderSidebar(): Promise<void> {
    act(() => {
      root.render(
        <Sidebar
          collapsed={false}
          onToggleCollapse={() => undefined}
          workspaces={[workspace]}
          activeTerminalId={null}
          placedSessions={new Set()}
          liveSessions={new Set(["tm-run", "tm-idle"])}
          expanded={new Set(["ws-1"])}
          sessionLists={new Map([["ws-1", sessions]])}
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
        />,
      );
    });
    // The shared live poller resolves on the next microtask turn.
    await act(async () => {});
  }

  const trigger = (): HTMLButtonElement | null => container.querySelector(".th-sidebar-filter-trigger");
  const option = (label: string): HTMLButtonElement | undefined =>
    [...container.querySelectorAll<HTMLButtonElement>("[role='menuitemcheckbox'], [role='menuitem']")]
      .find((item) => item.textContent === label);
  const treeRows = (): (string | null)[] =>
    [...container.querySelectorAll(".th-tree-children .th-tree-label")].map((node) => node.textContent);
  const cards = (): (string | null)[] =>
    [...container.querySelectorAll(".th-sidebar-live .th-overview-card-name")].map((node) => node.textContent);
  const stateWord = (name: string): string | null | undefined =>
    [...container.querySelectorAll(".th-tree-session")]
      .find((row) => row.querySelector(".th-tree-label")?.textContent === name)
      ?.querySelector(".th-tree-session-meta")?.textContent;

  it("labels rows with the shared state vocabulary and shows every session by default", async () => {
    await renderSidebar();

    expect(stateWord("Running chat")).toContain("sidebar.stateRunning");
    expect(stateWord("Idle chat")).toContain("sidebar.stateIdle");
    expect(stateWord("Offline chat")).toContain("sidebar.stateOffline");
    expect(stateWord("Lost chat")).toContain("sidebar.stateOffline");
    expect(treeRows()).toEqual(["Running chat", "Idle chat", "Offline chat", "Lost chat"]);
    expect(cards()).toEqual(["Running chat", "Idle chat"]);
    expect(trigger()?.getAttribute("aria-label")).toBe("sidebar.filter.label");
    expect(trigger()?.classList.contains("th-sidebar-filter-trigger--active")).toBe(false);
  });

  it("opens an accessible checkbox menu with one option per determinable state", async () => {
    await renderSidebar();
    expect(trigger()?.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger()?.getAttribute("aria-expanded")).toBe("false");

    act(() => trigger()?.click());

    expect(trigger()?.getAttribute("aria-expanded")).toBe("true");
    const checkboxes = [...container.querySelectorAll<HTMLButtonElement>("[role='menu'] [role='menuitemcheckbox']")];
    expect(checkboxes.map((item) => [item.textContent, item.getAttribute("aria-checked")])).toEqual([
      ["sidebar.stateRunning", "true"],
      ["sidebar.stateIdle", "true"],
      ["sidebar.stateOffline", "true"],
      ["sidebar.tm.missingOriginal", "true"],
    ]);
    expect(document.activeElement).toBe(checkboxes[0]);

    const menu = container.querySelector("[role='menu']");
    act(() => { menu?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(checkboxes[1]);
    act(() => { menu?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(container.querySelector("[role='menu']")).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("hides a state from both the pinned cards and the tree, flags it, and persists it", async () => {
    await renderSidebar();
    act(() => trigger()?.click());
    act(() => option("sidebar.stateRunning")?.click());

    expect(option("sidebar.stateRunning")?.getAttribute("aria-checked")).toBe("false");
    expect(cards()).toEqual(["Idle chat"]);
    expect(treeRows()).toEqual(["Idle chat", "Offline chat", "Lost chat"]);
    expect(trigger()?.getAttribute("aria-label")).toBe("sidebar.filter.labelActive");
    expect(trigger()?.classList.contains("th-sidebar-filter-trigger--active")).toBe(true);
    expect(container.querySelector(".th-sidebar-filter-badge")).not.toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    await renderSidebar();

    expect(cards()).toEqual(["Idle chat"]);
    expect(treeRows()).toEqual(["Idle chat", "Offline chat", "Lost chat"]);
  });

  it("drops the Sessions heading with its last visible card", async () => {
    await renderSidebar();
    expect(container.querySelector(".th-sidebar-live .th-sidebar-section-heading h2")?.textContent).toBe("sidebar.sessions");

    act(() => trigger()?.click());
    act(() => option("sidebar.stateRunning")?.click());
    act(() => option("sidebar.stateIdle")?.click());

    expect(container.querySelector(".th-sidebar-live")).toBeNull();
    expect(treeRows()).toEqual(["Offline chat", "Lost chat"]);
  });

  it("hides dangling rows through the Missing original option", async () => {
    await renderSidebar();
    act(() => trigger()?.click());
    act(() => option("sidebar.tm.missingOriginal")?.click());

    expect(treeRows()).toEqual(["Running chat", "Idle chat", "Offline chat"]);
  });

  it("combines with search and keeps an emptied workspace row with a no-match message", async () => {
    await renderSidebar();
    act(() => trigger()?.click());
    act(() => option("sidebar.stateOffline")?.click());
    const search = container.querySelector<HTMLInputElement>("[data-sidebar-search]");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;

    act(() => {
      setValue?.call(search, "chat");
      search?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(treeRows()).toEqual(["Running chat", "Idle chat"]);
    expect(container.querySelector(".th-tree-empty")).toBeNull();

    act(() => {
      setValue?.call(search, "offline");
      search?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(treeRows()).toEqual([]);
    expect(container.querySelector(".th-tree-workspace-activation")?.getAttribute("aria-label")).toBe("Workspace");
    expect(container.querySelector(".th-tree-empty")?.textContent).toBe("sidebar.filter.noMatch");
  });

  it("restores every session with Show all", async () => {
    await renderSidebar();
    act(() => trigger()?.click());
    act(() => option("sidebar.stateRunning")?.click());
    act(() => option("sidebar.stateOffline")?.click());

    act(() => option("sidebar.filter.showAll")?.click());

    expect(treeRows()).toEqual(["Running chat", "Idle chat", "Offline chat", "Lost chat"]);
    expect(cards()).toEqual(["Running chat", "Idle chat"]);
    expect(trigger()?.getAttribute("aria-label")).toBe("sidebar.filter.label");
    expect(JSON.parse(window.localStorage.getItem("th-session-filter") ?? "null"))
      .toEqual({ running: true, idle: true, offline: true, missingOriginal: true });
  });
});

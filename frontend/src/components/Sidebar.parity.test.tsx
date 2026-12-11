import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import type { Workspace } from "../features/workspace/workspace";
import { requireElement } from "../features/split/chatPaneTestHarness";

vi.mock("../lib/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("../features/workspace/useSidebarLiveState", () => ({
  MEMBERSHIP_MAX_RETRIES: 5, MEMBERSHIP_RETRY_DELAY_MS: 2000,
  useSidebarLiveState: () => ({
    activeSessions: new Set(["chat"]), runningCounts: new Map([["chat", 1]]), totalRunningCount: 1,
    aggregateSessionIds: new Map(), liveSummaries: [{ id: "chat", title: "Alpha chat", runningCount: 1, doneCount: 0, dagDone: 0, dagTotal: 0, dagRunning: 0, lastLine: null, taskSideOversized: false, dagSideOversized: false, task: { tasks: [
      { task_id: "child", name: "Investigation", category: "deep", status: "running", created_at: "2026-12-01T00:00:00Z" },
    ] } }],
  }),
}));

describe("issue 60 sidebar parity", () => {
  let root: Root;
  let container: HTMLDivElement;
  const create = vi.fn();
  const workspace: Workspace = { id: "ws", name: "Workspace", path: "/work", role: "owner", chats: [{ id: "chat", name: "Alpha chat", provider: "omo" }] };
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container); create.mockClear();
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
  function render(ws = workspace): void {
    act(() => root.render(<Sidebar collapsed={false} onToggleCollapse={() => undefined} workspaces={[ws]}
      activeTerminalId="chat" placedSessions={new Set()} liveSessions={new Set(["chat"])} expanded={new Set(["ws"])}
      sessionLists={new Map([["ws", [
        { id: "chat", name: "Alpha chat", source: "stored", recencyMs: 0 },
        { id: "other", name: "Beta chat", source: "stored", recencyMs: 0 },
      ]]])} sessionPages={new Map()} onToggleExpanded={() => undefined} onLoadMoreSessions={() => undefined}
      onSelectTerminal={() => undefined} onOpenSession={async () => undefined} onAddWorkspace={() => undefined}
      onAddTerminal={create} onDeleteWorkspace={() => undefined} onDeleteTerminal={() => undefined}
      onRenameWorkspace={async () => undefined} onRenameTerminal={async () => undefined} onLogout={() => undefined} notify={() => undefined} />));
  }
  it("creates in the active writable workspace", () => {
    // Given a writable active workspace.
    render();
    // When New session is activated.
    act(() => requireElement(container.querySelector<HTMLButtonElement>("[data-sidebar-new]"), "new session").click());
    // Then the existing creation flow receives that workspace.
    expect(create).toHaveBeenCalledExactlyOnceWith(workspace);
  });
  it("does not offer creation to a follower", () => {
    // Given the active workspace is read-only.
    render({ ...workspace, role: "follower" });
    // When the new-session control is rendered.
    const button = container.querySelector<HTMLButtonElement>("[data-sidebar-new]");
    // Then permission semantics disable it.
    expect(button?.disabled).toBe(true);
  });
  it("filters the existing inventory without changing row identity", () => {
    // Given two existing sessions.
    render();
    const search = requireElement(container.querySelector<HTMLInputElement>("[data-sidebar-search]"), "search");
    // When the user types a distinguishing search term.
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, "Beta");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Then only the matching existing session remains.
    expect([...container.querySelectorAll(".th-tree-session .th-tree-label")].map((label) => label.textContent)).toEqual(["Beta chat"]);
  });
  it("renders a visible status line and nested running agent", () => {
    // Given a live main session and a separately identified child task.
    render();
    // When the sidebar inventory renders.
    const child = container.querySelector('[data-sidebar-agent="child"]');
    // Then the two-line session and nested child remain distinct.
    expect(container.querySelector(".th-tree-session-meta--running")).not.toBeNull();
    expect(child).not.toBeNull();
    expect(child?.querySelector(".th-tree-agent-name")?.textContent).toBe("deep");
  });
});

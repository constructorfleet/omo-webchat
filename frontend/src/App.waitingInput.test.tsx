import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { apiJson } from "./lib/api";
import { connectChat } from "./lib/chatWs";
import type { ChatHandlers } from "./lib/chatWs";

const waiting = vi.hoisted(() => ({
  checkAuth: vi.fn(),
  assignSession: vi.fn(),
  focusPane: vi.fn(),
  placed: new Set<string>(),
  livePayload: { sessions: [] as readonly unknown[] },
  workspace: {
    id: "ws-1", name: "Workspace", path: "/work",
    chats: [{ id: "wait-1", name: "Waiting chat", provider: "omo" as const }],
  },
}));

vi.mock("./features/auth/auth", () => ({
  checkAuth: waiting.checkAuth,
  logout: vi.fn(async () => undefined),
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    apiJson: vi.fn(async (path: string) => {
      if (path === "/api/sessions/live") return waiting.livePayload;
      return [];
    }),
  };
});

vi.mock("./lib/chatWs", () => ({ connectChat: vi.fn() }));
vi.mock("./features/terminal/terminal", () => ({ createTerminal: vi.fn() }));
vi.mock("./lib/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("./features/split/paneTree", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./features/split/paneTree")>();
  return { ...actual, findLeaf: vi.fn(() => null) };
});
vi.mock("./features/split/ChatPane", () => ({ ChatPane: () => <div data-testid="chat-pane" /> }));
vi.mock("./components/Sidebar", () => ({
  MOBILE_QUERY: "(max-width: 768px)",
  Sidebar: () => <aside data-testid="sidebar" />,
}));
vi.mock("./features/workspace/WorkspaceWizard", () => ({ WorkspaceWizard: () => null }));
vi.mock("./components/NewChatDialog", () => ({ NewChatDialog: () => null }));
vi.mock("./features/workspace/useProviderDiscovery", () => ({
  useProviderDiscovery: () => ({
    discovery: {
      status: "loaded" as const,
      providers: [{ id: "omo" as const, label: "omo", binary: "omo", available: true }],
    },
    retry: vi.fn(),
  }),
}));
vi.mock("./features/split/useLayout", () => ({
  useLayout: () => ({
    root: { kind: "leaf" as const, id: "pane-1", sessionId: null },
    focusedPaneId: "pane-1",
    placed: waiting.placed,
    focusSession: () => false,
    assignSession: waiting.assignSession,
    focusPane: waiting.focusPane,
    split: vi.fn(),
    closePane: vi.fn(),
    changeRatio: vi.fn(),
    hasPane: () => true,
    unplaceSession: vi.fn(),
  }),
}));
vi.mock("./features/workspace/useWorkspaces", () => ({
  useWorkspaces: () => ({
    workspaces: [waiting.workspace],
    setWorkspaces: vi.fn(),
    expanded: new Set(["ws-1"]),
    setExpanded: vi.fn(),
    sessions: new Map(),
    sessionLists: new Map([["ws-1", [{ id: "wait-1", name: "Waiting chat", source: "stored", recencyMs: 1 }]]]),
    sessionPages: new Map([["ws-1", { ready: true, loading: false, hasMore: false, nextCursor: "" }]]),
    load: () => undefined,
    addCreatedSession: () => undefined,
    loadMoreSessions: async () => undefined,
    ensureSessionsLoaded: () => undefined,
    markSessionUsed: () => undefined,
    toggleExpanded: () => undefined,
    handleDeleteWorkspace: async () => undefined,
    handleDeleteTerminal: async () => undefined,
    handleRenameWorkspace: async () => undefined,
    handleRenameTerminal: async () => undefined,
    handleChatName: () => undefined,
    requestDiscovery: () => undefined,
  }),
}));

describe("App waiting-for-input toast", () => {
  let container: HTMLDivElement;
  let root: Root;
  let handlers: ChatHandlers | undefined;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.clearAllMocks();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }));
    window.localStorage.setItem("th-lang", "en");
    waiting.checkAuth.mockResolvedValue({
      userId: "local",
      displayName: "Local admin",
      admin: true,
      mode: "password",
    });
    waiting.placed = new Set<string>(["other"]);
    waiting.livePayload = {
      sessions: [{ id: "wait-1", title: "Refactor auth", active: true, waiting_for_input: true, running: { agents: 0 } }],
    };
    handlers = undefined;
    vi.mocked(connectChat).mockImplementation((h) => {
      handlers = h;
      return { send: () => true, close: () => undefined };
    });
    vi.mocked(apiJson).mockImplementation(async (path: string) => {
      if (path === "/api/sessions/live") return waiting.livePayload;
      return [];
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows the toast when viewing another session and navigates to answer", async () => {
    await act(async () => root.render(<App />));

    const toast = container.querySelector(".th-toast--waiting");
    expect(toast).not.toBeNull();
    expect(toast!.textContent).toContain("Refactor auth");

    act(() => {
      toast!.querySelector<HTMLButtonElement>(".th-toast-action")!.click();
    });
    expect(waiting.assignSession).toHaveBeenCalledWith("pane-1", "wait-1");
  });

  it("hides the toast when the waiting session is already in view", async () => {
    waiting.placed = new Set<string>(["wait-1"]);
    await act(async () => root.render(<App />));

    expect(container.querySelector(".th-toast--waiting")).toBeNull();
  });

  it("removes the toast when a pushed revision resolves the ask", async () => {
    await act(async () => root.render(<App />));
    expect(container.querySelector(".th-toast--waiting")).not.toBeNull();

    act(() => handlers?.onFrame({
      type: "sessions.activity", sessionId: "wait-1", durableSessionId: "wait-1",
      overflow: false, active: true, waiting_for_input: false, last_activity_ms: 200,
      running: { agents: 0 },
    }));

    expect(container.querySelector(".th-toast--waiting")).toBeNull();
  });
});

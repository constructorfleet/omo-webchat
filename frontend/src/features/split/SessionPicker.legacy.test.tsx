import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { I18nContext } from "../../i18n";
import type { I18nValue } from "../../i18n";
import { SessionPicker } from "./SessionPicker";
import type { SessionPickerProps } from "./SessionPicker";
import { continueLegacyWorkspaceSession } from "../workspace/workspace";
import type { Workspace } from "../workspace/workspace";

const i18n = {
  lang: "en",
  setLang: () => undefined,
  font: "system",
  setFont: () => undefined,
  fontSize: 13,
  setFontSize: () => undefined,
  t: (key: string) => key,
} as I18nValue;

const workspace: Workspace = { id: "ws-legacy", name: "Legacy workspace", path: "/legacy", chats: [], role: "owner" };

function makeProps(overrides: Partial<SessionPickerProps> = {}): SessionPickerProps {
  return {
    workspaces: [workspace],
    sessionLists: new Map(),
    sessionPages: new Map([[workspace.id, { ready: true, loading: false, hasMore: false, nextCursor: "", error: false }]]),
    onEnsureSessions: () => undefined,
    onLoadMoreSessions: async () => undefined,
    onOpenSession: async () => "opened",
    onContinueLegacy: async () => undefined,
    onNewChat: () => undefined,
    ...overrides,
  };
}

describe("SessionPicker legacy continuation", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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

  it("offers explicit private and shared continuation for current-user legacy candidates", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      text: async () => JSON.stringify({ items: [{ id: "durable-legacy", name: "Old conversation", recencyMs: 7 }] }),
    } as Response)));
    const onContinueLegacy = vi.fn(async () => undefined);
    act(() => root.render(
      <I18nContext.Provider value={i18n}>
        <SessionPicker {...makeProps({ onContinueLegacy })} />
      </I18nContext.Provider>,
    ));
    const showLegacy = [...container.querySelectorAll("button")].find(button => button.textContent === "split.legacySessions");
    if (!showLegacy) throw new Error("expected legacy session catalog toggle");
    act(() => { showLegacy.click(); });
    await act(async () => { await Promise.resolve(); });

    expect(container.textContent).toContain("Old conversation");
    const shared = [...container.querySelectorAll("button")].find(button => button.textContent === "split.continueShared");
    if (!shared) throw new Error("expected explicit shared continuation action");
    await act(async () => { shared.click(); });

    expect(onContinueLegacy).toHaveBeenCalledWith(workspace, "durable-legacy", "Old conversation", "shared");
  });

  it("explains the multi-user prerequisite when legacy discovery is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      code: "requires_multi_user",
      error: "Legacy session selection across identities requires --multi-user.",
    }), { status: 409, headers: { "Content-Type": "application/json" } })));
    act(() => root.render(
      <I18nContext.Provider value={i18n}>
        <SessionPicker {...makeProps()} />
      </I18nContext.Provider>,
    ));
    const showLegacy = [...container.querySelectorAll("button")].find(button => button.textContent === "split.legacySessions");
    if (!showLegacy) throw new Error("expected legacy session catalog toggle");
    act(() => { showLegacy.click(); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("split.legacyRequiresMultiUser");
    expect(alert?.textContent).not.toContain("split.legacyError");
    expect([...container.querySelectorAll("button")].some(button => button.textContent === "common.retry")).toBe(false);
  });

  it("keeps unknown catalog failures generic and retryable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("offline");
    }));
    act(() => root.render(
      <I18nContext.Provider value={i18n}>
        <SessionPicker {...makeProps()} />
      </I18nContext.Provider>,
    ));
    const showLegacy = [...container.querySelectorAll("button")].find(button => button.textContent === "split.legacySessions");
    if (!showLegacy) throw new Error("expected legacy session catalog toggle");
    act(() => { showLegacy.click(); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("split.legacyError");
    expect([...container.querySelectorAll("button")].some(button => button.textContent === "common.retry")).toBe(true);
  });

  it("offers continuation actions for stored unclassified rows using the durable session ID", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      text: async () => JSON.stringify({ items: [] }),
    } as Response)));
    const onContinueLegacy = vi.fn(async () => undefined);
    const row = {
      id: "chat-unclassified",
      name: "Stored legacy chat",
      source: "stored" as const,
      recencyMs: 10,
      durableSessionID: "durable-original",
    };
    act(() => root.render(
      <I18nContext.Provider value={i18n}>
        <SessionPicker {...makeProps({ sessionLists: new Map([[workspace.id, [row]]]), onContinueLegacy })} />
      </I18nContext.Provider>,
    ));
    await act(async () => { await Promise.resolve(); });
    const privately = [...container.querySelectorAll("button")].find(button => button.textContent === "split.continuePrivately");
    if (!privately) throw new Error("expected explicit private continuation action");
    await act(async () => { privately.click(); });

    expect(onContinueLegacy).toHaveBeenCalledWith(workspace, "durable-original", "Stored legacy chat", "isolated");
  });

  it("explains the multi-user prerequisite when a stored row cannot continue", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      code: "requires_multi_user",
      error: "Legacy session selection across identities requires --multi-user.",
    }), { status: 409, headers: { "Content-Type": "application/json" } })));
    const row = {
      id: "chat-unclassified",
      name: "Stored legacy chat",
      source: "stored" as const,
      recencyMs: 10,
      durableSessionID: "durable-original",
    };
    act(() => root.render(
      <I18nContext.Provider value={i18n}>
        <SessionPicker {...makeProps({
          sessionLists: new Map([[workspace.id, [row]]]),
          onContinueLegacy: async (ws, sessionId, name, mode) => {
            await continueLegacyWorkspaceSession(ws.id, sessionId, name, mode);
          },
        })} />
      </I18nContext.Provider>,
    ));
    const privately = [...container.querySelectorAll("button")].find(button => button.textContent === "split.continuePrivately");
    if (!privately) throw new Error("expected private continuation action");
    await act(async () => { privately.click(); await Promise.resolve(); await Promise.resolve(); });

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("split.legacyRequiresMultiUser");
    expect([...container.querySelectorAll("button")].some(button => button.textContent === "common.retry")).toBe(false);
  });

  it.each([
    { mode: "isolated" as const, endpoint: "adopt" },
    { mode: "shared" as const, endpoint: "open" },
  ])("posts the explicit $mode choice to the matching continuation endpoint", async ({ mode, endpoint }) => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      text: async () => JSON.stringify({ id: "chat-continued", name: "Old session", provider: "omo", mode, cwd: "/runtime" }),
    } as Response));
    vi.stubGlobal("fetch", fetchMock);

    await continueLegacyWorkspaceSession("ws/id", "durable-old", "Old session", mode);

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/ws%2Fid/sessions/${endpoint}`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ id: "durable-old", name: "Old session", mode }),
      }),
    );
  });
});

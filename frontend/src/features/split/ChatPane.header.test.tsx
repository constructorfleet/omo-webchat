import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatServerFrame } from "../../lib/chatWs";
import { chatSession, renderChatPane, requireElement } from "./chatPaneTestHarness";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("innerWidth", 1280);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const todoFrame = (done: number, total: number): ChatServerFrame => ({
  type: "chat.todo",
  sessionId: chatSession.id,
  durableSessionId: "durable-a",
  bindingId: "binding-a",
  requestGeneration: 1,
  status: "ready",
  source: { kind: "custom", leafId: "leaf", entryId: "entry-1", entryIndex: 1 },
  phases: [{
    name: "Work",
    tasks: Array.from({ length: total }, (_, index) => ({
      content: `item ${index}`,
      status: index < done ? "completed" as const : "pending" as const,
    })),
  }],
});

describe("pane header anatomy (issue #60 board S)", () => {
  it("renders the breadcrumb from the workspace name and the session name", () => {
    renderChatPane(root, { ...chatSession, wsName: "omo-webchat" });
    const crumbs = requireElement(container.querySelector(".th-termhead-crumbs"), "breadcrumb");
    expect(crumbs.querySelector(".th-termhead-crumb")?.textContent).toBe("omo-webchat");
    expect(crumbs.querySelector(".th-termhead-name")?.textContent).toBe(chatSession.name);
  });

  it("falls back to the cwd basename when the session carries no workspace name", () => {
    renderChatPane(root, { ...chatSession, cwd: "/srv/projects/alpha" });
    expect(container.querySelector(".th-termhead-crumb")?.textContent).toBe("alpha");
  });

  it("exposes the engine state as a chip that follows the socket", () => {
    const { deliver } = renderChatPane(root);
    const chip = requireElement(container.querySelector<HTMLElement>(".th-termhead-engine"), "engine chip");
    expect(chip.dataset["engineState"]).toBe("connected");
    act(() => deliver({ type: "ready", sessionId: chatSession.id, piSessionId: "p", bindingId: "b", resumed: false }));
    expect(chip.dataset["engineState"]).toBe("connected");
    expect(chip.querySelector(".th-termhead-engine-label")).toBeNull();
  });

  it("drops the provider label from the header", () => {
    renderChatPane(root);
    expect(container.querySelector(".th-termhead")?.textContent).not.toContain(chatSession.provider);
  });

  it("opens the shared project files dialog from the Files header action", () => {
    const onOpenProjectFiles = vi.fn();
    renderChatPane(root, chatSession, { kind: "options", onOpenProjectFiles });
    act(() => requireElement(
      container.querySelector<HTMLButtonElement>(".th-files-toggle"),
      "files action",
    ).click());
    expect(onOpenProjectFiles).toHaveBeenCalledTimes(1);
  });

  it("hides the info action while the Run panel is open and restores it, with to-do progress, once closed", () => {
    const { deliver } = renderChatPane(root);
    act(() => deliver({ type: "ready", sessionId: chatSession.id, piSessionId: "durable-a", bindingId: "binding-a", resumed: false }));
    const files = requireElement(container.querySelector<HTMLButtonElement>(".th-files-toggle"), "files action");
    expect(files.getAttribute("aria-label")).not.toBe("");
    expect(container.querySelector("[data-run-sidebar]")).not.toBeNull();
    expect(container.querySelector("[data-run-toggle]")).toBeNull();

    act(() => requireElement(container.querySelector<HTMLButtonElement>("[data-run-close]"), "run close").click());
    expect(container.querySelector("[data-run-sidebar]")).toBeNull();
    const run = requireElement(container.querySelector<HTMLButtonElement>("[data-run-toggle]"), "run action");
    expect(run.querySelector("[data-run-toggle-badge]")).toBeNull();
    act(() => deliver(todoFrame(1, 8)));
    expect(run.querySelector("[data-run-toggle-badge]")?.textContent).toBe("1/8");

    act(() => run.click());
    expect(container.querySelector("[data-run-sidebar]")).not.toBeNull();
    expect(container.querySelector("[data-run-toggle]")).toBeNull();
  });

  it("keeps the Run region a sibling below the header so the header actions stay in the pane header", () => {
    const { deliver } = renderChatPane(root);
    act(() => deliver({ type: "ready", sessionId: chatSession.id, piSessionId: "durable-a", bindingId: "binding-a", resumed: false }));
    act(() => deliver(todoFrame(1, 2)));
    const header = requireElement(container.querySelector<HTMLElement>(".th-termhead"), "header");
    const run = requireElement(container.querySelector<HTMLElement>("[data-run-sidebar]"), "run region");
    expect(header.contains(run)).toBe(false);
    expect(run.contains(header)).toBe(false);
    expect(header.compareDocumentPosition(run) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const selector of [".th-files-toggle", ".th-termhead-more"]) {
      expect(header.querySelector(selector), selector).not.toBeNull();
    }
  });

  it("parks resync, disconnect and turn display behind a closed More menu and opens it on demand", () => {
    renderChatPane(root);
    const more = requireElement(container.querySelector<HTMLButtonElement>(".th-termhead-more"), "more trigger");
    const menu = requireElement(container.querySelector<HTMLElement>(".th-termhead-menu"), "more menu");
    expect(menu.hidden).toBe(true);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    for (const selector of [".th-chat-resync-btn", ".th-disconnect-btn", ".th-turn-display-toggle"]) {
      expect(menu.querySelector(`[role="menuitem"]${selector}`), selector).not.toBeNull();
    }
    act(() => more.click());
    expect(menu.hidden).toBe(false);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(menu.hidden).toBe(true);
  });

  it("returns from an agent-scoped Run pane through the This chat option", () => {
    const { deliver } = renderChatPane(root);
    act(() => deliver({
      type: "ready",
      sessionId: chatSession.id,
      piSessionId: "durable-a",
      bindingId: "binding-a",
      resumed: false,
    }));
    act(() => deliver({
      type: "extensionEvent",
      sessionId: chatSession.id,
      name: "omo.task.updated",
      data: {
        parent_session_id: "durable-a",
        tasks: [{
          task_id: "task-a",
          name: "Inspect parity",
          status: "running",
          category: "deep-low",
          updated_at: "2026-12-11T10:00:00Z",
        }],
      },
    }));
    act(() => requireElement(
      container.querySelector<HTMLButtonElement>("[data-run-scope-trigger]"),
      "scope trigger",
    ).click());
    act(() => requireElement(
      container.querySelector<HTMLButtonElement>('[data-run-scope-option="task-a"]'),
      "agent scope",
    ).click());
    expect(container.querySelector('[data-subagent-task="task-a"]')).not.toBeNull();
    act(() => requireElement(
      container.querySelector<HTMLButtonElement>("[data-run-scope-trigger]"),
      "scope trigger",
    ).click());
    act(() => requireElement(
      container.querySelector<HTMLButtonElement>('[data-run-scope-option="chat"]'),
      "This chat scope",
    ).click());
    expect(container.querySelector("[data-subagent-task]")).toBeNull();

    act(() => requireElement(
      container.querySelector<HTMLButtonElement>("[data-run-scope-trigger]"),
      "scope trigger",
    ).click());
    act(() => requireElement(
      container.querySelector<HTMLButtonElement>('[data-run-scope-option="task-a"]'),
      "agent scope",
    ).click());
    expect(container.querySelector("[data-subagent-close]")).not.toBeNull();
    act(() => requireElement(container.querySelector<HTMLButtonElement>("[data-subagent-close]"), "subagent close").click());
    expect(container.querySelector("[data-subagent-task]")).toBeNull();
    expect(container.querySelector("[data-subagent-close]")).toBeNull();
  });
});

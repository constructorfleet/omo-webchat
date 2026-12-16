import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { completeModalExits } from "./modalExitTestSupport";
import { SessionTree } from "./SessionTree";
import type { Workspace } from "../features/workspace/workspace";
import { NewChatDialog } from "./NewChatDialog";
import { useConfirm } from "./ConfirmDialog";
import { useT } from "../i18n";

const sessionTreeStyles = readFileSync("src/styles/session-tree.css", "utf8");

const workspaceOne: Workspace = {
  id: "ws-1",
  name: "One",
  path: "/one",
  chats: [{ id: "tm-alpha", name: "Alpha", provider: "omo" }],
};

const workspaceTwo: Workspace = {
  id: "ws-2",
  name: "Two",
  path: "/two",
  chats: [{ id: "tm-beta", name: "Beta", provider: "omo" }],
};

const sessionsOne = [{ id: "tm-alpha", name: "Alpha", source: "stored" as const, recencyMs: 1 }];
const sessionsTwo = [{ id: "tm-beta", name: "Beta", source: "stored" as const, recencyMs: 1 }];

// PR #202 review r2 required change 1: the workspace More actions popup is a
// disclosure, not a menu. jsdom performs no native button key activation, so
// `activate` dispatches the Enter/Space key sequence and then the click a
// browser synthesizes from it; the component's own contract is the click.
const pressKey = (element: Element, key: string): void => {
  element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  element.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
};

const activate = (element: Element, key: "Enter" | " " = "Enter"): void => {
  pressKey(element, key);
  if (element instanceof HTMLButtonElement) element.click();
};

describe("SessionTree workspace overflow menu", () => {
  let container: HTMLDivElement;
  let root: Root;
  let onAddTerminal: ReturnType<typeof vi.fn<(ws: Workspace) => void>>;
  let onDeleteWorkspace: ReturnType<typeof vi.fn<(ws: Workspace) => void>>;
  let onRenameWorkspace: ReturnType<typeof vi.fn<(ws: Workspace, name: string) => Promise<void>>>;
  let style: HTMLStyleElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    style = document.createElement("style");
    style.textContent = sessionTreeStyles;
    document.head.appendChild(style);
    onAddTerminal = vi.fn();
    onDeleteWorkspace = vi.fn();
    onRenameWorkspace = vi.fn(async () => undefined);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    function OverflowHarness() {
      const { t } = useT();
      const [chatOpen, setChatOpen] = useState(false);
      const { confirm, dialog } = useConfirm(t);
      return (
        <>
          <aside className="th-sidebar">
            <SessionTree
              workspaces={[workspaceOne, workspaceTwo]}
              touchActions
              activeTerminalId={null}
              liveSessions={new Set()}
              expanded={new Set(["ws-1", "ws-2"])}
              sessionLists={
                new Map([
                  ["ws-1", sessionsOne],
                  ["ws-2", sessionsTwo],
                ])
              }
              sessionPages={new Map()}
              onToggle={() => undefined}
              onLoadMoreSessions={() => undefined}
              onSelect={() => undefined}
              onAddTerminal={(ws) => {
                onAddTerminal(ws);
                setChatOpen(true);
              }}
              onDeleteWorkspace={(ws) => {
                onDeleteWorkspace(ws);
                void confirm({
                  title: t("sidebar.ws.delete"),
                  message: t("sidebar.confirmDeleteWs", { name: ws.name }),
                  danger: true,
                });
              }}
              onDeleteTerminal={() => undefined}
              onRenameWorkspace={onRenameWorkspace}
              onRenameTerminal={async () => undefined}
              notify={() => undefined}
            />
          </aside>
          <main className="th-main">
            <section className="th-pane--focused"><div className="th-chat-input"><textarea /></div></section>
          </main>
          <NewChatDialog
            open={chatOpen}
            providerDiscovery={{ status: "loading" }}
            authMode="password"
            onRetryProviders={() => undefined}
            onClose={() => setChatOpen(false)}
            onCreate={() => undefined}
          />
          {dialog}
        </>
      );
    }
    act(() => {
      root.render(<OverflowHarness />);
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    style.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const triggerOf = (wsId: string): HTMLButtonElement => {
    const trigger = container.querySelector<HTMLButtonElement>(`button[aria-controls="th-tree-overflow-${wsId}"]`);
    expect(trigger, `trigger for ${wsId}`).not.toBeNull();
    return trigger!;
  };
  const popups = (): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(".th-tree-overflow"));
  const popupOf = (wsId: string): HTMLElement | null => container.querySelector<HTMLElement>(`#th-tree-overflow-${wsId}`);
  const actionButtons = (popup: HTMLElement): HTMLButtonElement[] =>
    Array.from(popup.querySelectorAll<HTMLButtonElement>("button"));

  it("exposes the trigger as a menu button with expanded state and controls", () => {
    const trigger = triggerOf("ws-1");
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-controls")).toBe("th-tree-overflow-ws-1");
    expect(popups()).toHaveLength(0);
  });

  it("offers storage from the owner workspace action menu", () => {
    act(() => triggerOf("ws-1").click());
    expect(actionButtons(popupOf("ws-1")!).map((button) => button.textContent))
      .toContain("sidebar.ws.storage");
  });

  it.each(["Enter", " "] as const)("opens from the trigger on %s and labels the menu", (key) => {
    const trigger = triggerOf("ws-1");
    act(() => {
      trigger.focus();
      activate(trigger, key);
    });

    expect(popups(), `popup after ${key === " " ? "Space" : key}`).toHaveLength(1);
    const popup = popupOf("ws-1");
    expect(popup, "popup wired via aria-controls").not.toBeNull();
    expect(popup!.getAttribute("role")).toBe("menu");
    expect(popup!.getAttribute("aria-label")).toBe("sidebar.ws.moreActions");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(actionButtons(popup!)[0]);

    act(() => pressKey(document.activeElement!, "Escape"));
    expect(popups()).toHaveLength(0);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps menu actions in DOM order and in the menu's natural Tab order", () => {
    act(() => triggerOf("ws-1").click());
    const popup = popupOf("ws-1")!;
    const buttons = actionButtons(popup);
    expect(buttons.map((button) => button.textContent)).toEqual([
      "sidebar.ws.share",
      "sidebar.ws.storage",
      "sidebar.ws.rename",
      "omoConfig.projectMenu",
      "sidebar.ws.tooling",
      "sidebar.ws.delete",
    ]);

    // DOM order is Tab order: trigger, then the actions, then the next
    // workspace's controls. jsdom has no layout, so assert the order
    // directly instead of simulating Tab presses.
    const focusables = Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
    const order = [
      triggerOf("ws-1"),
      ...buttons,
      triggerOf("ws-2"),
    ].map((element) => focusables.indexOf(element));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const button of buttons) {
      act(() => button.focus());
      expect(document.activeElement).toBe(button);
    }
  });

  it("sizes the popup to fit the longest project action", () => {
    act(() => triggerOf("ws-1").click());
    const popup = popupOf("ws-1");
    if (popup === null) throw new Error("expected the open project action menu");
    const deleteAction = actionButtons(popup).find(
      (button) => button.textContent === "sidebar.ws.delete",
    );
    const deleteActionStyle = deleteAction === undefined ? undefined : getComputedStyle(deleteAction);

    expect(deleteAction?.textContent).toBe("sidebar.ws.delete");
    expect(getComputedStyle(popup).width).toBe("max-content");
    expect(getComputedStyle(popup).maxWidth).toBe(
      "calc(100vw - var(--th-space-4) - var(--th-space-4))",
    );
    expect(deleteActionStyle?.whiteSpace).toBe("normal");
    expect(deleteActionStyle?.overflowWrap).toBe("anywhere");
  });

  it("moves keyboard focus through menu items with arrow, Home, and End keys", () => {
    const trigger = triggerOf("ws-1");
    act(() => trigger.click());
    const items = actionButtons(popupOf("ws-1")!);
    expect(document.activeElement).toBe(items[0]);

    act(() => pressKey(document.activeElement!, "ArrowDown"));
    expect(document.activeElement).toBe(items[1]);
    act(() => pressKey(document.activeElement!, "End"));
    expect(document.activeElement).toBe(items.at(-1));
    act(() => pressKey(document.activeElement!, "Home"));
    expect(document.activeElement).toBe(items[0]);
    act(() => pressKey(document.activeElement!, "ArrowUp"));
    expect(document.activeElement).toBe(items.at(-1));
  });

  it("wraps unbroken action labels without changing their accessible names", () => {
    act(() => triggerOf("ws-1").click());
    const buttons = actionButtons(popupOf("ws-1")!);
    const actionLabels = buttons.map((button) => button.textContent ?? "");
    const stressText = "Unbrokencontentstresstoken".repeat(80);

    for (const [index, button] of buttons.entries()) {
      button.append(document.createTextNode(stressText));

      expect(button.textContent).toBe(`${actionLabels[index] ?? ""}${stressText}`);
      expect(getComputedStyle(button).whiteSpace).toBe("normal");
      expect(getComputedStyle(button).overflowWrap).toBe("anywhere");
    }
  });

  it.each(["sidebar.ws.rename", "sidebar.ws.share", "sidebar.ws.delete"])(
    "Escape from %s closes and returns focus to that workspace's trigger, never body",
    (actionLabel) => {
      const trigger = triggerOf("ws-2");
      act(() => trigger.click());
      const popup = popupOf("ws-2")!;
      const action = actionButtons(popup).find((button) => button.textContent === actionLabel)!;
      act(() => action.focus());
      expect(document.activeElement).toBe(action);

      act(() => pressKey(action, "Escape"));

      expect(popups()).toHaveLength(0);
      expect(document.activeElement).toBe(trigger);
      expect(document.activeElement).not.toBe(document.body);
    },
  );

  it("closes on Escape from the trigger itself and keeps focus there", () => {
    const trigger = triggerOf("ws-1");
    act(() => {
      trigger.focus();
      trigger.click();
    });
    expect(popups()).toHaveLength(1);

    act(() => pressKey(trigger, "Escape"));

    expect(popups()).toHaveLength(0);
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on an outside press and preserves the outside target's focus", () => {
    const trigger = triggerOf("ws-1");
    act(() => {
      trigger.focus();
      trigger.click();
    });
    expect(popups()).toHaveLength(1);
    const outside = document.createElement("button");
    container.appendChild(outside);

    act(() => {
      outside.focus();
      outside.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
    });

    expect(popups()).toHaveLength(0);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it("keeps exactly one popup across rapid toggling and workspace switches", () => {
    const triggerOne = triggerOf("ws-1");
    const triggerTwo = triggerOf("ws-2");

    act(() => triggerOne.click());
    expect(popups()).toHaveLength(1);
    expect(popupOf("ws-1")).not.toBeNull();

    act(() => triggerOne.click());
    expect(popups()).toHaveLength(0);

    act(() => triggerOne.click());
    expect(popups()).toHaveLength(1);

    act(() => triggerTwo.click());
    expect(popups()).toHaveLength(1);
    expect(popupOf("ws-1")).toBeNull();
    expect(popupOf("ws-2")).not.toBeNull();

    act(() => triggerTwo.click());
    expect(popups()).toHaveLength(0);
  });

  it("starts the rename flow focused and commits through the existing input contract", () => {
    act(() => triggerOf("ws-1").click());
    const popup = popupOf("ws-1")!;
    const rename = actionButtons(popup).find((button) => button.textContent === "sidebar.ws.rename")!;

    act(() => rename.click());
    expect(popups()).toHaveLength(0);
    const input = container.querySelector<HTMLInputElement>(".th-tree-rename");
    expect(input, "rename input from the existing flow").not.toBeNull();
    expect(document.activeElement).toBe(input);

    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Renamed one");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => pressKey(input!, "Enter"));
    expect(onRenameWorkspace).toHaveBeenCalledWith(workspaceOne, "Renamed one");
    expect(container.querySelector(".th-tree-rename")).toBeNull();
  });

  it("cancelling the rename flow keeps its existing dismissal behavior", () => {
    const trigger = triggerOf("ws-2");
    act(() => trigger.click());
    const popup = popupOf("ws-2")!;
    const rename = actionButtons(popup).find((button) => button.textContent === "sidebar.ws.rename")!;

    act(() => rename.click());
    const input = container.querySelector<HTMLInputElement>(".th-tree-rename");
    expect(input).not.toBeNull();
    expect(onRenameWorkspace).not.toHaveBeenCalled();

    act(() => pressKey(input!, "Escape"));
    expect(container.querySelector(".th-tree-rename")).toBeNull();
    expect(onRenameWorkspace).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("returns focus after an empty rename commit", () => {
    const trigger = triggerOf("ws-1");
    act(() => trigger.click());
    act(() => actionButtons(popupOf("ws-1")!).find((button) => button.textContent === "sidebar.ws.rename")?.click());
    const input = container.querySelector<HTMLInputElement>(".th-tree-rename")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => pressKey(input, "Enter"));
    expect(container.querySelector(".th-tree-rename")).toBeNull();
    expect(onRenameWorkspace).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });

  it("uses the composer fallback when the rename trigger becomes hidden", () => {
    act(() => triggerOf("ws-2").click());
    act(() => actionButtons(popupOf("ws-2")!).find((button) => button.textContent === "sidebar.ws.rename")?.click());
    const input = container.querySelector<HTMLInputElement>(".th-tree-rename")!;
    const composer = container.querySelector<HTMLTextAreaElement>(".th-pane--focused .th-chat-input textarea");
    container.querySelector<HTMLElement>(".th-sidebar")?.setAttribute("inert", "");
    act(() => pressKey(input, "Escape"));
    expect(container.querySelector(".th-tree-rename")).toBeNull();
    expect(document.activeElement).toBe(composer);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("keeps Add conversation directly available in the workspace row", () => {
    const trigger = triggerOf("ws-2");
    const add = Array.from(container.querySelectorAll<HTMLButtonElement>(".th-tree-workspace button[aria-label='sidebar.ws.addTerminal']"))[1]!;
    act(() => add.click());
    expect(popups()).toHaveLength(0);
    expect(onAddTerminal).toHaveBeenCalledWith(workspaceTwo);
    expect(document.activeElement).not.toBe(document.body);
    expect(trigger).toBeDefined();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("runs the delete flow from its action", () => {
    const trigger = triggerOf("ws-1");
    act(() => trigger.click());
    const popup = popupOf("ws-1")!;
    const del = actionButtons(popup).find((button) => button.textContent === "sidebar.ws.delete")!;

    act(() => del.click());
    expect(popups()).toHaveLength(0);
    expect(onDeleteWorkspace).toHaveBeenCalledWith(workspaceOne);
    expect(document.activeElement?.closest(".th-modal[role='dialog']")).not.toBeNull();
    act(() => document.querySelector<HTMLButtonElement>(".th-confirm-actions button")?.click());
    completeModalExits();
    expect(document.querySelector(".th-confirm")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("uses the modal fallback when add-chat cancellation finds its drawer hidden", () => {
    const composer = container.querySelector<HTMLTextAreaElement>(".th-pane--focused .th-chat-input textarea");
    const add = Array.from(container.querySelectorAll<HTMLButtonElement>(".th-tree-workspace button[aria-label='sidebar.ws.addTerminal']"))[1]!;
    act(() => add.click());
    expect(document.querySelector(".th-new-chat")).not.toBeNull();
    const sidebar = container.querySelector<HTMLElement>(".th-sidebar")!;
    sidebar.setAttribute("inert", "");
    sidebar.style.display = "none";
    act(() => document.querySelector<HTMLButtonElement>(".th-new-chat-actions button")?.click());
    completeModalExits();
    expect(document.querySelector(".th-new-chat")).toBeNull();
    expect(document.activeElement).toBe(composer);
    expect(document.activeElement).not.toBe(document.body);
  });
});

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../i18n";
import type { I18nValue } from "../i18n";
import { SessionTree } from "./SessionTree";
import type { Workspace, WorkspaceSession } from "../features/workspace/workspace";
import type { LiveSessionSummary } from "../features/workspace/useLiveSessionSummaries";

const i18n: I18nValue = {
  lang: "en",
  setLang: () => undefined,
  font: "system",
  setFont: () => undefined,
  fontSize: 13,
  setFontSize: () => undefined,
  t: (key, vars) => (vars ? `${key} ${Object.values(vars).join(" ")}` : key),
};

const workspace: Workspace = {
  id: "ws-1",
  name: "Workspace",
  path: "/work",
  chats: [
    { id: "tm-waiting", name: "Waiting chat", provider: "omo" },
    { id: "tm-idle", name: "Idle chat", provider: "omo" },
  ],
};

const sessions: readonly WorkspaceSession[] = [
  { id: "tm-waiting", name: "Waiting chat", source: "stored", recencyMs: 2 },
  { id: "tm-idle", name: "Idle chat", source: "stored", recencyMs: 1 },
];

function summary(id: string, waitingForInput: boolean): LiveSessionSummary {
  return {
    id,
    title: "",
    waitingForInput,
    runningCount: 0,
    doneCount: 0,
    dagDone: 0,
    dagTotal: 0,
    dagRunning: 0,
    lastLine: null,
    taskSideOversized: false,
    dagSideOversized: false,
  };
}

describe("SessionTree waiting-for-input rows", () => {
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
  });

  function renderTree(liveSummaries: readonly LiveSessionSummary[], activeTerminalId: string | null): void {
    act(() => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <SessionTree
            workspaces={[workspace]}
            liveSummaries={liveSummaries}
            liveSessions={new Set()}
            activeTerminalId={activeTerminalId}
            expanded={new Set(["ws-1"])}
            sessionLists={new Map([["ws-1", sessions]])}
            sessionPages={new Map()}
            onToggle={() => undefined}
            onLoadMoreSessions={() => undefined}
            onSelect={() => undefined}
            onAddTerminal={() => undefined}
            onDeleteWorkspace={() => undefined}
            onDeleteTerminal={() => undefined}
            onRenameWorkspace={async () => undefined}
            onRenameTerminal={async () => undefined}
            notify={() => undefined}
          />
        </I18nContext.Provider>,
      );
    });
  }

  function row(name: string): HTMLElement {
    const match = Array.from(container.querySelectorAll<HTMLElement>(".th-tree-node"))
      .find((item) => item.textContent?.includes(name));
    expect(match).toBeDefined();
    return match!;
  }

  it("flashes only the waiting session and exposes its accessible state", () => {
    renderTree([summary("tm-waiting", true), summary("tm-idle", false)], "tm-idle");

    const waiting = row("Waiting chat");
    expect(waiting.classList.contains("th-tree-node--waiting")).toBe(true);
    expect(waiting.querySelector(".th-tree-waiting")?.getAttribute("aria-label"))
      .toBe("sidebar.tm.waitingForInput");

    const idle = row("Idle chat");
    expect(idle.classList.contains("th-tree-node--waiting")).toBe(false);
    expect(idle.querySelector(".th-tree-waiting")).toBeNull();
  });

  it("keeps the warning tint visible when reduced motion is requested", () => {
    renderTree([summary("tm-waiting", true)], null);

    const css = readFileSync("src/styles/session-tree.css", "utf8");
    expect(css).toMatch(/\.th-tree-node--waiting\s*\{[^}]*animation:\s*th-tree-waiting-flash/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.th-tree-node--waiting\s*\{[^}]*background:\s*var\(--th-warning-bg\)/);
  });
});

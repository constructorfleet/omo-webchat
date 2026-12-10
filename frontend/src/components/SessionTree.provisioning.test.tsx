import { act } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../i18n";
import type { I18nValue } from "../i18n";
import type { Workspace } from "../features/workspace/workspace";
import { SessionTree } from "./SessionTree";

type TreeProps = ComponentProps<typeof SessionTree>;

const i18n: I18nValue = {
  lang: "en",
  setLang: () => undefined,
  font: "system",
  setFont: () => undefined,
  fontSize: 13,
  setFontSize: () => undefined,
  t: (key, vars) => (vars?.["error"] !== undefined ? `${key}|${vars["error"]}` : key),
};

const base: Workspace = { id: "ws-1", name: "Project", path: "/work/project", role: "owner", chats: [] };

describe("SessionTree project provisioning", () => {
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

  function render(workspace: Workspace, overrides: Partial<TreeProps> = {}): void {
    act(() => root.render(
      <I18nContext.Provider value={i18n}>
        <SessionTree
          workspaces={[workspace]}
          activeTerminalId={null}
          placedSessions={new Set()}
          liveSessions={new Set()}
          expanded={new Set()}
          sessionLists={new Map()}
          sessionPages={new Map()}
          onToggle={() => undefined}
          onLoadMoreSessions={() => undefined}
          onSelect={() => undefined}
          onAddTerminal={() => undefined}
          onDeleteWorkspace={() => undefined}
          onDeleteTerminal={() => undefined}
          onRenameWorkspace={async () => undefined}
          onRenameTerminal={async () => undefined}
          onRetryProvisioning={async () => undefined}
          notify={() => undefined}
          {...overrides}
        />
      </I18nContext.Provider>,
    ));
  }

  const status = (): HTMLElement | null => container.querySelector<HTMLElement>(".th-project-status");
  const newSession = (): HTMLButtonElement =>
    container.querySelector<HTMLButtonElement>("button[aria-label='sidebar.ws.addTerminal']")!;
  const overflowItems = (): string[] => {
    act(() => container.querySelector<HTMLButtonElement>("button[aria-controls='th-tree-overflow-ws-1']")?.click());
    return Array.from(container.querySelectorAll("#th-tree-overflow-ws-1 button")).map((b) => b.textContent ?? "");
  };

  it.each([{ ws: base }, { ws: { ...base, status: "ready" as const } }])("shows no indicator and allows New session when status is $ws.status", ({ ws }) => {
    const onAddTerminal = vi.fn();
    render(ws, { onAddTerminal });
    expect(status()).toBeNull();
    expect(newSession().hasAttribute("aria-disabled")).toBe(false);
    act(() => newSession().click());
    expect(onAddTerminal).toHaveBeenCalledOnce();
    expect(overflowItems()).not.toContain("sidebar.ws.retrySetup");
  });

  it("shows a setting-up spinner and blocks New session while provisioning", () => {
    const onAddTerminal = vi.fn();
    render({ ...base, status: "provisioning" }, { onAddTerminal });

    expect(status()?.classList.contains("th-project-status--provisioning")).toBe(true);
    expect(status()?.getAttribute("aria-label")).toBe("sidebar.ws.provisioning");
    expect(status()?.querySelector(".th-project-status-spinner")).not.toBeNull();
    expect(newSession().getAttribute("aria-disabled")).toBe("true");
    expect(newSession().title).toBe("sidebar.ws.provisioningBlocked");
    expect(newSession().getAttribute("aria-describedby")).toBe(status()?.id);
    act(() => newSession().click());
    expect(onAddTerminal).not.toHaveBeenCalled();
    expect(overflowItems()).not.toContain("sidebar.ws.retrySetup");
  });

  it("shows the provisioning error and offers owners Retry setup when setup failed", () => {
    const ws: Workspace = { ...base, status: "failed", provisioningError: "setfacl failed" };
    const onRetryProvisioning = vi.fn(async () => undefined);
    const onAddTerminal = vi.fn();
    render(ws, { onRetryProvisioning, onAddTerminal });

    expect(status()?.classList.contains("th-project-status--failed")).toBe(true);
    expect(status()?.title).toBe("sidebar.ws.provisioningFailed|setfacl failed");
    expect(status()?.getAttribute("aria-label")).toBe("sidebar.ws.provisioningFailed|setfacl failed");
    expect(newSession().getAttribute("aria-disabled")).toBe("true");
    expect(newSession().title).toBe("sidebar.ws.provisioningFailedBlocked");
    act(() => newSession().click());
    expect(onAddTerminal).not.toHaveBeenCalled();

    expect(overflowItems()[0]).toBe("sidebar.ws.retrySetup");
    act(() => container.querySelector<HTMLButtonElement>("#th-tree-overflow-ws-1 button")?.click());
    expect(onRetryProvisioning).toHaveBeenCalledWith(ws);
    expect(container.querySelector("#th-tree-overflow-ws-1")).toBeNull();
  });

  it("falls back to a generic failure label without an error message", () => {
    render({ ...base, status: "failed" });
    expect(status()?.title).toBe("sidebar.ws.provisioningFailedBlocked");
  });

  it("does not offer Retry setup to editors", () => {
    render({ ...base, role: "editor", status: "failed", provisioningError: "setfacl failed" });
    expect(status()).not.toBeNull();
    expect(overflowItems()).not.toContain("sidebar.ws.retrySetup");
  });

  it("blocks New session in the touch overflow while provisioning", () => {
    const onAddTerminal = vi.fn();
    render({ ...base, status: "provisioning" }, { onAddTerminal, touchActions: true });
    act(() => container.querySelector<HTMLButtonElement>("button[aria-controls='th-tree-overflow-ws-1']")?.click());
    const add = Array.from(document.querySelectorAll<HTMLButtonElement>(".th-tree-overflow-item"))
      .find((button) => button.textContent === "sidebar.ws.addTerminal");
    expect(add?.getAttribute("aria-disabled")).toBe("true");
    act(() => add?.click());
    expect(onAddTerminal).not.toHaveBeenCalled();
  });
});

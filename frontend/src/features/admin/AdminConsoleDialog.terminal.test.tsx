import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { connectTerminal } from "../../lib/terminalWs";
import type { AuthUser } from "../auth/auth";
import { i18n } from "../terminal/fileBrowserTestSupport";
import { AdminConsoleDialog } from "./AdminConsoleDialog";

// jsdom runs neither xterm nor a WebSocket, so the terminal's rendering and
// transport sit behind mocks; the wiring under test is which route and
// context the console opens the dialog with, and its teardown.
const terminalConns = vi.hoisted(() => [] as { readonly close: ReturnType<typeof vi.fn> }[]);
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 120;
    rows = 40;
    loadAddon(): void { /* noop */ }
    open(): void { /* noop */ }
    focus(): void { /* noop */ }
    write(): void { /* noop */ }
    dispose(): void { /* noop */ }
    onData(): { dispose(): void } { return { dispose: () => undefined }; }
    onBinary(): { dispose(): void } { return { dispose: () => undefined }; }
    onResize(): { dispose(): void } { return { dispose: () => undefined }; }
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit(): void { /* noop */ }
  },
}));
vi.mock("../../lib/terminalWs", () => ({
  connectTerminal: vi.fn(() => {
    const conn = { send: vi.fn(), resize: vi.fn(), close: vi.fn() };
    terminalConns.push(conn);
    return conn;
  }),
}));

const admin: AuthUser = { userId: "admin-1", displayName: "Ada", admin: true, mode: "multi-user" };
const serverAdmin: AuthUser = { userId: "admin-2", displayName: "Grace", admin: true, mode: "sso-dev" };

describe("AdminConsoleDialog terminal entry", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class {
      observe(): void { /* noop */ }
      unobserve(): void { /* noop */ }
      disconnect(): void { /* noop */ }
    });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
    terminalConns.length = 0;
    vi.mocked(connectTerminal).mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function button(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (candidate) => candidate.textContent === label || candidate.getAttribute("aria-label") === label,
    );
    if (found === undefined) throw new Error(`Missing button ${label}`);
    return found;
  }

  it("opens a root terminal on the admin route from the console header", async () => {
    await act(async () => root.render(
      <I18nContext.Provider value={i18n}>
        <AdminConsoleDialog open onClose={() => undefined} user={admin} />
      </I18nContext.Provider>,
    ));

    await act(async () => button("Terminal").click());

    expect(document.querySelector("#th-shell-dialog")).not.toBeNull();
    expect(document.querySelector(".th-shell-badge--root")?.textContent).toBe("root");
    expect(vi.mocked(connectTerminal)).toHaveBeenCalledWith(
      "/api/admin/terminal",
      expect.any(Number),
      expect.any(Number),
      expect.any(Object),
    );

    const closer = document.querySelector<HTMLButtonElement>("#th-shell-dialog .th-modal-close");
    if (closer === null) throw new Error("Missing terminal close button");
    await act(async () => closer.click());
    expect(document.querySelector("#th-shell-dialog")).toBeNull();
    expect(terminalConns[0]?.close).toHaveBeenCalledTimes(1);
  });

  it("omits the root badge outside multi-user mode while still using the admin route", async () => {
    await act(async () => root.render(
      <I18nContext.Provider value={i18n}>
        <AdminConsoleDialog open onClose={() => undefined} user={serverAdmin} />
      </I18nContext.Provider>,
    ));

    await act(async () => button("Terminal").click());

    expect(document.querySelector("#th-shell-dialog")).not.toBeNull();
    expect(document.querySelector(".th-shell-badge--root")).toBeNull();
    expect(vi.mocked(connectTerminal)).toHaveBeenCalledWith(
      "/api/admin/terminal",
      expect.any(Number),
      expect.any(Number),
      expect.any(Object),
    );
  });
});

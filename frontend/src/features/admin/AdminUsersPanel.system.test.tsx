import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext, translate } from "../../i18n";
import type { I18nValue } from "../../i18n";
import { AdminUsersPanel } from "./AdminUsersPanel";

vi.mock("../../components/ConfirmDialog", () => ({ useConfirm: () => ({ confirm: async () => true, dialog: null }) }));
const version = (canUpdate = true, managedByImage = false) => Response.json({ version: "1.0.0", canUpdate, managedByImage });
const empty = () => Response.json([]);
let container: HTMLDivElement;
let root: Root;
const i18n: I18nValue = { lang: "en", setLang: () => undefined, font: "system", setFont: () => undefined, fontSize: 14, setFontSize: () => undefined, t: (key, vars) => translate("en", key, vars) };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/api/system/version") return version();
    if (path === "/api/admin/users" || path === "/api/workspaces") return empty();
    throw new Error(`Unexpected fetch ${path}`);
  }));
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function renderPanel(): Promise<void> { await act(async () => root.render(<I18nContext.Provider value={i18n}><AdminUsersPanel /></I18nContext.Provider>)); }
async function renderMultiUserPanel(): Promise<void> { await act(async () => root.render(<I18nContext.Provider value={i18n}><AdminUsersPanel mode="multi-user" /></I18nContext.Provider>)); }
function button(name: string): HTMLButtonElement { const found = [...container.querySelectorAll("button")].find((item) => item.textContent === name); if (!found) throw new Error(`Missing button ${name}`); return found; }

 describe("AdminUsersPanel omo management", () => {
  it("loads version, confirms update, and offers engine restart with before/after versions", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/system/version") return version();
      if (path === "/api/admin/users" || path === "/api/workspaces") return empty();
      if (path === "/api/system/update") return Response.json({ restartRequired: true, version: "2.0.0" });
      if (path === "/api/system/engine/restart") return Response.json({ restarted: true, engineVersionBefore: "1.0.0", engineVersionAfter: "2.0.0", activeChats: 0 });
      throw new Error(`Unexpected fetch ${path}`);
    });
    await renderPanel();
    expect(container.textContent).toContain("Installed version: 1.0.0");
    await act(async () => button("Update omo").click());
    expect(fetchMock).toHaveBeenCalledWith("/api/system/update", expect.objectContaining({ method: "POST", body: "{}" }));
    expect(container.textContent).toContain("Updated omo to 2.0.0");
    await act(async () => button("Apply engine update").click());
    expect(container.textContent).toContain("Engine version changed from 1.0.0 to 2.0.0.");
    expect(fetchMock).toHaveBeenCalledWith("/api/system/engine/restart", expect.objectContaining({ method: "POST", body: "{}" }));
  });

  it("shows managed-image warning and hides update when unsupported", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/system/version") return Response.json({ version: "1.0.0", canUpdate: false, managedByImage: true });
      if (path === "/api/admin/users" || path === "/api/workspaces") return empty();
      throw new Error(`Unexpected fetch ${path}`);
    });
    await renderPanel();
    expect(container.textContent).toContain("managed by a container image");
    expect([...container.querySelectorAll("button")].some((item) => item.textContent === "Update omo")).toBe(false);
  });

  it("starts the asynchronous engine restart job in multi-user mode", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/system/version") return version(true, true);
      if (path === "/api/admin/users" || path === "/api/workspaces") return empty();
      if (path === "/api/system/update") return Response.json({ restartRequired: true, version: "2.0.0" });
      if (path === "/api/system/engine/restart") {
        return Response.json({ jobId: "restart-1" }, { status: 202 });
      }
      throw new Error(`Unexpected fetch ${path}`);
    });
    await renderMultiUserPanel();
    await act(async () => button("Update omo").click());
    await act(async () => button("Apply engine update").click());
    expect(container.textContent).toContain("Engine restart job restart-1 started.");
    expect(fetchMock).toHaveBeenCalledWith("/api/system/engine/restart", expect.objectContaining({
      method: "POST",
      body: "{}",
    }));
  });

  it("reports version-load and update failures", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/system/version") return new Response("bad", { status: 500 });
      if (path === "/api/admin/users" || path === "/api/workspaces") return empty();
      throw new Error(`Unexpected fetch ${path}`);
    });
    await renderPanel();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/system/version") return version();
      if (path === "/api/admin/users" || path === "/api/workspaces") return empty();
      if (path === "/api/system/update") return new Response('{"error":"update failed"}', { status: 500, statusText: "Internal Server Error" });
      throw new Error(`Unexpected fetch ${path}`);
    });
    await act(async () => button("Try again").click());
    expect(container.textContent).toContain("Installed version: 1.0.0");
    await act(async () => button("Update omo").click());
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
  });
});

import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../features/auth/auth";
import { useAppConfig } from "../app-config";
import { I18nContext } from "../i18n";
import { SidebarAccessProvider } from "./SidebarAccess";
import { SidebarFooter } from "./SidebarFooter";

const admin: AuthUser = {
  userId: "admin-1",
  displayName: "Ada Lovelace",
  admin: true,
  mode: "multi-user",
};

const member: AuthUser = {
  userId: "member-1",
  displayName: "Grace Hopper",
  admin: false,
  mode: "multi-user",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("SidebarFooter admin console access", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    window.localStorage.setItem("th-lang", "en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.style.overflow = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  function Harness({ user }: { readonly user: AuthUser }): ReactElement {
    const config = useAppConfig();
    return (
      <I18nContext.Provider value={config}>
        <SidebarAccessProvider user={user}>
          <SidebarFooter user={user} onLogout={() => undefined} runningChats={0} />
        </SidebarAccessProvider>
      </I18nContext.Provider>
    );
  }

  async function render(user: AuthUser): Promise<void> {
    await act(async () => root.render(<Harness user={user} />));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  }

  function openSettings(): void {
    const trigger = container.querySelector<HTMLButtonElement>(".th-settings-menu > button");
    if (trigger === null) throw new Error("Missing settings trigger");
    act(() => trigger.click());
    const general = document.querySelector<HTMLButtonElement>('[role="menuitem"][data-section="general"]');
    if (general === null) throw new Error("Missing settings menu item");
    act(() => general.click());
  }

  async function openAdminConsole(): Promise<void> {
    await render(admin);
    openSettings();
    const entry = [...document.body.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.trim() === "Admin console");
    if (entry === undefined) throw new Error("Missing admin console entry");
    await act(async () => {
      entry.click();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  async function openAccountMenu(user: AuthUser): Promise<void> {
    await render(user);
    const toggle = container.querySelector<HTMLButtonElement>(".th-settings-menu > button");
    if (toggle === null) throw new Error("Missing account menu toggle");
    act(() => toggle.click());
  }

  function adminTab(id: string): HTMLButtonElement {
    const tab = document.body.querySelector<HTMLButtonElement>(`#th-admin-tab-${id}`);
    if (tab === null) throw new Error(`Missing admin tab ${id}`);
    return tab;
  }

  it("shows the admin console to multi-user admins", async () => {
    await render(admin);
    openSettings();

    const adminEntry = [...document.body.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.trim() === "Admin console");
    expect(adminEntry).toBeDefined();
  });

  it("hides the admin console from non-admins", async () => {
    await render(member);
    openSettings();

    expect([...document.body.querySelectorAll<HTMLButtonElement>("button")]
      .some((button) => button.textContent?.trim() === "Admin console")).toBe(false);
    expect(container.textContent).not.toContain("System status");
    expect(container.textContent).not.toContain("Restart omo engine");
  });

  it("keeps only the selected admin tab in the tab order", async () => {
    await openAdminConsole();

    expect(["users", "credentials", "resources"].map((id) => adminTab(id).tabIndex))
      .toEqual([0, -1, -1]);
  });

  it("keeps each admin tab's controlled panel mounted", async () => {
    await openAdminConsole();

    const tabs = [...document.body.querySelectorAll<HTMLButtonElement>('#th-admin-dialog [role="tab"]')];
    for (const tab of tabs) {
      const panelId = tab.getAttribute("aria-controls");
      if (panelId === null) throw new Error(`Missing controlled panel id for ${tab.id}`);
      const panel = document.getElementById(panelId);
      expect(panel?.getAttribute("role")).toBe("tabpanel");
      expect(panel?.getAttribute("aria-labelledby")).toBe(tab.id);
      expect(panel?.hidden).toBe(tab.getAttribute("aria-selected") !== "true");
    }
  });

  it("opens the admin console straight from the account menu", async () => {
    await openAccountMenu(admin);

    const entry = container.querySelector<HTMLButtonElement>('[role="menuitem"][data-section="admin"]');
    expect(entry?.textContent?.trim()).toBe("Admin console");

    await act(async () => {
      entry?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.querySelector("#th-admin-dialog")).not.toBeNull();
    expect(document.querySelector("#th-settings-dialog")).toBeNull();
    expect(["users", "credentials", "resources"].map((id) => adminTab(id).tabIndex))
      .toEqual([0, -1, -1]);
  });

  it("hides the account-menu admin entry from non-admins", async () => {
    await openAccountMenu(member);

    expect(container.querySelector('[role="menuitem"][data-section="admin"]')).toBeNull();
  });

  it("hides the account-menu admin entry in password mode", async () => {
    await openAccountMenu({ ...admin, mode: "password" });

    expect(container.querySelector('[role="menuitem"][data-section="admin"]')).toBeNull();
  });

  it.each([
    { key: "ArrowRight", start: "users", target: "credentials" },
    { key: "ArrowLeft", start: "users", target: "resources" },
    { key: "Home", start: "credentials", target: "users" },
    { key: "End", start: "credentials", target: "resources" },
  ])("moves focus to $target with $key from $start", async ({ key, start, target }) => {
    await openAdminConsole();
    await act(async () => adminTab(start).click());
    const startingTab = adminTab(start);
    await act(async () => {
      startingTab.focus();
      startingTab.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });

    const targetTab = adminTab(target);
    expect(targetTab.tabIndex).toBe(0);
    expect(targetTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(targetTab);
  });
});

import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../app-config";
import { I18nContext } from "../i18n";
import type { AuthUser } from "../features/auth/auth";
import type { TeamsManagementState } from "../features/teams/useTeamsManagement";
import { TURN_DISPLAY_BLOCKS } from "../lib/turnDisplaySettings";
import { SettingsDialog } from "./SettingsDialog";
import type { SettingsSection } from "./SettingsDialog";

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

const teams: TeamsManagementState = {
  teams: [],
  selectedTeamId: "",
  selectedTeam: null,
  members: [],
  loading: false,
  busy: false,
  error: null,
  notice: null,
  reload: async () => undefined,
  selectTeam: () => undefined,
  createTeam: async () => undefined,
  renameTeam: async () => undefined,
  deleteTeam: async () => undefined,
  setMemberRole: async () => undefined,
  removeMember: async () => undefined,
  leaveTeam: async () => undefined,
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("SettingsDialog", () => {
  let container: HTMLDivElement;
  let root: Root;
  let requests: string[];

  function Harness({
    user,
    initialSection = "general",
    onClose = () => undefined,
    onLogout = () => undefined,
  }: {
    readonly user: AuthUser;
    readonly initialSection?: SettingsSection;
    readonly onClose?: () => void;
    readonly onLogout?: () => void;
  }): ReactElement {
    const config = useAppConfig();
    return (
      <I18nContext.Provider value={config}>
        <SettingsDialog
          open
          initialSection={initialSection}
          onClose={onClose}
          onLogout={onLogout}
          user={user}
          teams={teams}
          pendingInvites={2}
          runningChats={0}
        />
      </I18nContext.Provider>
    );
  }

  async function mount(element: ReactElement): Promise<void> {
    await act(async () => { root.render(element); });
    await act(async () => { await Promise.resolve(); });
  }

  function tab(id: SettingsSection): HTMLButtonElement {
    const found = document.querySelector<HTMLButtonElement>(`#th-settings-tab-${id}`);
    if (found === null) throw new Error(`Missing settings tab ${id}`);
    return found;
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    requests = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), window.location.origin).pathname;
      requests.push(path);
      if (path === "/api/me/storage") {
        return jsonResponse({
          measuredAt: "2026-12-15T10:20:30.000Z",
          enforcement: "unbounded",
          shared: { state: "not-scoped", logicalBytes: null },
          runtime: { state: "measured", logicalBytes: 0 },
          home: { state: "measured", logicalBytes: 1536 },
          skippedSymlinks: 0,
          filesystems: [{
            kind: "home",
            state: "measured",
            totalBytes: 10_000,
            availableBytes: 1_000,
            utilization: 0.9,
            warning: true,
          }],
        });
      }
      if (path === "/api/runtime/retained") return jsonResponse({ items: [] });
      if (path === "/api/me/tools") return jsonResponse({ tools: [] });
      if (path === "/api/workspaces") {
        return jsonResponse([{ id: "ws-1", name: "Demo", path: "/proj/demo", role: "owner", chats: [] }]);
      }
      if (path === "/api/me/native-config/mcp" || path === "/api/me/native-config/lsp") {
        return jsonResponse({
          path: "/home/member/.omo/agent/mcp.json",
          exists: path.endsWith("mcp"),
          content: path.endsWith("mcp") ? '{"mcpServers":{}}' : "",
        });
      }
      if (path === "/api/omo-config/schema") {
        return jsonResponse({ type: "object", properties: { categories: { type: "object" } } });
      }
      if (path === "/api/me/omo-config") {
        return jsonResponse({
          path: "/home/member/.omo/omo.jsonc",
          exists: true,
          content: `{
  "categories": { "quick": { "model": "anthropic/claude-sonnet-4-5" } },
  "agents": { "reviewer": { "model": "openai/gpt-5.1", "temperature": 0.2 } }
}`,
          revision: "user-revision",
        });
      }
      if (path === "/api/me/home/fs/list") {
        return jsonResponse({ path: "/home/omo/omo-u-member", parent: null, entries: [] });
      }
      if (path === "/api/me/turn-display") {
        const resolved = Object.fromEntries(
          TURN_DISPLAY_BLOCKS.map((block) => [block, { mode: "collapsed", source: "default" }]),
        );
        return jsonResponse({ modes: {}, resolved, inheritedResolved: resolved });
      }
      return jsonResponse([]);
    }));
    window.localStorage.setItem("th-lang", "en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.style.overflow = "";
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.style.removeProperty("color-scheme");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("labels every settings row action with an icon and a visible name", async () => {
    await mount(<Harness user={admin} />);
    const items = [...document.querySelectorAll<HTMLButtonElement>(".th-settings-item")];
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual(
      expect.arrayContaining(["My storage", "Retained work", "System status"]),
    );
    for (const item of items) {
      expect(item.querySelector("svg"), `${item.getAttribute("aria-label")} icon`).not.toBeNull();
      const label = item.querySelector(".th-settings-item-label");
      expect(label?.textContent, `${item.getAttribute("aria-label")} label`).toBe(item.getAttribute("aria-label"));
      expect(item.getAttribute("title")).toBe(item.getAttribute("aria-label"));
    }
  });

  it("shows general preferences and admin actions only to administrators", async () => {
    await mount(<Harness user={member} />);
    expect(document.querySelector("#th-settings-panel-general")?.textContent).toContain("Language");
    expect(document.querySelector("#th-settings-tab-turnDisplay")?.textContent).toContain("Transcript settings");
    expect(document.body.textContent).not.toContain("Server administration");
    expect(document.querySelector('#th-settings-panel-general button[aria-label="My storage"]')).not.toBeNull();
    expect(document.querySelector('#th-settings-panel-general button[aria-label="Retained work"]')).not.toBeNull();
    expect(document.querySelector('#th-settings-panel-general button[aria-label="System status"]')).toBeNull();

    await mount(<Harness user={admin} />);
    const adminPanel = document.querySelector("#th-settings-panel-general");
    expect(adminPanel?.querySelectorAll(".th-settings-item-label")).toHaveLength(9);
    expect(adminPanel?.querySelector('button[aria-label="System status"] svg')).not.toBeNull();
    expect(adminPanel?.textContent).toContain("Server administration");
    for (const label of ["Admin console", "System status", "Restart omo engine"]) {
      const found = [...(adminPanel?.querySelectorAll("button") ?? [])]
        .find((button) => button.textContent?.trim() === label);
      expect(found, `Missing admin action ${label}`).toBeDefined();
    }
  });

  it("lets a non-admin open only their storage summary from general settings", async () => {
    await mount(<Harness user={member} />);
    const button = document.querySelector<HTMLButtonElement>(
      '#th-settings-panel-general button[aria-label="My storage"]',
    );
    if (button === null) throw new Error("Missing authenticated-user storage action");

    await act(async () => {
      button.click();
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(requests).toContain("/api/me/storage");
    const dialog = document.querySelector("#th-user-storage-dialog");
    expect(dialog?.textContent).toContain("My storage");
    expect(dialog?.textContent).toContain("0 B");
    expect(dialog?.textContent).toContain("Unbounded");
    expect(dialog?.textContent).toContain("90.0%");
    expect(dialog?.textContent).not.toContain("System status");
    expect(dialog?.textContent).not.toContain("Restart omo engine");
    expect(dialog?.textContent).not.toContain("Server administration");
  });

  it("lets a non-admin review only their retained work from general settings", async () => {
    await mount(<Harness user={member} />);
    const retainedButton = document.querySelector<HTMLButtonElement>(
      '#th-settings-panel-general button[aria-label="Retained work"]',
    );
    if (retainedButton === null) throw new Error("Missing authenticated-user retained-work action");

    await act(async () => {
      retainedButton.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(requests).toContain("/api/runtime/retained");
    expect(document.querySelector("#th-retained-work-dialog")?.textContent).toContain("Retained work");
    expect(document.querySelector("#th-retained-work-dialog")?.textContent).toContain("No retained work");
    expect(document.querySelector("#th-retained-work-dialog")?.textContent).not.toContain("System status");
    expect(document.querySelector("#th-retained-work-dialog")?.textContent).not.toContain("Server administration");
  });

  it("opens the signed-in user's omo config from general settings", async () => {
    await mount(<Harness user={member} />);
    const configButton = [...document.querySelectorAll<HTMLButtonElement>("#th-settings-panel-general button")]
      .find((button) => button.textContent?.trim() === "omo config");
    if (configButton === undefined) throw new Error("Missing personal omo config action");

    await act(async () => { configButton.click(); });

    expect(requests).toContain("/api/me/omo-config");
    expect(document.querySelector("#th-omo-config-dialog")?.textContent).toContain("Personal omo config");
    expect(document.querySelector("#th-omo-config-dialog")?.textContent)
      .toContain("/home/member/.omo/omo.jsonc");
  });

  it("opens home files only for accounts that own a home", async () => {
    await mount(<Harness user={member} />);
    const browse = document.querySelector<HTMLButtonElement>('#th-settings-panel-general button[aria-label="Browse"]');
    if (browse === null) throw new Error("Missing home files action");
    await act(async () => { browse.click(); });
    await act(async () => { await Promise.resolve(); });

    expect(requests).toContain("/api/me/home/fs/list");
    const dialog = document.querySelector("#th-hfiles-dialog");
    expect(dialog?.textContent).toContain("Home files");
    expect(dialog?.textContent).toContain("This folder is empty");

    for (const user of [{ ...member, mode: "password" as const }, { ...admin, userId: "local" }]) {
      await mount(<Harness user={user} />);
      expect(document.querySelector('#th-settings-panel-general button[aria-label="Browse"]'), user.userId).toBeNull();
    }
  });

  it("opens user-level turn display controls from the Settings rail", async () => {
    await mount(<Harness user={member} />);

    await act(async () => { tab("turnDisplay").click(); });

    expect(requests).toContain("/api/me/turn-display");
    const panel = document.querySelector("#th-settings-panel-turnDisplay");
    expect(panel?.textContent).toContain("Transcript display");
    expect(panel?.querySelectorAll(".th-turn-display-select")).toHaveLength(TURN_DISPLAY_BLOCKS.length);
  });

  it("moves between rail sections with arrow keys and persists theme changes", async () => {
    await mount(<Harness user={admin} />);
    expect(tab("general").tabIndex).toBe(0);

    await act(async () => {
      tab("general").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(tab("turnDisplay").getAttribute("aria-selected")).toBe("true");
    expect(tab("turnDisplay").tabIndex).toBe(0);
    expect(document.activeElement).toBe(tab("turnDisplay"));

    await act(async () => { tab("theming").click(); });
    const themeGroup = document.querySelector('[role="radiogroup"][aria-label="Theme"]');
    const dark = [...(themeGroup?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])][1];
    await act(async () => { dark?.click(); });
    expect(window.localStorage.getItem("th-theme")).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("offers the Models tab only to accounts that can edit their omo config", async () => {
    await mount(<Harness user={member} initialSection="models" />);
    expect(requests).toContain("/api/me/omo-config");
    expect(tab("models").getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector("#th-settings-panel-models")?.textContent).toContain("Available models");

    await mount(<Harness user={{ ...member, mode: "password" }} />);
    expect(document.querySelector("#th-settings-tab-models")).toBeNull();
  });

  it("keeps the admin console available to single sign-on admins", async () => {
    await mount(<Harness user={{ ...admin, mode: "sso-dev" }} />);
    expect(document.querySelector("#th-settings-panel-general")?.textContent).toContain("Admin console");
  });

  it("navigates into tooling and shows the native MCP and LSP surface", async () => {
    await mount(<Harness user={member} initialSection="tooling" />);
    expect(requests).toContain("/api/me/tools");
    expect(requests).toContain("/api/me/native-config/mcp");
    const panel = document.querySelector("#th-settings-panel-tooling");
    expect(panel?.textContent).toContain("Native MCP and LSP files");
    expect(panel?.querySelectorAll("section.th-native-kind").length).toBe(2);
  });

  it("asks before closing with Escape when the tooling form has unsaved input", async () => {
    const onClose = vi.fn();
    await mount(<Harness user={admin} initialSection="tooling" onClose={onClose} />);
    const urlInput = document.querySelector<HTMLInputElement>('input[type="url"][aria-label="Download URL"]');
    if (urlInput === null) throw new Error("Missing tooling URL input");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(urlInput, "https://example.com/tool");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await Promise.resolve();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector(".th-confirm-actions")).not.toBeNull();

    await act(async () => {
      const actions = [...document.querySelectorAll<HTMLElement>(".th-confirm-actions")].at(-1);
      actions?.querySelector<HTMLButtonElement>("button:last-child")?.click();
      await Promise.resolve();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the pending invite badge on the team management tab", async () => {
    await mount(<Harness user={member} />);
    expect(tab("teams").querySelector(".th-settings-nav-badge")?.textContent).toBe("2 invites");
  });

  it("confirms before leaving tooling with an unsaved install draft", async () => {
    await mount(<Harness user={admin} initialSection="tooling" />);
    const urlInput = document.querySelector<HTMLInputElement>('input[type="url"][aria-label="Download URL"]');
    if (urlInput === null) throw new Error("Missing tooling URL input");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(urlInput, "https://example.com/tool");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => { tab("theming").click(); });
    expect(document.querySelector(".th-confirm-actions")).not.toBeNull();
    expect(tab("tooling").getAttribute("aria-selected")).toBe("true");

    await act(async () => {
      document.querySelector<HTMLButtonElement>(".th-confirm-actions button")?.click();
    });
    expect(tab("tooling").getAttribute("aria-selected")).toBe("true");

    await act(async () => { tab("theming").click(); });
    await act(async () => {
      const actions = [...document.querySelectorAll<HTMLElement>(".th-confirm-actions")].at(-1);
      actions?.querySelector<HTMLButtonElement>("button:last-child")?.click();
      await Promise.resolve();
    });
    expect(tab("theming").getAttribute("aria-selected")).toBe("true");

    await act(async () => { tab("tooling").click(); });
    const reopenedUrl = document.querySelector<HTMLInputElement>('input[type="url"][aria-label="Download URL"]');
    expect(reopenedUrl?.value).toBe("");
  });

  it("logs out from the rail footer", async () => {
    const onLogout = vi.fn();
    await mount(<Harness user={member} onLogout={onLogout} />);
    const logout = document.querySelector<HTMLButtonElement>(".th-settings-logout");
    await act(async () => { logout?.click(); });
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});

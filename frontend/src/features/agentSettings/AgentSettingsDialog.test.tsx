import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { SettingsDialog } from "../../components/SettingsDialog";
import { I18nContext } from "../../i18n";
import type { AuthUser } from "../auth/auth";
import type { OmoConfigEditorProps } from "../omoConfig/OmoConfigEditor";
import type { TeamsManagementState } from "../teams/useTeamsManagement";

vi.mock("../omoConfig/OmoConfigEditor", () => ({
  OmoConfigEditor: ({ value, ariaLabel, onChange }: OmoConfigEditorProps) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.currentTarget.value)} />
  ),
}));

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

const populated = `{
  "retry": {
    "modelFallback": true,
    "fallbackChains": {
      "anthropic/claude-fable-5-1": [
        "ccapi/kimi-k3:max",
        "openai/gpt-6.1-sol:high"
      ]
    }
  }
}`;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("AgentSettingsDialog", () => {
  let container: HTMLDivElement;
  let root: Root;
  let requests: { readonly path: string; readonly init: RequestInit }[];
  let serverContent: string;
  let conflictOnNextSave: boolean;

  function Harness(): ReactElement {
    const config = useAppConfig();
    return (
      <I18nContext.Provider value={config}>
        <SettingsDialog
          open
          onClose={() => undefined}
          onLogout={() => undefined}
          user={member}
          teams={teams}
          pendingInvites={0}
          runningChats={0}
        />
      </I18nContext.Provider>
    );
  }

  async function mount(): Promise<void> {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await Promise.resolve(); });
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    requests = [];
    serverContent = populated;
    conflictOnNextSave = false;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const path = new URL(String(input), window.location.origin).pathname;
      requests.push({ path, init });
      if (path === "/api/me/agent-settings" && init.method === "PUT") {
        if (conflictOnNextSave) {
          conflictOnNextSave = false;
          serverContent = populated.replace("ccapi/kimi-k3:max", "ccapi/kimi-k3.1-pro:max");
          return new Response(JSON.stringify({ error: "config_changed", code: "config_changed" }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          });
        }
        const body: unknown = JSON.parse(String(init.body));
        if (typeof body !== "object" || body === null || !("content" in body)) {
          throw new TypeError("Missing saved agent settings");
        }
        return jsonResponse({
          path: "/home/member/.omo/agent/settings.jsonc",
          exists: true,
          content: body.content,
          revision: "saved-revision",
        });
      }
      if (path === "/api/me/agent-settings") {
        return jsonResponse({
          path: "/home/member/.omo/agent/settings.jsonc",
          exists: true,
          content: serverContent,
          revision: "initial-revision",
        });
      }
      if (path === "/api/me/tools") return jsonResponse({ tools: [] });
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

  it("loads and saves the signed-in user's model fallback chains", async () => {
    await mount();
    const button = [...document.querySelectorAll<HTMLButtonElement>("#th-settings-panel-general button")]
      .find((candidate) => candidate.textContent?.trim() === "Agent settings");
    if (button === undefined) throw new Error("Missing agent settings action");
    await act(async () => { button.click(); });
    await act(async () => { await Promise.resolve(); });

    const dialog = document.querySelector("#th-agent-settings-dialog");
    const editor = document.querySelector<HTMLTextAreaElement>("#th-agent-settings-dialog textarea");
    expect(dialog?.textContent).toContain("/home/member/.omo/agent/settings.jsonc");
    expect(editor?.value).toContain(`"anthropic/claude-fable-5-1"`);
    expect(editor?.value).toContain(`"ccapi/kimi-k3:max"`);

    const changed = populated.replace("openai/gpt-6.1-sol:high", "google/gemini-4-argon:high");
    if (editor === null) throw new Error("Missing agent settings editor");
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(editor, changed);
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = [...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? [])]
      .find((candidate) => candidate.textContent?.trim() === "Save");
    await act(async () => { save?.click(); });

    const write = requests.find((request) => request.path === "/api/me/agent-settings" && request.init.method === "PUT");
    expect(requests.filter((request) => request.path === "/api/me/agent-settings").map((request) => request.init.method))
      .toEqual(["GET", "PUT"]);
    expect(String(write?.init.body)).toContain("google/gemini-4-argon:high");
    expect(dialog?.textContent).toContain("Saved.");
  });

  it("confirms before reloading a changed settings file", async () => {
    conflictOnNextSave = true;
    await mount();
    const settingsButton = [...document.querySelectorAll<HTMLButtonElement>("#th-settings-panel-general button")]
      .find((candidate) => candidate.textContent?.trim() === "Agent settings");
    if (settingsButton === undefined) throw new Error("Missing agent settings action");
    await act(async () => { settingsButton.click(); });

    const dialog = document.querySelector("#th-agent-settings-dialog");
    const editor = document.querySelector<HTMLTextAreaElement>("#th-agent-settings-dialog textarea");
    if (editor === null) throw new Error("Missing agent settings editor");
    const changed = populated.replace("openai/gpt-6.1-sol:high", "google/gemini-4-argon:high");
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(editor, changed);
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = [...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? [])]
      .find((candidate) => candidate.textContent?.trim() === "Save");
    await act(async () => { save?.click(); });
    expect(dialog?.textContent).toContain("The file changed since you opened it.");

    const reload = [...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? [])]
      .find((candidate) => candidate.textContent?.trim() === "Reload settings");
    await act(async () => { reload?.click(); });
    const discard = [...document.querySelectorAll<HTMLButtonElement>(".th-confirm-actions button")]
      .find((candidate) => candidate.textContent?.trim() === "Discard");
    await act(async () => { discard?.click(); });

    expect(editor.value).toBe(serverContent);
    expect(document.querySelector<HTMLButtonElement>("#th-agent-settings-dialog button.th-btn--primary")?.disabled).toBe(true);
  });
});

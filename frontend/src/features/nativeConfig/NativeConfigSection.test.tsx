import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import type { AuthUser } from "../auth/auth";
import type { OmoConfigEditorProps } from "../omoConfig/OmoConfigEditor";
import { NATIVE_CONFIG_TEMPLATE } from "./nativeConfig";
import { NativeConfigSection } from "./NativeConfigSection";

vi.mock("../omoConfig/OmoConfigEditor", () => ({
  OmoConfigEditor: ({ value, onChange }: OmoConfigEditorProps) => (
    <textarea
      className="th-test-editor"
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  ),
}));

const MEMBER: AuthUser = { userId: "u1", displayName: "Member", admin: false, mode: "multi-user" };
const ADMIN: AuthUser = { userId: "a1", displayName: "Admin", admin: true, mode: "multi-user" };

interface StoredDoc {
  readonly path: string;
  readonly exists: boolean;
  readonly content: string;
}

const PERSONAL_MCP: StoredDoc = {
  // The server merges global defaults under personal entries; the fixture mirrors that.
  path: "/home/u1/.omo/agent/mcp.json",
  exists: true,
  content: '{"mcpServers":{"fetch":{"type":"stdio","command":"mcp-fetch"}}}',
};
const PERSONAL_LSP: StoredDoc = { path: "/home/u1/.omo/agent/lsp.json", exists: false, content: "" };
const PROJECT_LSP: StoredDoc = { path: "/proj/ws-1/.omo/agent/lsp.json", exists: false, content: "" };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("NativeConfigSection", () => {
  let root: Root;
  let container: HTMLDivElement;
  let fetchMock: ReturnType<typeof vi.fn>;
  let requested: { path: string; method: string; body?: unknown }[];
  let store: Map<string, StoredDoc>;
  let dirty: boolean[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    requested = [];
    dirty = [];
    store = new Map<string, StoredDoc>([
      ["/api/me/native-config/mcp", PERSONAL_MCP],
      ["/api/me/native-config/lsp", PERSONAL_LSP],
      ["/api/workspaces/ws-1/native-config/lsp", PROJECT_LSP],
    ]);
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), window.location.origin);
      const method = init?.method ?? "GET";
      requested.push({
        path: url.pathname,
        method,
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      if (url.pathname === "/api/workspaces" && method === "GET") {
        return jsonResponse([
          { id: "ws-follow", name: "Followed", path: "/proj/ws-follow", role: "follower", chats: [] },
          { id: "ws-1", name: "Owned", path: "/proj/ws-1", role: "owner", chats: [] },
          { id: "ws-2", name: "Editable", path: "/proj/ws-2", role: "editor", chats: [] },
        ]);
      }
      const doc = store.get(url.pathname);
      if (doc !== undefined && method === "GET") return jsonResponse(doc);
      if (doc !== undefined && method === "PUT") {
        const body = JSON.parse(String(init?.body)) as { content: string };
        // Project LSP entries may not define command or env; mirror the server check.
        if (url.pathname === "/api/workspaces/ws-1/native-config/lsp"
          && /"(command|env)"\s*:/.test(body.content)) {
          return jsonResponse({ error: "invalid_config", code: "invalid_config" }, 400);
        }
        const saved: StoredDoc = { ...doc, exists: true, content: body.content };
        store.set(url.pathname, saved);
        return jsonResponse(saved);
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    window.localStorage.setItem("th-lang", "en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function Harness({ user }: { readonly user: AuthUser }) {
    const config = useAppConfig();
    return (
      <I18nContext.Provider value={config}>
        <NativeConfigSection active user={user} onDirtyChange={(value) => dirty.push(value)} />
      </I18nContext.Provider>
    );
  }

  async function settle(): Promise<void> {
    await act(async () => {
      for (let pass = 0; pass < 4; pass += 1) {
        await Promise.all(fetchMock.mock.results.flatMap((result) => (result.type === "return" ? [result.value] : [])));
        await Promise.resolve();
      }
    });
  }

  async function render(user: AuthUser): Promise<void> {
    await act(async () => { root.render(<Harness user={user} />); });
    await settle();
  }

  function tab(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find((item) => item.textContent?.includes(label));
    if (found === undefined) throw new Error(`Missing scope tab ${label}`);
    return found;
  }

  function kindButton(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
      .find((item) => item.textContent === label);
    if (found === undefined) throw new Error(`Missing kind button ${label}`);
    return found;
  }

  function actionButton(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((item) => item.textContent === label);
    if (found === undefined) throw new Error(`Missing button ${label}`);
    return found;
  }

  function editor(): HTMLTextAreaElement {
    const found = document.querySelector<HTMLTextAreaElement>(".th-test-editor");
    if (found === null) throw new Error("Missing editor");
    return found;
  }

  function typeInEditor(value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (setter === undefined) throw new Error("value setter unavailable");
    act(() => {
      setter.call(editor(), value);
      editor().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function calls(method: string, path: string): number {
    return requested.filter((request) => request.method === method && request.path === path).length;
  }

  it("shows personal, editable projects, and admin-only global scopes by role", async () => {
    await render(MEMBER);
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].map((item) => item.textContent);
    expect(tabs.some((label) => label?.includes("Personal"))).toBe(true);
    expect(tabs.some((label) => label?.includes("Owned"))).toBe(true);
    expect(tabs.some((label) => label?.includes("Editable"))).toBe(true);
    expect(tabs.some((label) => label?.includes("Followed"))).toBe(false);
    expect(tabs.some((label) => label?.includes("Global"))).toBe(false);

    await act(async () => { root.render(<Harness user={ADMIN} />); });
    await settle();
    const adminTabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].map((item) => item.textContent);
    expect(adminTabs.some((label) => label?.includes("Global"))).toBe(true);
  });

  it("loads each scope and kind through its own route", async () => {
    await render(ADMIN);
    expect(calls("GET", "/api/workspaces")).toBe(1);
    expect(calls("GET", "/api/me/native-config/mcp")).toBe(1);

    await act(async () => { kindButton("Language servers").click(); });
    await settle();
    expect(calls("GET", "/api/me/native-config/lsp")).toBe(1);

    await act(async () => { tab("Owned").click(); });
    await settle();
    expect(calls("GET", "/api/workspaces/ws-1/native-config/lsp")).toBe(1);

    await act(async () => { kindButton("MCP servers").click(); });
    await settle();
    expect(calls("GET", "/api/workspaces/ws-1/native-config/mcp")).toBe(1);

    await act(async () => { tab("Global").click(); });
    await settle();
    expect(calls("GET", "/api/admin/native-config/mcp")).toBe(1);
  });

  it("keeps one draft per scope and kind while switching", async () => {
    await render(MEMBER);
    typeInEditor('{"mcpServers":{"mine":{"command":"x"}}}');
    await act(async () => { kindButton("Language servers").click(); });
    await act(async () => { tab("Owned").click(); });
    await settle();
    expect(editor().value).toBe(NATIVE_CONFIG_TEMPLATE.lsp);

    await act(async () => { tab("Personal").click(); });
    await settle();
    expect(editor().value).toBe(NATIVE_CONFIG_TEMPLATE.lsp);

    await act(async () => { kindButton("MCP servers").click(); });
    await settle();
    expect(editor().value).toBe('{"mcpServers":{"mine":{"command":"x"}}}');
    expect(dirty.at(-1)).toBe(true);
  });

  it("saves a draft, reports the stored path, and clears the dirty flag", async () => {
    await render(MEMBER);
    expect(document.querySelector(".th-native-doc code")?.textContent)
      .toBe("/home/u1/.omo/agent/mcp.json");
    expect(document.body.textContent).toContain("Reading merges the administrator's global defaults");
    const next = '{"mcpServers":{"mine":{"command":"runner"}}}';
    typeInEditor(next);
    expect(dirty.at(-1)).toBe(true);
    expect(actionButton("Save").disabled).toBe(false);

    await act(async () => { actionButton("Save").click(); });
    await settle();
    const put = requested.find((request) => request.method === "PUT" && request.path === "/api/me/native-config/mcp");
    expect(put?.body).toEqual({ content: next });
    expect(document.querySelector(".th-native-doc [role=status]")?.textContent).toBe("Saved.");
    expect(dirty.at(-1)).toBe(false);
    expect(actionButton("Save").disabled).toBe(true);
  });

  it("confirms before reloading discards an unsaved draft", async () => {
    await render(MEMBER);
    typeInEditor('{"mcpServers":{"draft":{"command":"x"}}}');
    await act(async () => { actionButton("Reload").click(); });
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector(".th-confirm-actions")).not.toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>(".th-test-editor")).not.toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>(".th-confirm-actions .th-btn--danger")?.click();
    });
    await settle();
    expect(calls("GET", "/api/me/native-config/mcp")).toBe(2);
    expect(editor().value).toBe(PERSONAL_MCP.content);
    expect(dirty.at(-1)).toBe(false);
  });

  it("surfaces the server's rejection of command/env in a project LSP document", async () => {
    await render(MEMBER);
    await act(async () => { kindButton("Language servers").click(); });
    await act(async () => { tab("Owned").click(); });
    await settle();
    expect(document.body.textContent).toContain("Project language servers cannot define command or env");
    expect(document.body.textContent).toContain("No file yet. Saving creates .omo/agent/lsp.json.");

    const rejected = '{"lsp":{"pyright":{"command":["pyright-langserver"]}}}';
    typeInEditor(rejected);
    await act(async () => { actionButton("Save").click(); });
    await settle();
    const put = requested.find((request) => request.method === "PUT" && request.path === "/api/workspaces/ws-1/native-config/lsp");
    expect(put?.body).toEqual({ content: rejected });
    expect(document.querySelector(".th-native-doc .th-alert--error")?.textContent)
      .toContain("The server rejected this configuration");
    expect(editor().value).toBe(rejected);
    expect(actionButton("Save").disabled).toBe(false);
    expect(dirty.at(-1)).toBe(true);
  });

  it("explains load failures and recovers through retry", async () => {
    await render(MEMBER);
    store.delete("/api/me/native-config/lsp");
    await act(async () => { kindButton("Language servers").click(); });
    await settle();
    expect(document.querySelector(".th-native-doc .th-alert--error")?.textContent)
      .toContain("The native configuration could not be loaded");
    expect(document.querySelector(".th-test-editor")).toBeNull();

    store.set("/api/me/native-config/lsp", PERSONAL_LSP);
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>(".th-native-doc button")]
        .find((item) => item.textContent === "Try again")?.click();
    });
    await settle();
    expect(document.querySelector(".th-native-doc .th-alert--error")).toBeNull();
    expect(editor().value).toBe(NATIVE_CONFIG_TEMPLATE.lsp);
  });
});

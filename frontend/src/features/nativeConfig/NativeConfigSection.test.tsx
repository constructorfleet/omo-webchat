import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import type { OmoConfigEditorProps } from "../omoConfig/OmoConfigEditor";
import type { NativeConfigSectionScope } from "./NativeConfigSection";
import { NativeConfigSection } from "./NativeConfigSection";

vi.mock("../omoConfig/OmoConfigEditor", () => ({
  OmoConfigEditor: ({ value, onChange }: OmoConfigEditorProps) => (
    <textarea className="th-test-editor" value={value} onChange={(event) => onChange(event.currentTarget.value)} />
  ),
}));

interface StoredDoc {
  readonly path: string;
  readonly exists: boolean;
  readonly content: string;
}

const PERSONAL_MCP: StoredDoc = {
  path: "/home/u1/.omo/agent/mcp.json",
  exists: true,
  content: '{"mcpServers":{"fetch":{"command":"mcp-fetch"}}}',
};
const PERSONAL_LSP: StoredDoc = { path: "/home/u1/.omo/lsp-client.json", exists: false, content: "" };
const PROJECT_MCP: StoredDoc = {
  path: "/proj/ws-1/.omo/agent/mcp.json",
  exists: true,
  content: '{"mcpServers":{"proj":{"command":"proj-mcp","args":["--x"]}}}',
};
const PROJECT_LSP: StoredDoc = { path: "/proj/ws-1/.omo/lsp-client.json", exists: false, content: "" };
const GLOBAL_MCP: StoredDoc = {
  path: "/opt/omo/agent/mcp.json",
  exists: true,
  content: '{"mcpServers":{"shared":{"command":"shared-mcp"}}}',
};
const GLOBAL_LSP: StoredDoc = { path: "/opt/omo/lsp-client.json", exists: false, content: "" };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("NativeConfigSection", () => {
  let root: Root;
  let container: HTMLDivElement;
  let fetchMock: ReturnType<typeof vi.fn>;
  let requested: { path: string; method: string; body?: unknown }[];
  let store: Map<string, StoredDoc>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    requested = [];
    store = new Map<string, StoredDoc>([
      ["/api/me/native-config/mcp", PERSONAL_MCP],
      ["/api/me/native-config/lsp", PERSONAL_LSP],
      ["/api/workspaces/ws-1/native-config/mcp", PROJECT_MCP],
      ["/api/workspaces/ws-1/native-config/lsp", PROJECT_LSP],
      ["/api/admin/native-config/mcp", GLOBAL_MCP],
      ["/api/admin/native-config/lsp", GLOBAL_LSP],
    ]);
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), window.location.origin);
      const method = init?.method ?? "GET";
      requested.push({
        path: url.pathname,
        method,
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      const doc = store.get(url.pathname);
      if (doc !== undefined && method === "GET") return jsonResponse(doc);
      if (doc !== undefined && method === "PUT") {
        const body = JSON.parse(String(init?.body)) as { content: string };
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

  function Harness({ scope }: { readonly scope?: NativeConfigSectionScope }) {
    const config = useAppConfig();
    return (
      <I18nContext.Provider value={config}>
        <NativeConfigSection active onDirtyChange={() => undefined} scope={scope ?? "personal"} />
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

  async function mount(scope?: NativeConfigSectionScope): Promise<void> {
    await act(async () => root.render(<Harness scope={scope ?? "personal"} />));
    await settle();
  }

  function kindSection(kind: "mcp" | "lsp"): HTMLElement {
    const found = container.querySelector<HTMLElement>(`section.th-native-kind[data-th-kind="${kind}"]`);
    if (found === null) throw new Error(`Missing ${kind} editor`);
    return found;
  }

  it("renders separate MCP and LSP editors instead of one kind toggle", async () => {
    await mount();
    expect(container.querySelectorAll("section.th-native-kind")).toHaveLength(2);
    expect(kindSection("mcp").querySelector(".th-native-kind-title")?.textContent).toBe("MCP servers");
    expect(kindSection("lsp").querySelector(".th-native-kind-title")?.textContent).toBe("Language servers");
    expect(container.querySelector('[aria-label="Native configuration kind"]')).toBeNull();
  });

  it("keeps the personal scope free of project and global documents", async () => {
    await mount();
    const paths = requested.filter((entry) => entry.method === "GET").map((entry) => entry.path);
    expect(paths).toContain("/api/me/native-config/mcp");
    expect(paths).toContain("/api/me/native-config/lsp");
    expect(paths.some((path) => path.startsWith("/api/admin/native-config"))).toBe(false);
    expect(paths.some((path) => path.includes("/workspaces/"))).toBe(false);
  });

  it("loads both kinds from the project's own routes", async () => {
    await mount({ kind: "project", wsId: "ws-1" });
    const paths = requested.filter((entry) => entry.method === "GET").map((entry) => entry.path);
    expect(paths).toContain("/api/workspaces/ws-1/native-config/mcp");
    expect(paths).toContain("/api/workspaces/ws-1/native-config/lsp");
    expect(paths.some((path) => path.startsWith("/api/me/native-config"))).toBe(false);
  });

  it("loads the admin-global routes for the global scope", async () => {
    await mount("global");
    const paths = requested.filter((entry) => entry.method === "GET").map((entry) => entry.path);
    expect(paths).toContain("/api/admin/native-config/mcp");
    expect(paths).toContain("/api/admin/native-config/lsp");
  });

  it("edits MCP servers in form mode and saves the serialized draft", async () => {
    await mount();
    const mcp = kindSection("mcp");
    expect(mcp.querySelector(".th-native-form-name")?.textContent).toBe("fetch");
    const command = mcp.querySelector<HTMLInputElement>(".th-native-form-server .th-input");
    expect(command?.value).toBe("mcp-fetch");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(command, "mcp-fetch --verbose");
      command?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = [...mcp.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.trim() === "Save");
    await act(async () => save?.click());
    await settle();
    const put = requested.find((entry) => entry.method === "PUT" && entry.path === "/api/me/native-config/mcp");
    expect(JSON.stringify(put?.body)).toContain("mcp-fetch --verbose");
  });

  it("switches to YAML code and rewrites the draft in YAML", async () => {
    await mount();
    const mcp = kindSection("mcp");
    const code = [...mcp.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
      .find((button) => button.textContent?.trim() === "Code");
    await act(async () => code?.click());
    const format = mcp.querySelector<HTMLSelectElement>(".th-native-format select");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setter?.call(format, "yaml");
      format?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const editor = mcp.querySelector<HTMLTextAreaElement>(".th-test-editor");
    expect(editor?.value).toContain("mcpServers:");
    expect(editor?.value).not.toContain("{");
  });
});

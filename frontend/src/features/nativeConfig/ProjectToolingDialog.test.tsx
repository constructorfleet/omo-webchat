import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import type { Workspace } from "../workspace/workspace";
import { ProjectToolingDialog } from "./ProjectToolingDialog";

const WORKSPACE: Workspace = {
  id: "ws-1",
  name: "QA Project",
  path: "/proj/ws-1",
  role: "owner",
  chats: [],
};

const DOCS: Readonly<Record<string, unknown>> = {
  "/api/workspaces/ws-1/hooks": {
    hooks: [
      { id: "fetchDefaultBranch", enabled: false, event: "SessionStart" },
      { id: "uncommittedChanges", enabled: false, event: "SessionStart" },
      { id: "branchDivergence", enabled: false, event: "SessionStart" },
      { id: "recentCommits", enabled: false, event: "SessionStart" },
      { id: "dependencyChanges", enabled: false, event: "SessionStart" },
    ],
    bundles: [],
    nativeConfigPath: ".senpi/hooks.json",
    rulesPath: ".omo/rules",
  },
  "/api/workspaces/ws-1/native-config/mcp": {
    path: "/proj/ws-1/.omo/agent/mcp.json",
    exists: true,
    content: '{"mcpServers":{"proj":{"command":"proj-mcp"}}}',
  },
  "/api/workspaces/ws-1/native-config/lsp": {
    path: "/proj/ws-1/.omo/lsp-client.json",
    exists: false,
    content: "",
  },
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("ProjectToolingDialog", () => {
  let root: Root;
  let container: HTMLDivElement;
  let fetchMock: ReturnType<typeof vi.fn>;
  let requested: string[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    requested = [];
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), window.location.origin).pathname;
      requested.push(path);
      const doc = DOCS[path];
      return doc === undefined ? new Response(null, { status: 404 }) : jsonResponse(doc);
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

  async function mount(
    workspace: Workspace = WORKSPACE,
    onOpenProjectFiles: (workspace: Workspace) => void = () => undefined,
  ): Promise<void> {
    function Harness() {
      const config = useAppConfig();
      const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(workspace);
      return (
        <I18nContext.Provider value={config}>
          <ProjectToolingDialog
            workspace={activeWorkspace}
            onClose={() => setActiveWorkspace(null)}
            onOpenProjectFiles={onOpenProjectFiles}
          />
        </I18nContext.Provider>
      );
    }
    await act(async () => root.render(<Harness />));
    await act(async () => {
      for (let pass = 0; pass < 4; pass += 1) {
        await Promise.all(fetchMock.mock.results.flatMap((result) => (result.type === "return" ? [result.value] : [])));
        await Promise.resolve();
      }
    });
  }

  it("edits the project's own MCP and LSP files in separate editors", async () => {
    await mount();
    const dialog = document.querySelector("#th-project-tooling-dialog");
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("QA Project");
    const kinds = [...(dialog?.querySelectorAll("section.th-native-kind") ?? [])];
    expect(kinds.map((section) => section.getAttribute("data-th-kind"))).toEqual(["mcp", "lsp"]);
    expect(requested).toContain("/api/workspaces/ws-1/native-config/mcp");
    expect(requested).toContain("/api/workspaces/ws-1/native-config/lsp");
    expect(requested.some((path) => path.startsWith("/api/me/native-config"))).toBe(false);
    expect(dialog?.querySelector(".th-native-form-name")?.textContent).toBe("proj");
  });

  it("shows project automation only to owners", async () => {
    await mount();
    expect(document.querySelector('section[aria-labelledby="th-project-hooks"]')).not.toBeNull();

    await act(async () => root.unmount());
    root = createRoot(container);
    requested = [];
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), window.location.origin).pathname;
      requested.push(path);
      const doc = DOCS[path];
      return doc === undefined ? new Response(null, { status: 404 }) : jsonResponse(doc);
    });
    vi.stubGlobal("fetch", fetchMock);
    await mount({ ...WORKSPACE, role: "editor" });
    expect(document.querySelector('section[aria-labelledby="th-project-hooks"]')).toBeNull();
    expect(requested.some((path) => path.endsWith("/hooks"))).toBe(false);
  });

  it("closes Project Tooling before opening the project file editor", async () => {
    const onOpenProjectFiles = vi.fn();
    await mount(WORKSPACE, onOpenProjectFiles);
    const button = [...document.querySelectorAll("button")]
      .find((element) => element.textContent?.includes("Open project files"));
    expect(button).not.toBeUndefined();
    if (button === undefined) throw new Error("Missing native hook and rule editor action");

    await act(async () => button.click());

    const overlay = document.querySelector<HTMLElement>("#th-project-tooling-dialog")?.closest(".th-modal-overlay");
    expect(overlay?.getAttribute("data-state")).toBe("closing");
    expect(onOpenProjectFiles).not.toHaveBeenCalled();
    await act(async () => overlay?.dispatchEvent(new Event("animationend", { bubbles: true })));

    expect(onOpenProjectFiles).toHaveBeenCalledTimes(1);
    expect(onOpenProjectFiles).toHaveBeenCalledWith(WORKSPACE);
  });
});

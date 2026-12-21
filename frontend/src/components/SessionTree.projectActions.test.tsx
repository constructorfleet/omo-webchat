import { act } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../features/workspace/workspace";
import { SessionTree } from "./SessionTree";

type TreeProps = ComponentProps<typeof SessionTree>;

const owned: Workspace = { id: "ws-1", name: "Project", path: "/work/project", role: "owner", chats: [] };

describe("SessionTree project row actions", () => {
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
      <SessionTree
        workspaces={[workspace]}
        activeTerminalId={null}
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
        onOpenProjectFiles={() => undefined}
        notify={() => undefined}
        {...overrides}
      />,
    ));
  }

  const inlineLabels = (): (string | null)[] =>
    Array.from(container.querySelectorAll(".th-tree-workspace > .th-tree-node > .th-tree-actions > button"))
      .map((button) => button.getAttribute("aria-label"));

  it("keeps Add conversation inline and moves project actions behind More", () => {
    const onDeleteWorkspace = vi.fn();
    render(owned, { onDeleteWorkspace });

    expect(inlineLabels()).toEqual([
      "sidebar.ws.addTerminal",
      "sidebar.ws.moreActions",
    ]);
    const add = container.querySelector<HTMLButtonElement>("button[aria-label='sidebar.ws.addTerminal']")!;
    expect(add.querySelectorAll("path")).toHaveLength(2);
    const more = container.querySelector<HTMLButtonElement>("button[aria-controls='th-tree-overflow-ws-1']")!;
    expect(more.getAttribute("aria-haspopup")).toBe("menu");
    act(() => more.click());
    const items = Array.from(container.querySelectorAll<HTMLButtonElement>("#th-tree-overflow-ws-1 button"));
    expect(items.map((button) => button.textContent)).toEqual([
      "sidebar.ws.files",
      "sidebar.ws.share",
      "sidebar.ws.rename",
      "omoConfig.projectMenu",
      "sidebar.ws.tooling",
      "sidebar.ws.delete",
    ]);

    act(() => items.at(-1)?.click());
    expect(onDeleteWorkspace).toHaveBeenCalledWith(owned);
    expect(container.querySelector("#th-tree-overflow-ws-1")).toBeNull();
  });

  it("opens project automation from the owner's Tooling menu action", async () => {
    const response = (body: unknown): Response => new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://localhost").pathname;
      if (path.endsWith("/hooks")) {
        return response({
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
        });
      }
      if (path.endsWith("/native-config/mcp")) {
        return response({ path: "/work/project/.omo/agent/mcp.json", exists: false, content: "" });
      }
      if (path.endsWith("/native-config/lsp")) {
        return response({ path: "/work/project/.omo/lsp-client.json", exists: false, content: "" });
      }
      if (path.endsWith("/omo-config")) {
        return response({ path: "/work/project/.omo/omo.jsonc", exists: false, content: "{}", revision: "" });
      }
      if (path === "/api/omo-config/schema") return response({ type: "object", properties: {} });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(owned);
    act(() => container.querySelector<HTMLButtonElement>("button[aria-controls='th-tree-overflow-ws-1']")?.click());
    const tooling = Array.from(container.querySelectorAll<HTMLButtonElement>("#th-tree-overflow-ws-1 button"))
      .find((button) => button.textContent === "sidebar.ws.tooling");
    expect(tooling).not.toBeUndefined();
    if (tooling === undefined) throw new Error("Missing project tooling menu item");

    await act(async () => {
      tooling.click();
      await Promise.all(fetchMock.mock.results.flatMap((result) =>
        result.type === "return" ? [result.value] : [],
      ));
      await Promise.resolve();
    });
    expect(document.querySelector("#th-project-tooling-dialog")).not.toBeNull();
    expect(document.querySelector('section[aria-labelledby="th-project-hooks"]')).not.toBeNull();
    const projectConfig = document.querySelector<HTMLButtonElement>(
      '#th-project-tooling-dialog button[aria-controls="th-omo-config-dialog"]',
    );
    expect(projectConfig).not.toBeNull();
    if (projectConfig === null) throw new Error("Missing native OmO configuration action");

    await act(async () => projectConfig.click());
    const closingOverlay = document.querySelector<HTMLElement>('.th-modal-overlay[data-state="closing"]');
    expect(closingOverlay).not.toBeNull();
    expect(document.querySelector("#th-omo-config-dialog")).toBeNull();
    if (closingOverlay === null) throw new Error("Project tooling dialog did not begin closing");
    await act(async () => {
      closingOverlay.dispatchEvent(new Event("animationend", { bubbles: true }));
      await Promise.all(fetchMock.mock.results.flatMap((result) =>
        result.type === "return" ? [result.value] : [],
      ));
      await Promise.resolve();
    });
    expect(document.querySelector("#th-project-tooling-dialog")).toBeNull();
    expect(document.querySelector("#th-omo-config-dialog")).not.toBeNull();
  });

  it("draws New session as a compose glyph, not a bare plus", () => {
    render(owned);
    const add = container.querySelector("button[aria-label='sidebar.ws.addTerminal']");
    const paths = Array.from(add?.querySelectorAll("path") ?? []).map((path) => path.getAttribute("d"));
    expect(paths).toEqual([
      "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
      "M12 7v6M9 10h6",
    ]);
  });

  it("opens project files through the Files action", () => {
    const onOpenProjectFiles = vi.fn();
    render(owned, { onOpenProjectFiles });
    act(() => container.querySelector<HTMLButtonElement>("button[aria-controls='th-tree-overflow-ws-1']")?.click());
    const files = Array.from(container.querySelectorAll<HTMLButtonElement>("#th-tree-overflow-ws-1 [role='menuitem']"))
      .find((button) => button.textContent === "sidebar.ws.files");
    act(() => files?.click());
    expect(onOpenProjectFiles).toHaveBeenCalledWith(owned);
  });

  it("hides Files without a handler", () => {
    act(() => root.render(
      <SessionTree
        workspaces={[owned]}
        activeTerminalId={null}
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
        notify={() => undefined}
      />,
    ));
    expect(inlineLabels()).not.toContain("sidebar.ws.files");
  });

  it("gives editors New session, Files and a More menu with only omo config", () => {
    render({ ...owned, role: "editor" });
    expect(inlineLabels()).toEqual(["sidebar.ws.addTerminal", "sidebar.ws.moreActions"]);
    act(() => container.querySelector<HTMLButtonElement>("button[aria-controls='th-tree-overflow-ws-1']")?.click());
    expect(Array.from(container.querySelectorAll("#th-tree-overflow-ws-1 button")).map((b) => b.textContent))
      .toEqual(["sidebar.ws.files", "omoConfig.projectMenu", "sidebar.ws.tooling"]);
  });

  it.each([
    { followersCanReadFiles: false, expected: [] },
    { followersCanReadFiles: true, expected: ["sidebar.ws.moreActions"] },
  ])("shows followers Files only when file reading is shared ($followersCanReadFiles)", ({ followersCanReadFiles, expected }) => {
    render({ ...owned, role: "follower", followersCanReadFiles });
    expect(inlineLabels()).toEqual(expected);
  });

  it("hides Files after access is removed", () => {
    render({ ...owned, role: "follower", followersCanReadFiles: true, accessRemoved: true });
    expect(inlineLabels()).toEqual([]);
  });
});

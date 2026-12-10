import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { Root } from "react-dom/client";
import { App } from "./App";
import {
  emptyState,
  prepareAppEmptyState,
  renderApp as renderIntoRoot,
  teardownAppEmptyState,
} from "./App.testHarness";

vi.mock("./features/auth/auth", async () => (await import("./App.testHarness")).authMock);
vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return { ...actual, ...(await import("./App.testHarness")).apiMock };
});
vi.mock("./lib/chatWs", async () => (await import("./App.testHarness")).chatWsMock);
vi.mock("./features/split/useLayout", async () => (await import("./App.testHarness")).useLayoutMock);
vi.mock("./features/split/paneTree", async () => (await import("./App.testHarness")).paneTreeMock);
vi.mock("./features/split/SplitView", async () => (await import("./App.testHarness")).splitViewMock);
vi.mock("./features/split/ChatPane", async () => (await import("./App.testHarness")).chatPaneMock);
vi.mock("./components/Sidebar", async () => (await import("./App.testHarness")).sidebarMock);
vi.mock("./features/workspace/WorkspaceWizard", async () => (await import("./App.testHarness")).workspaceWizardMock);
vi.mock("./components/NewChatDialog", async () => (await import("./App.testHarness")).newChatDialogMock);
vi.mock("./features/workspace/useWorkspaces", async () => (await import("./App.testHarness")).useWorkspacesMock);
vi.mock("./features/terminal/terminal", async () => (await import("./App.testHarness")).terminalMock);
vi.mock("./lib/useMediaQuery", async () => (await import("./App.testHarness")).useMediaQueryMock);
vi.mock("./features/projectFiles/ProjectFilesDialog", () => ({
  ProjectFilesDialog: ({ workspace, readOnly, onClose }: {
    workspace: { readonly id: string };
    readOnly: boolean;
    onClose: () => void;
  }) => (
    <div data-testid="project-files" data-ws={workspace.id} data-read-only={String(readOnly)}>
      <button type="button" onClick={onClose}>Close files</button>
    </div>
  ),
}));

describe("App project files dialog", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ({ container, root } = prepareAppEmptyState());
    emptyState.workspaces = [
      { id: "ws-1", name: "one", path: "/one", chats: [] },
      { id: "ws-2", name: "two", path: "/two", role: "follower", chats: [] },
    ];
  });

  afterEach(() => {
    teardownAppEmptyState({ container, root });
  });

  function click(label: string): Promise<void> {
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((candidate) => candidate.textContent === label);
    return act(async () => button?.click());
  }

  it("opens for the chosen project and unmounts on close", async () => {
    await renderIntoRoot(root, <App />);
    await click("Files ws-1");
    const dialog = container.querySelector("[data-testid=project-files]");
    expect(dialog?.getAttribute("data-ws")).toBe("ws-1");
    expect(dialog?.getAttribute("data-read-only")).toBe("false");
    await click("Close files");
    expect(container.querySelector("[data-testid=project-files]")).toBeNull();
  });

  it("opens read-only for followers", async () => {
    await renderIntoRoot(root, <App />);
    await click("Files ws-2");
    expect(container.querySelector("[data-testid=project-files]")?.getAttribute("data-read-only")).toBe("true");
  });
});

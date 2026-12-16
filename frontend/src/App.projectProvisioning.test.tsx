import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { Root } from "react-dom/client";
import { App } from "./App";
import en from "./i18n/locales/en.json";
import { ApiError } from "./lib/api";
import {
  emptyState,
  prepareAppEmptyState,
  renderApp as renderIntoRoot,
  teardownAppEmptyState,
} from "./App.testHarness";

vi.mock("./features/auth/auth", async () => (await import("./App.testHarness")).authMock);
vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return { ...actual, ...(await import("./App.testHarness")).apiMock, apiErrorCode: actual.apiErrorCode };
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

describe("App chat creation on a provisioning project", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ({ container, root } = prepareAppEmptyState());
    emptyState.workspaces = [{ id: "ws-1", name: "one", path: "/one", status: "provisioning", chats: [] }];
  });

  afterEach(() => {
    teardownAppEmptyState({ container, root });
  });

  async function addChat(error: Error): Promise<string | null | undefined> {
    emptyState.createTerminal.mockRejectedValueOnce(error);
    await renderIntoRoot(root, <App />);
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((candidate) => candidate.textContent === "Add chat ws-1");
    await act(async () => button?.click());
    await act(async () => container.querySelector<HTMLButtonElement>("[data-new-chat-create]")?.click());
    return container.querySelector(".th-toast--error")?.textContent;
  }

  it("explains a 409 project_provisioning instead of the generic error", async () => {
    const toast = await addChat(new ApiError(409, "project provisioning is incomplete", {
      error: "project provisioning is incomplete",
      code: "project_provisioning",
    }));
    expect(toast).toBe(en["toast.projectProvisioning"]);
  });

  it("keeps the generic error for other failures", async () => {
    const toast = await addChat(new ApiError(500, "boom", { error: "boom" }));
    expect(toast).toBe(en["toast.error"]);
  });
});

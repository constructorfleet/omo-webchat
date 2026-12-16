import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LayoutApi } from "../split/useLayout";
import { PROVISIONING_POLL_MS, useWorkspaces } from "./useWorkspaces";
import { listWorkspaceSessions, listWorkspaces, retryProjectProvisioning } from "./workspace";
import type { Workspace } from "./workspace";

vi.mock("./workspace", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./workspace")>();
  return {
    ...actual,
    listWorkspaceSessions: vi.fn(),
    listWorkspaces: vi.fn(),
    retryProjectProvisioning: vi.fn(),
  };
});

const layout: LayoutApi = {
  root: { kind: "leaf", id: "pane-1", sessionId: null },
  focusedPaneId: "pane-1",
  placed: new Set(),
  restored: true,
  focusPane: vi.fn(),
  hasPane: vi.fn(() => true),
  assignSession: vi.fn(),
  split: vi.fn(),
  closePane: vi.fn(),
  changeRatio: vi.fn(),
  unplaceSession: vi.fn(),
  focusSession: vi.fn(() => false),
};

const base: Workspace = { id: "ws-1", name: "Project", path: "/work/project", role: "owner", chats: [] };
const provisioning: Workspace = { ...base, status: "provisioning" };
const failed: Workspace = { ...base, status: "failed", provisioningError: "setfacl failed" };
const ready: Workspace = { ...base, status: "ready" };

describe("useWorkspaces project provisioning", () => {
  let root: Root;
  let container: HTMLDivElement;
  let latest: ReturnType<typeof useWorkspaces> | undefined;
  let notify: ReturnType<typeof vi.fn<(msg: string, kind?: string) => void>>;

  function Probe(): ReactElement {
    latest = useWorkspaces({
      notify,
      t: (key) => key,
      layout,
      confirm: async () => true,
      discoveryEnabled: true,
    });
    return <div />;
  }

  async function mount(): Promise<ReturnType<typeof useWorkspaces>> {
    await act(async () => root.render(<Probe />));
    await act(async () => latest?.load());
    if (latest === undefined) throw new Error("Workspace hook did not mount");
    return latest;
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    notify = vi.fn();
    vi.mocked(listWorkspaces).mockReset();
    vi.mocked(retryProjectProvisioning).mockReset();
    vi.mocked(listWorkspaceSessions).mockReset().mockResolvedValue({ items: [], nextCursor: "" });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    latest = undefined;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("polls the catalog while a project provisions and stops once it is ready", async () => {
    vi.mocked(listWorkspaces)
      .mockResolvedValueOnce([provisioning])
      .mockResolvedValueOnce([provisioning])
      .mockResolvedValueOnce([ready]);
    await mount();
    expect(listWorkspaces).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTimeAsync(PROVISIONING_POLL_MS));
    expect(listWorkspaces).toHaveBeenCalledTimes(2);
    expect(latest?.workspaces[0]?.status).toBe("provisioning");

    await act(async () => vi.advanceTimersByTimeAsync(PROVISIONING_POLL_MS));
    expect(listWorkspaces).toHaveBeenCalledTimes(3);
    expect(latest?.workspaces[0]?.status).toBe("ready");

    await act(async () => vi.advanceTimersByTimeAsync(PROVISIONING_POLL_MS * 3));
    expect(listWorkspaces).toHaveBeenCalledTimes(3);
  });

  it("does not poll when every project is ready or has no status", async () => {
    vi.mocked(listWorkspaces).mockResolvedValue([base]);
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(PROVISIONING_POLL_MS * 3));
    expect(listWorkspaces).toHaveBeenCalledTimes(1);
  });

  it("retries a failed project, clears the error and resumes polling", async () => {
    vi.mocked(listWorkspaces).mockResolvedValueOnce([failed]).mockResolvedValue([provisioning]);
    vi.mocked(retryProjectProvisioning).mockResolvedValue(provisioning);
    const hook = await mount();
    expect(latest?.workspaces[0]?.provisioningError).toBe("setfacl failed");

    await act(async () => hook.handleRetryProvisioning(failed));

    expect(retryProjectProvisioning).toHaveBeenCalledWith("ws-1");
    expect(latest?.workspaces[0]?.status).toBe("provisioning");
    expect(latest?.workspaces[0]).not.toHaveProperty("provisioningError");
    const afterRetry = vi.mocked(listWorkspaces).mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(PROVISIONING_POLL_MS));
    expect(vi.mocked(listWorkspaces).mock.calls.length).toBeGreaterThan(afterRetry);
    expect(notify).not.toHaveBeenCalled();
  });

  it("reports a failed retry request", async () => {
    vi.mocked(listWorkspaces).mockResolvedValue([failed]);
    vi.mocked(retryProjectProvisioning).mockRejectedValue(new Error("boom"));
    const hook = await mount();

    await act(async () => hook.handleRetryProvisioning(failed));

    expect(notify).toHaveBeenCalledWith("toast.projectRetryFailed", "error");
    expect(latest?.workspaces[0]?.status).toBe("failed");
  });
});

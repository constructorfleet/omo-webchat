import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { WorkspaceStorage } from "./WorkspaceStorage";

const { getWorkspaceStorageMock } = vi.hoisted(() => ({ getWorkspaceStorageMock: vi.fn() }));

vi.mock("../system/system", () => ({ getWorkspaceStorage: getWorkspaceStorageMock }));

const measuredUsage = {
  measuredAt: "2026-12-15T10:20:30.000Z",
  enforcement: "unbounded",
  shared: { state: "measured", logicalBytes: 1024 },
  runtime: { state: "measured", logicalBytes: 0 },
  home: { state: "not-scoped", logicalBytes: null },
  skippedSymlinks: 0,
  filesystems: [{
    kind: "shared",
    state: "measured",
    totalBytes: 1000,
    availableBytes: 80,
    utilization: 0.92,
    warning: true,
  }],
};

const unknownUsage = {
  measuredAt: "2026-12-15T10:20:30.000Z",
  enforcement: "unrecognized",
  shared: { state: "unrecognized", logicalBytes: null },
  runtime: { state: "not-scoped", logicalBytes: null },
  home: { state: "unavailable", logicalBytes: null },
  skippedSymlinks: 0,
  filesystems: [],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("WorkspaceStorage", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    getWorkspaceStorageMock.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows measured zero, unscoped and unavailable separately with advisory pressure", async () => {
    const pending = deferred<typeof measuredUsage>();
    getWorkspaceStorageMock.mockReturnValue(pending.promise);

    await act(async () => {
      root.render(
        <WorkspaceStorage
          workspace={{ id: "ws-owner", name: "Project" }}
          onClose={() => undefined}
        />,
      );
    });

    expect(getWorkspaceStorageMock).toHaveBeenCalledWith("ws-owner", expect.anything());
    await act(async () => {
      pending.resolve(measuredUsage);
      await pending.promise;
    });
    expect(document.body.querySelector('time[datetime="2026-12-15T10:20:30.000Z"]')).not.toBeNull();
    expect(document.body.textContent).toContain("1.0 KiB");
    expect(document.body.textContent).toContain("0 B");
    expect(document.body.textContent).toContain("stats.storage.notScoped");
    expect(document.body.textContent).toContain("stats.storage.capacityWarning");
    expect(document.body.textContent).toContain("stats.storage.unbounded");
    expect(document.body.textContent).not.toContain("/private/project");
    expect(document.body.textContent).not.toContain("private-chat-name");
  });

  it("does not query storage without a selected workspace", () => {
    act(() => {
      root.render(<WorkspaceStorage workspace={null} onClose={() => undefined} />);
    });

    expect(getWorkspaceStorageMock).not.toHaveBeenCalled();
  });

  it("keeps unknown measurements and empty capacity distinct from measured zero", async () => {
    const pending = deferred<typeof unknownUsage>();
    getWorkspaceStorageMock.mockReturnValue(pending.promise);

    await act(async () => {
      root.render(
        <WorkspaceStorage
          workspace={{ id: "ws-owner", name: "Project" }}
          onClose={() => undefined}
        />,
      );
    });

    expect(document.body.textContent).toContain("stats.storage.loading");
    await act(async () => {
      pending.resolve(unknownUsage);
      await pending.promise;
    });
    const sharedRow = Array.from(document.body.querySelectorAll("dt"))
      .find((label) => label.textContent === "stats.storage.shared")?.parentElement;
    expect(sharedRow?.querySelector("dd")?.textContent).toBe("stats.storage.unknown");
    expect(document.body.textContent).toContain("stats.storage.notScoped");
    expect(document.body.textContent).toContain("stats.storage.unavailable");
    expect(document.body.textContent).toContain("stats.storage.noVolumes");
    expect(document.body.textContent).not.toContain("0 B");
  });

  it("shows a generic error rather than a private server path", async () => {
    const pending = deferred<typeof measuredUsage>();
    getWorkspaceStorageMock.mockReturnValue(pending.promise);

    await act(async () => {
      root.render(
        <WorkspaceStorage
          workspace={{ id: "ws-owner", name: "Project" }}
          onClose={() => undefined}
        />,
      );
    });

    await act(async () => {
      pending.reject(new Error("/private/workspace"));
      await pending.promise.catch(() => undefined);
    });
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("stats.storage.error");
    expect(document.body.textContent).not.toContain("/private/workspace");
  });
});

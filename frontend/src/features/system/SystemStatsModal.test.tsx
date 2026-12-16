import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { SystemStatsModal } from "./SystemStatsModal";
import { getSystemStats } from "./system";
import type { SystemStats } from "./system";

const { getUserStorageMock } = vi.hoisted(() => ({ getUserStorageMock: vi.fn() }));

vi.mock("./system", () => ({ getSystemStats: vi.fn(), getUserStorage: getUserStorageMock }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

const stats: SystemStats = {
  cpuPercent: 1,
  memUsedBytes: 1,
  memTotalBytes: 2,
  memPercent: 50,
  numGoroutine: 1,
  goHeapAllocBytes: 1,
  uptimeSeconds: 1,
  os: "linux",
  arch: "amd64",
  numCpu: 1,
};

describe("SystemStatsModal polling", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    vi.clearAllMocks();
    getUserStorageMock.mockReset();
    getUserStorageMock.mockReturnValue(new Promise(() => undefined));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does not start another poll until the current request settles", async () => {
    const pending = deferred<SystemStats>();
    const getStats = vi.mocked(getSystemStats);
    getStats.mockReturnValueOnce(pending.promise).mockReturnValue(new Promise<SystemStats>(() => undefined));

    act(() => {
      root.render(<SystemStatsModal open onClose={() => undefined} />);
    });
    expect(getStats).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(getStats).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(stats);
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(getStats).toHaveBeenCalledTimes(2);
  });

  it("loads user storage once per open instead of rescanning on the system poll", async () => {
    const getStats = vi.mocked(getSystemStats);
    getStats.mockResolvedValue(stats);
    const userStorage = {
      measuredAt: "2026-12-15T10:20:30.000Z",
      enforcement: "unbounded",
      shared: { state: "not-scoped", logicalBytes: null },
      runtime: { state: "measured", logicalBytes: 0 },
      home: { state: "unavailable", logicalBytes: null },
      skippedSymlinks: 0,
      filesystems: [{
        kind: "home",
        state: "unavailable",
        totalBytes: null,
        availableBytes: null,
        utilization: null,
        warning: false,
      }],
    };
    const pendingStorage = deferred<typeof userStorage>();
    getUserStorageMock.mockReturnValue(pendingStorage.promise);

    await act(async () => {
      root.render(<SystemStatsModal open onClose={() => undefined} />);
    });

    expect(getUserStorageMock).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("stats.storage.loading");
    await act(async () => {
      pendingStorage.resolve(userStorage);
      await pendingStorage.promise;
    });
    expect(document.body.querySelector('time[datetime="2026-12-15T10:20:30.000Z"]')).not.toBeNull();
    expect(document.body.textContent).toContain("0 B");
    expect(document.body.textContent).toContain("stats.storage.unbounded");
    expect(document.body.textContent).toContain("stats.storage.unavailable");

    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(getUserStorageMock).toHaveBeenCalledTimes(1);
  });
});

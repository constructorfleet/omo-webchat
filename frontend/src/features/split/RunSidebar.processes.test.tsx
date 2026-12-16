import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityState,
  click,
  idleChatProcesses,
  makeTask,
  mountRunSidebar,
  renderSidebar,
  unmountRunSidebar,
  type RunSidebarHarness,
} from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";
import type { ProcessSnapshot } from "./processParse";
import { runningProcessCount } from "./processParse";
import type { ChatProcesses } from "./useChatProcesses";

const snapshot: ProcessSnapshot = {
  at: Date.now(),
  owners: [
    {
      sessionId: "root",
      depth: 0,
      processes: [
        { id: "bash_1", kind: "monitor", status: "running", command: "tail -f ci/webhook.log", startedAtMs: Date.now() - 62 * 60_000, paused: false, persistent: false },
      ],
    },
    {
      sessionId: "child",
      parentSessionId: "root",
      taskId: "t-patch",
      depth: 1,
      processes: [
        { id: "bash_2", kind: "shell", status: "running", command: "./replay-webhooks.sh --events 5000", startedAtMs: Date.now() - 252_000, paused: false, persistent: false },
        { id: "bash_3", kind: "terminal", status: "running", command: "bash", paused: false, persistent: false },
        { id: "bash_4", kind: "shell", status: "exited", command: "make verifier", exitCode: 2, startedAtMs: 1_000, endedAtMs: 20_000, paused: false, persistent: false },
      ],
    },
  ],
};

function processesWith(overrides: Partial<ChatProcesses> = {}): ChatProcesses {
  return { ...idleChatProcesses, snapshot, runningCount: runningProcessCount(snapshot), ...overrides };
}

async function confirmDialog(): Promise<void> {
  const confirm = requireElement(document.querySelector<HTMLButtonElement>(".th-confirm .th-btn--danger"), "confirm button");
  await act(async () => {
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

describe("RunSidebar processes", () => {
  let harness: RunSidebarHarness;

  beforeEach(() => {
    harness = mountRunSidebar();
  });

  afterEach(async () => {
    await unmountRunSidebar(harness);
    vi.restoreAllMocks();
  });

  it("groups processes by owner, naming task owners from the task roster", () => {
    renderSidebar(harness, activityState({ tasks: [makeTask({ taskId: "t-patch", name: "patch" })] }), { processes: processesWith() });

    const owners = [...harness.container.querySelectorAll("[data-process-owner]")].map((owner) => ({
      name: owner.querySelector(".th-processes-owner-name")?.textContent,
      processes: [...owner.querySelectorAll("[data-process]")].map((row) => row.getAttribute("data-process")),
    }));
    expect(owners).toEqual([
      { name: "run.thisChat", processes: ["bash_1"] },
      { name: "patch", processes: ["bash_2", "bash_3", "bash_4"] },
    ]);
    expect(harness.container.querySelector("[data-run-chip='processes'] .th-run-chip-count")?.textContent).toBe("3");
    const exited = requireElement(harness.container.querySelector("[data-process='bash_4']"), "exited row");
    expect(exited.getAttribute("data-process-status")).toBe("exited");
    expect(exited.textContent).toContain("make verifier");
  });

  it("shows the panel for a chat with processes but no other activity", () => {
    renderSidebar(harness, activityState(), { processes: processesWith() });
    expect(harness.container.querySelector("[data-run-section='processes']")).not.toBeNull();
    expect(harness.container.querySelector("[data-run-section='agents']")).toBeNull();
  });

  it("terminates one process after confirmation", async () => {
    const terminate = vi.fn(async () => undefined);
    renderSidebar(harness, activityState(), { processes: processesWith({ terminate }), canTerminateProcesses: true });

    click(requireElement(harness.container.querySelector("[data-process-terminate='bash_2']"), "terminate button"));
    expect(terminate).not.toHaveBeenCalled();
    await confirmDialog();
    expect(terminate).toHaveBeenCalledWith("child", "bash_2");
  });

  it("terminates every running process of one task", async () => {
    const terminate = vi.fn(async () => undefined);
    renderSidebar(harness, activityState(), { processes: processesWith({ terminate }), canTerminateProcesses: true });

    const child = requireElement(harness.container.querySelector("[data-process-owner='child']"), "child owner");
    click(requireElement(child.querySelector("[data-process-terminate-all]"), "terminate all"));
    await confirmDialog();
    expect(terminate).toHaveBeenCalledWith("child", undefined);
  });

  it("offers no terminate actions to a follower", () => {
    renderSidebar(harness, activityState(), { processes: processesWith(), canTerminateProcesses: false });
    expect(harness.container.querySelector("[data-process-terminate]")).toBeNull();
    expect(harness.container.querySelector("[data-process-terminate-all]")).toBeNull();
  });

  it("filters by kind and peeks a running process's output", async () => {
    const peek = vi.fn(async () => ({ id: "bash_2", running: true, output: "progress 3120/5000" }));
    renderSidebar(harness, activityState(), { processes: processesWith({ peek }) });

    click(requireElement(harness.container.querySelector("[data-processes-filter='monitor']"), "monitor filter"));
    expect([...harness.container.querySelectorAll("[data-process]")].map((row) => row.getAttribute("data-process"))).toEqual(["bash_1"]);
    click(requireElement(harness.container.querySelector("[data-processes-filter='all']"), "all filter"));

    await act(async () => {
      requireElement(harness.container.querySelector("[data-process='bash_2'] .th-process-main"), "row")
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(peek).toHaveBeenCalledWith("child", "bash_2");
    expect(harness.container.querySelector("[data-process-output]")?.textContent).toBe("progress 3120/5000");
  });

  it("explains an engine without process control", () => {
    renderSidebar(harness, activityState({ tasks: [makeTask()] }), { processes: processesWith({ available: false, snapshot: null, runningCount: 0 }) });
    expect(harness.container.querySelector("[data-processes-unavailable]")).not.toBeNull();
  });
});

describe("RunSidebar process call-out", () => {
  let harness: RunSidebarHarness;

  beforeEach(() => {
    harness = mountRunSidebar();
  });

  afterEach(async () => {
    await unmountRunSidebar(harness);
    vi.restoreAllMocks();
  });

  it("opens a failed process in the detail dialog with its kind, status, run time, exit banner and output", async () => {
    const peek = vi.fn<ChatProcesses["peek"]>().mockResolvedValue({ id: "bash_4", running: false, output: "make: *** [verifier] Error 2\n" });
    renderSidebar(harness, activityState({ tasks: [makeTask({ taskId: "t-patch", name: "patch" })] }), { processes: processesWith({ peek }) });

    await act(async () => {
      requireElement(harness.container.querySelector<HTMLButtonElement>("[data-process-callout='bash_4']"), "call-out").click();
      await Promise.resolve();
    });

    const dialog = requireElement(document.body.querySelector<HTMLElement>("[data-run-detail]"), "detail dialog");
    expect(peek).toHaveBeenCalledWith("child", "bash_4");
    const title = requireElement(dialog.querySelector("h2"), "process title").textContent;
    expect(title).toContain("bash_4");
    expect(title).toContain("processes.kind.shell");
    expect(title).toContain("processes.status.exited");
    expect(title).toContain("19s");
    expect(title).not.toContain("make verifier");
    expect(dialog.querySelector("[data-run-detail-invocation]")?.textContent).toBe("make verifier");
    expect(dialog.querySelector("[data-run-detail-kind]")?.textContent).toBe("processes.kind.shell");
    expect(dialog.querySelector("[data-run-detail-status]")?.getAttribute("data-run-detail-status")).toBe("error");
    expect(dialog.querySelector("[data-run-detail-duration]")?.textContent).toBe("19s");
    expect(dialog.querySelector("[data-run-detail-error]")?.textContent).toContain("processes.exitCode");
    expect(dialog.querySelector("[data-run-detail-output]")?.textContent).toBe("make: *** [verifier] Error 2\n");
  });

  it("keeps the last screen when an exit snapshot triggers an empty final peek", async () => {
    const peek = vi.fn<ChatProcesses["peek"]>()
      .mockResolvedValueOnce({ id: "bash_1", running: true, output: "CI finished" })
      .mockResolvedValue({ id: "bash_1", running: false, output: "" });
    renderSidebar(harness, activityState(), { processes: processesWith({ peek }) });
    await act(async () => {
      requireElement(harness.container.querySelector<HTMLButtonElement>("[data-process-callout='bash_1']"), "monitor").click();
    });
    const dialog = requireElement(document.querySelector("[data-run-detail]"), "detail dialog");
    expect(dialog.querySelector("[data-run-detail-output]")?.textContent).toBe("CI finished");

    const exited = {
      ...snapshot,
      owners: snapshot.owners.map(owner => ({
        ...owner,
        processes: owner.processes.map(p => p.id === "bash_1" ? { ...p, status: "exited" as const } : p),
      })),
    };
    await act(async () => {
      renderSidebar(harness, activityState(), { processes: processesWith({ peek, snapshot: exited }) });
    });
    expect(dialog.querySelector("[data-run-detail-status]")?.textContent).toBe("processes.status.exited");
    expect(dialog.querySelector("[data-run-detail-output]")?.textContent).toBe("CI finished");
  });
});

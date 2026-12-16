import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityState,
  click,
  iso,
  makeDag,
  makeTask,
  mountRunSidebar,
  renderSidebar,
  unmountRunSidebar,
  type RunSidebarHarness,
} from "./RunSidebar.support";
import { i18n, requireElement } from "./chatPaneTestHarness";

/** Renders the interpolation vars for the keys under test; keys otherwise. */
const formatVarsT = (key: string, vars?: Readonly<Record<string, string | number>>): string => {
  if (key === "activity.tokensPerSecond") return `${String(vars?.["n"])} tok/s`;
  if (key === "activity.agentCounts") return `${String(vars?.["running"])} running / ${String(vars?.["done"])} done`;
  return key;
};

describe("RunSidebar", () => {
  let harness: RunSidebarHarness;

  beforeEach(() => {
    harness = mountRunSidebar();
  });

  afterEach(async () => {
    await unmountRunSidebar(harness);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows each agent's model in its run panel row and none when unknown", () => {
    renderSidebar(
      harness,
      activityState({
        tasks: [
          makeTask({ taskId: "known", name: "Known", model: "anthropic/claude-opus-4" }),
          makeTask({ taskId: "unknown", name: "Unknown" }),
        ],
      }),
    );
    const rows = [...harness.container.querySelectorAll(".th-activity-agent")];
    expect(rows.map((row) => row.querySelector("[data-subagent-model]")?.textContent ?? null).sort())
      .toEqual(["anthropic/claude-opus-4", null]);
  });

  it("orders agents and DAGs live-first with newest starts within each group", () => {
    renderSidebar(
      harness,
      activityState({
        tasks: [
          makeTask({ taskId: "completed-old", name: "Completed old", status: "completed", createdAt: iso(300_000) }),
          makeTask({ taskId: "running-old", name: "Running old", createdAt: iso(200_000) }),
          makeTask({ taskId: "completed-new", name: "Completed new", status: "completed", createdAt: iso(100_000) }),
          makeTask({ taskId: "running-new", name: "Running new", createdAt: iso(50_000) }),
        ],
        dags: [
          makeDag({ runId: "dag-completed-old", name: "DAG completed old", status: "completed", createdAt: iso(300_000) }),
          makeDag({ runId: "dag-running-old", name: "DAG running old", createdAt: iso(200_000) }),
          makeDag({ runId: "dag-completed-new", name: "DAG completed new", status: "completed", createdAt: iso(100_000) }),
          makeDag({ runId: "dag-running-new", name: "DAG running new", createdAt: iso(50_000) }),
        ],
      }),
    );


    const agentNames = [...harness.container.querySelectorAll(".th-activity-agent-name")].map((row) => row.textContent);
    // Workflow nodes share the roster: live work leads, with newest starts
    // first and task rows ahead of node rows on ties.
    expect(agentNames).toEqual([
      "Running new",
      "DAG running new",
      "DAG completed new",
      "Running old",
      "DAG running old",
      "DAG completed old",
      "DAG running new",
      "DAG running new",
      "Completed new",
      "DAG completed new",
      "DAG completed new",
      "DAG running old",
      "DAG running old",
      "Completed old",
      "DAG completed old",
      "DAG completed old",
    ]);
    const dagNames = [...harness.container.querySelectorAll(".th-activity-dag-name")].map((row) => row.textContent);
    expect(dagNames).toEqual(["DAG running new", "DAG running old", "DAG completed new", "DAG completed old"]);
  });

  it("shows agent rows with summary name, status chip, current tool, turns and last activity", () => {
    renderSidebar(
      harness,
      activityState({
        tasks: [makeTask({ taskSummary: "Survey the repo", liveProgress: { currentTool: "ripgrep", turns: 7 } })],
      }),
    );

    const row = requireElement(harness.container.querySelector(".th-activity-agent"), "agent row");
    expect(row.textContent).toContain("Survey the repo");
    expect(row.textContent).toContain("ripgrep");
    expect(row.textContent).toContain("activity.turns");
    expect(row.querySelector("[data-agent-duration]")?.textContent).toBe("3m");
    expect(row.textContent).toContain("activity.status.running");
  });

  it("prefixes agent rows with their route and omits it when absent", () => {
    renderSidebar(
      harness,
      activityState({
        tasks: [
          makeTask({ taskId: "routed", agentType: "explore", taskSummary: "Survey the repo" }),
          makeTask({ taskId: "unrouted", name: "Plain agent", taskSummary: "No route" }),
        ],
      }),
    );

    const names = [...harness.container.querySelectorAll(".th-activity-agent-name")];
    const tasks = [...harness.container.querySelectorAll(".th-activity-agent-task")];
    expect(names[0]?.textContent).toBe("explore");
    expect(tasks[0]?.textContent).toBe("Survey the repo");
    expect(names[1]?.textContent).toBe("Plain agent");
    expect(tasks[1]?.textContent).toBe("No route");
  });

  it("shows each agent as a task card with elapsed duration, progress, and an open action", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(iso(0)));
    const openTask = vi.fn();
    renderSidebar(harness, activityState({
      tasks: [makeTask({ taskSummary: "Locate the run panel overlap", createdAt: iso(19_000) })],
    }), { onOpenTask: openTask });

    const card = requireElement(harness.container.querySelector(".th-activity-agent"), "agent card");
    expect(card.querySelector(".th-activity-agent-task")?.textContent).toBe("Locate the run panel overlap");
    expect(card.querySelector("[data-agent-duration]")?.textContent).toBe("19s");
    expect(card.querySelector(".th-activity-agent-progress")).not.toBeNull();
    const open = requireElement(card.querySelector<HTMLButtonElement>("[data-agent-open='t1']"), "open agent action");
    click(open);
    expect(openTask).toHaveBeenCalledWith("t1");
  });

  it("shows elapsed duration for terminal agents without a running-age label", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(iso(0)));
    renderSidebar(
      harness,
      activityState({
        tasks: [makeTask(), makeTask({ taskId: "done", status: "completed", createdAt: iso(19_000) })],
      }),
    );

    const doneRow = [...harness.container.querySelectorAll(".th-activity-agent")].find((row) =>
      row.textContent?.includes("activity.status.completed"));
    expect(doneRow).toBeDefined();
    expect(doneRow?.querySelector("[data-agent-duration]")?.textContent).toBe("19s");
  });













  it("renders the last assistant line, a compact tok/s rate, and the tool call count", () => {
    vi.spyOn(i18n, "t").mockImplementation(formatVarsT);
    renderSidebar(harness, activityState({
              tasks: [
                makeTask({
                  liveProgress: {
                    currentTool: "ripgrep",
                    turns: 4,
                    lastAssistantLine: "Patching useChatSession.ts",
                    tokensPerSecond: 6589,
                    toolCalls: 12,
                  },
                }),
              ],
            }));

    const row = requireElement(harness.container.querySelector(".th-activity-agent"), "agent row");
    const lastLine = requireElement(
      row.querySelector(".th-activity-agent-lastline"),
      "last assistant line",
    );
    expect(lastLine.textContent).toBe("Patching useChatSession.ts");
    expect(row.textContent).toContain("6.6k tok/s");
    expect(row.textContent).toContain("activity.toolCalls");
    expect(row.textContent).toContain("12");
  });

  it("omits the live progress fields the stream has not provided", () => {
    renderSidebar(harness, activityState({ tasks: [makeTask()] }));

    const row = requireElement(harness.container.querySelector(".th-activity-agent"), "agent row");
    expect(row.querySelector(".th-activity-agent-lastline")).toBeNull();
    expect(row.textContent).not.toContain("tok/s");
    expect(row.textContent).not.toContain("activity.toolCalls");
  });

  it("shows running and done roster counts in the agents section header", () => {
    vi.spyOn(i18n, "t").mockImplementation(formatVarsT);
    renderSidebar(harness, activityState({
              tasks: [
                makeTask({ taskId: "a" }),
                makeTask({ taskId: "b", updatedAt: iso(45_000) }),
                makeTask({ taskId: "pending", status: "pending" }),
                makeTask({ taskId: "c", status: "completed" }),
                makeTask({ taskId: "d", status: "failed" }),
                makeTask({ taskId: "cancelled", status: "cancelled" }),
              ],
            }));

    // P5: the compact roster count lives in the Subagents header chip.
    const counts = requireElement(
      harness.container.querySelector('[data-run-chip="agents"] .th-run-chip-count'),
      "agents roster counts",
    );
    expect(counts.textContent).toBe("2/6");
  });

  it("advances live ages once per second and stops ticking after work becomes terminal", () => {
    // Count the age interval, not React/ResizeObserver microtask scheduling.
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const startedAt = new Date("2026-01-01T00:00:00.000Z");
    vi.setSystemTime(new Date(startedAt.getTime() + 5_000));
    const liveTask = makeTask({
      createdAt: startedAt.toISOString(),
      updatedAt: startedAt.toISOString(),
      liveProgress: {},
    });
    const renderWithStatus = (status: string): void => {
      vi.spyOn(i18n, "t").mockImplementation((key, vars) =>
        key === "activity.duration" ? `Duration ${String(vars?.["n"])}` : key);
      renderSidebar(harness, activityState({ tasks: [{ ...liveTask, status }] }));
    };

    renderWithStatus("running");

    const age = (): string | null =>
      harness.container.querySelector(".th-activity-agent-meta")?.textContent ?? null;
    expect(age()).toBe("5s");
    expect(vi.getTimerCount()).toBe(1);

    act(() => vi.advanceTimersByTime(2_000));
    expect(age()).toBe("7s");

    renderWithStatus("completed");
    expect(vi.getTimerCount()).toBe(0);
  });
});

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  click,
  mountRunSidebar,
  renderSidebar,
  unmountRunSidebar,
  type RunSidebarHarness,
} from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";
import { applyActivityEvent, emptyActivityState } from "./activityState";

const source = { wsId: "ws", chatId: "chat", connected: false };
const dagSnapshot = {
  parent_session_id: "parent",
  truncated_runs: true,
  runs: [{
    run_id: "run-69",
    run_key: "release",
    name: "Release plan",
    status: "running",
    updated_at: "2026-12-11T10:00:00Z",
    counts: { total: 3, pending: 0, blocked: 0, scheduled: 0, running: 1, completed: 2, failed: 0, cancelled: 0, skipped: 0 },
    nodes: [
      { id: "build", label: "Build", prompt: "Build the application", depends_on: [], state: "completed" },
      { id: "test", label: "Test", prompt: "Run the regression suite", depends_on: [], state: "completed" },
      { id: "release", label: "Release", prompt: "Publish the verified build", depends_on: ["build", "test"], state: "running" },
    ],
    edges: [{ from: "build", to: "release" }, { from: "test", to: "release" }],
    waves: [],
  }],
};

let harness: RunSidebarHarness;
let requests: string[];

describe("RunSidebar DAG issue #69", () => {
  beforeEach(() => {
    harness = mountRunSidebar();
    requests = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      requests.push(String(input));
      return new Response(JSON.stringify({ runs: [], next_cursor: null }));
    }));
  });

  afterEach(async () => {
    await unmountRunSidebar(harness);
  });

  it("shows a complete live graph when run membership is truncated and catalog is empty", async () => {
    const activities = applyActivityEvent(emptyActivityState(), "omo.dag.updated", dagSnapshot);
    expect(activities.dags.get("run-69")?.nodes).toHaveLength(3);
    expect(activities.dags.get("run-69")?.truncated).toBe(true);
    expect(activities.dags.get("run-69")?.graphTruncated).toBe(false);
    renderSidebar(harness, activities, { dagSource: source });

    expect(harness.container.querySelectorAll(".th-activity-gnode")).toHaveLength(3);
    expect(harness.container.querySelectorAll(".th-activity-gedge")).toHaveLength(2);

    await act(async () => {
      click(requireElement(harness.container.querySelector("[data-run-expand]"), "expand DAG"));
    });

    const dialog = requireElement(document.body.querySelector("[data-run-dag-dialog]"), "expanded DAG dialog");
    expect(dialog.querySelectorAll(".th-activity-gnode")).toHaveLength(3);
    expect(dialog.querySelectorAll(".th-activity-gedge")).toHaveLength(2);
    expect(dialog.textContent).toContain("Release plan");
    expect(requests).toHaveLength(1);

    await act(async () => {
      click(requireElement(dialog.querySelector("[data-run-dag-refresh]"), "DAG refresh"));
    });
    expect(requests).toHaveLength(2);

    act(() => {
      click(requireElement(document.body.querySelector(".th-modal-close"), "DAG dialog close"));
    });
    const closing = requireElement(document.body.querySelector(".th-modal-overlay"), "closing DAG overlay");
    expect(closing.getAttribute("data-state")).toBe("closing");
    act(() => closing.dispatchEvent(new Event("animationend", { bubbles: true })));
    expect(document.body.querySelector("[data-run-dag-dialog]")).toBeNull();
  });
});

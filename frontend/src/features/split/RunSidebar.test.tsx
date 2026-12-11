import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activityState,
  click,
  expandDag,
  makeDag,
  makeTask,
  mountRunSidebar,
  renderSidebar,
  unmountRunSidebar,
  type RunSidebarHarness,
} from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";

let harness: RunSidebarHarness;

describe("RunSidebar", () => {
  beforeEach(() => {
    harness = mountRunSidebar();
  });

  afterEach(async () => {
    await unmountRunSidebar(harness);
  });

  it("renders nothing when there is no activity", () => {
    renderSidebar(harness, activityState());
    expect(harness.container.querySelector(".th-run")).toBeNull();
  });

  it("renders the sidebar shell with a todo list", () => {
    renderSidebar(harness, activityState({
      todo: [{ name: "Investigation", tasks: [{ content: "Survey code", status: "completed" }, { content: "Write tests", status: "pending" }] }],
    }));
    const sidebar = requireElement(harness.container.querySelector(".th-run"), "run sidebar");
    expect(sidebar).toBeDefined();
    expect(sidebar.querySelector('[data-run-section="todo"] .th-activity-todo-text')?.textContent).toBe("Survey code");
    expect(sidebar.querySelector('[data-run-chip="todo"] .th-run-chip-count')?.textContent).toBe("1/2");
  });

  it("renders live-first ordered subagent rows", () => {
    renderSidebar(harness, activityState({
      tasks: [
        makeTask({ taskId: "done", name: "Done agent", status: "completed" }),
        makeTask({ taskId: "live", name: "Live agent", status: "running" }),
      ],
    }));
    const rows = [...harness.container.querySelectorAll('[data-run-section="agents"] .th-activity-agent-name')];
    expect(rows.map((row) => row.textContent)).toEqual(["Live agent", "Done agent"]);
    expect(harness.container.querySelector('[data-run-chip="agents"] .th-run-chip-count')?.textContent).toBe("1/2");
  });

  it("opens a subagent transcript from its row and marks the open one", () => {
    const opened: string[] = [];
    renderSidebar(harness, activityState({
      tasks: [makeTask({ taskId: "st_live", name: "Live agent" }), makeTask({ taskId: "st_done", name: "Done agent", status: "completed" })],
    }), { onOpenTask: (taskId) => opened.push(taskId), activeTaskId: "st_done" });
    click(requireElement(harness.container.querySelector('[data-subagent-open="st_live"]'), "live row"));
    expect(opened).toEqual(["st_live"]);
    const active = requireElement(harness.container.querySelector('[data-subagent-open="st_done"]'), "done row");
    expect(active.getAttribute("aria-current")).toBe("page");
    expect(active.closest(".th-activity-agent")?.classList.contains("th-activity-agent--active")).toBe(true);
  });

  it("keeps subagent rows as plain text without an open handler", () => {
    renderSidebar(harness, activityState({ tasks: [makeTask({ taskId: "st_live" })] }));
    expect(harness.container.querySelector("[data-subagent-open]")).toBeNull();
  });

  it("shows the DAG dock with the run name and expands it into a dialog", () => {
    renderSidebar(harness, activityState({ dags: [makeDag()] }));
    const dock = requireElement(harness.container.querySelector('[data-run-section="dag"]'), "dag dock");
    expect(dock.querySelector(".th-run-dag-title")?.textContent).toContain("Ship");
    expandDag(harness.container);
    const dialog = requireElement(document.body.querySelector(".th-modal"), "dag dialog");
    expect(dialog.querySelector("[data-run-dag-dialog]")).not.toBeNull();
    expect(dialog.textContent).toContain("Ship");
  });

  it("reports close intent from the header close button", () => {
    let closed = 0;
    renderSidebar(harness, activityState({
      todo: [{ name: "Work", tasks: [{ content: "Item", status: "pending" }] }],
    }), { onClose: () => { closed += 1; } });
    click(requireElement(harness.container.querySelector(".th-run-close"), "close button"));
    expect(closed).toBe(1);
  });

  it("resizes from keyboard arrows on the grip", () => {
    let width = 320;
    renderSidebar(harness, activityState({
      todo: [{ name: "Work", tasks: [{ content: "Item", status: "pending" }] }],
    }), { width, onWidthChange: (px) => { width = px; } });
    const grip = requireElement(harness.container.querySelector(".th-run-resize"), "resize grip");
    act(() => grip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(width).toBe(344);
    renderSidebar(harness, activityState({
      todo: [{ name: "Work", tasks: [{ content: "Item", status: "pending" }] }],
    }), { width, onWidthChange: (px) => { width = px; } });
    act(() => grip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(width).toBe(320);
  });

  it("collapses and reopens sections through their headers", () => {
    renderSidebar(harness, activityState({
      todo: [{ name: "Work", tasks: [{ content: "Item", status: "pending" }] }],
      tasks: [makeTask()],
    }));
    const section = requireElement(harness.container.querySelector('[data-run-section="todo"]'), "todo section");
    expect(section.hasAttribute("open")).toBe(true);
    click(requireElement(section.querySelector("summary"), "todo summary"));
    expect(section.hasAttribute("open")).toBe(false);
    click(requireElement(section.querySelector("summary"), "todo summary"));
    expect(section.hasAttribute("open")).toBe(true);
  });
});

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activityState, click, idleChatProcesses, makeDag, makeTask, mountRunSidebar, renderSidebar, unmountRunSidebar, type RunSidebarHarness } from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";

describe("issue 60 Run anatomy", () => {
  let harness: RunSidebarHarness;
  beforeEach(() => { harness = mountRunSidebar(); });
  afterEach(async () => unmountRunSidebar(harness));
  const state = () => activityState({
    todo: [{ name: "Phase", tasks: [{ content: "Parent-only task", status: "completed" }, { content: "Current parent task", status: "in_progress" }] }],
    tasks: [makeTask({ taskId: "agent", category: "deep" })],
    dags: [makeDag()],
  });
  it("switches to the selected body while retaining its pinned footer", () => {
    // Given a populated overview.
    renderSidebar(harness, state(), { engineConnected: true });
    expect(harness.container.querySelectorAll(".th-run-segment")).toHaveLength(2);
    // When the Agents tab is selected.
    click(requireElement(harness.container.querySelector('[data-run-tab="agents"]'), "agents tab"));
    // Then only that section remains in the body and footer is still present.
    expect(harness.container.querySelector('[data-run-tabpanel="agents"] .th-activity-agents')).not.toBeNull();
    expect(harness.container.querySelector(".th-activity-phases")).toBeNull();
    expect(harness.container.querySelector("[data-run-footer]")).not.toBeNull();
  });
  it("moves tab focus and its panel with arrow keys", () => {
    // Given the Overview tab has keyboard focus.
    renderSidebar(harness, state());
    const overview = requireElement(harness.container.querySelector<HTMLButtonElement>('[data-run-tab="overview"]'), "overview");
    overview.focus();
    // When Right is pressed.
    act(() => overview.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    // Then the to-do tab owns focus and selection.
    const tab = harness.container.querySelector('[data-run-tab="todos"]');
    expect(document.activeElement).toBe(tab);
    expect(tab?.getAttribute("aria-selected")).toBe("true");
    expect(harness.container.querySelector('[role="tabpanel"]')?.getAttribute("aria-labelledby")).toBe(tab?.id);
  });
  it("opens the existing DAG dialog from the header popout", () => {
    // Given the summary and DAG share their accepted activity state.
    renderSidebar(harness, state());
    // When its header popout is activated.
    click(requireElement(harness.container.querySelector(".th-run-dag-btn"), "DAG popout"));
    // Then the real existing graph dialog opens.
    expect(document.body.querySelector("[data-run-dag-dialog]")).not.toBeNull();
  });
  it("chooses agent scope through the real navigation callback", () => {
    const opened: string[] = [];
    // Given a scope selector with a known task.
    renderSidebar(harness, state(), { onOpenTask: (id) => opened.push(id), onScopeChat: () => undefined });
    click(requireElement(harness.container.querySelector("[data-run-scope-trigger]"), "scope"));
    // When that task is selected.
    click(requireElement(harness.container.querySelector('[data-run-scope-option="agent"]'), "agent"));
    // Then navigation receives the exact task identity.
    expect(opened).toEqual(["agent"]);
  });
  it("scopes child agents and processes without borrowing parent to-dos", () => {
    // Given distinct parent, child, and unrelated process owners.
    const activities = activityState({ tasks: [makeTask({ taskId: "agent" }), makeTask({ taskId: "child", parentSessionId: "agent-session" }), makeTask({ taskId: "other", parentSessionId: "unrelated" })], todo: state().todo ?? [] });
    const processes = { ...idleChatProcesses, snapshot: { at: 1, owners: [
      { sessionId: "agent-session", taskId: "agent", depth: 1, processes: [] },
      { sessionId: "child-session", taskId: "child", parentSessionId: "agent-session", depth: 2, processes: [] },
    ] } };
    // When the agent's transcript is active.
    renderSidebar(harness, activities, { activeTaskId: "agent", processes, onOpenTask: () => undefined });
    // Then parent tasks remain context, never the scoped agent task list.
    expect(harness.container.querySelector("[data-run-parent-context]")).not.toBeNull();
    expect(harness.container.querySelector(".th-activity-phases")).toBeNull();
    expect([...harness.container.querySelectorAll("[data-subagent-open]")].map((row) => row.getAttribute("data-subagent-open"))).toEqual(["child"]);
  });
});

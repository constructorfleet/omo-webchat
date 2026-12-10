import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activityState,
  click,
  makeDag,
  makeTask,
  mountRunSidebar,
  renderSidebar,
  unmountRunSidebar,
  type RunSidebarHarness,
} from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";

describe("RunSidebar header chip counts", () => {
  let harness: RunSidebarHarness;
  beforeEach(() => { harness = mountRunSidebar(); });
  afterEach(async () => { await unmountRunSidebar(harness); });

  function chipCounts(): readonly (string | null)[] {
    return ["todo", "agents", "dag"].map(kind =>
      harness.container.querySelector(`[data-run-chip="${kind}"] .th-run-chip-count`)?.textContent ?? null);
  }

  it("carries todo, agents, and dag counts in the permanent header chips", () => {
    renderSidebar(harness, activityState({
      tasks: [makeTask()], dags: [makeDag()], todo: [{ name: "phase", tasks: [] }],
    }));
    expect(chipCounts()).toEqual(["0/0", "2/4", "1/1"]);
  });

  it("keeps the counts visible through a section close/reopen", () => {
    renderSidebar(harness, activityState({
      tasks: [makeTask()], dags: [makeDag()],
      todo: [{ name: "phase", tasks: [{ content: "done", status: "completed" }] }],
    }));
    expect(chipCounts()).toEqual(["1/1", "2/4", "1/1"]);
    const section = requireElement(harness.container.querySelector('[data-run-section="todo"]'), "todo section");
    const summary = requireElement(section.querySelector("summary"), "todo summary");
    click(summary);
    expect(chipCounts()).toEqual(["1/1", "2/4", "1/1"]);
    click(summary);
    expect(chipCounts()).toEqual(["1/1", "2/4", "1/1"]);
  });

  it("leaves the count off a chip with no content instead of showing an empty pair", () => {
    renderSidebar(harness, activityState({ todo: [{ name: "phase", tasks: [] }] }));
    expect(chipCounts()).toEqual(["0/0", null, null]);
  });
});

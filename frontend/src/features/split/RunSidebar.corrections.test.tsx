import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activityState, click, makeDag, mountRunSidebar, renderSidebar, unmountRunSidebar, type RunSidebarHarness } from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";

let harness: RunSidebarHarness;
beforeEach(() => { harness = mountRunSidebar(); });
afterEach(async () => { await unmountRunSidebar(harness); });
const node = () => requireElement(harness.container.querySelector<SVGGElement>('[data-node="c"]'), "node c");
const button = (selector: string) => requireElement(harness.container.querySelector(selector), selector);
function showGraph() {
  renderSidebar(harness, activityState({ dags: [makeDag()] }));
}
function event(type: string, animationName: string) {
  act(() => {
    const e = new Event(type, { bubbles: true });
    Object.defineProperty(e, "animationName", { value: animationName });
    node().dispatchEvent(e);
  });
}
describe("activity rendering corrections", () => {
  it("uses a separate single-rectangle clip for each title row", () => {
    showGraph();
    const labels = [...node().querySelectorAll('.th-activity-glabel')];
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      const ref = label.getAttribute('clip-path')!;
      expect(document.getElementById(ref.slice(5, -1))?.children.length).toBe(1);
    }
  });
  it("consumes pending motion when the graph unmounts without a close click", () => {
    showGraph();
    event('animationstart', 'th-dag-node-enter');
    const todo = [{ name: 'Retained', tasks: [{ content: 'Retained row', status: 'pending' as const }] }];
    renderSidebar(harness, activityState({ todo }));
    renderSidebar(harness, activityState({ todo, dags: [makeDag()] }));
    expect(node().classList.contains('th-activity-gnode--enter')).toBe(false);
  });
  it.each(['animationcancel', 'animationend'])("consumes entry on %s", type => {
    showGraph();
    event('animationstart', 'th-dag-node-enter');
    event(type, 'th-dag-node-enter');
    expect(node().classList.contains('th-activity-gnode--enter')).toBe(false);
  });
  it.each(['list'])("consumes interrupted terminal motion across %s", kind => {
    showGraph();
    event('animationstart', 'th-dag-node-enter');
    event('animationend', 'th-dag-node-enter');
    const run = makeDag();
    renderSidebar(harness, activityState({ dags: [{ ...run, nodes: run.nodes.map(n => n.id === 'c' ? { ...n, state: 'completed' } : n) }] }));
    expect(node().classList.contains('th-activity-gnode--settle')).toBe(true);
    event('animationstart', 'th-dag-node-settle');
    if (kind === 'list') { click(button('[data-view="list"]')); click(button('[data-view="graph"]')); }
    expect(node().classList.contains('th-activity-gnode--settle')).toBe(false);
  });
});

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const source = { wsId: "ws", chatId: "chat", connected: true };
const base = "/api/workspaces/ws/chats/chat/dag-runs";
const revision = "2026-09-08T10:00:00Z";

function full(runId: string) {
  return {
    complete: true,
    content_token: `token-${runId}`,
    run: {
      run_id: runId,
      run_key: "key",
      name: runId,
      status: "running",
      updated_at: revision,
      counts: { total: 2, pending: 0, blocked: 0, scheduled: 0, running: 1, completed: 1, failed: 0, cancelled: 0, skipped: 0 },
      nodes: [
        { id: "source", label: "Source", prompt: "Source prompt", depends_on: [], state: "completed", attempt: 1, task_id: "agent" },
        { id: "target", label: "Target", prompt: "Target prompt", depends_on: ["source"], state: "running", attempt: 1, task_id: "agent" },
      ],
      edges: [{ from: "source", to: "target" }],
      waves: [],
    },
  };
}

type Pending = { readonly url: string; readonly resolve: (response: Response) => void };
function installFetch() {
  const requests: Pending[] = [];
  vi.stubGlobal("fetch", (input: string) => new Promise<Response>(resolve => {
    requests.push({ url: input, resolve });
  }));
  return requests;
}

async function reply(requests: readonly Pending[], url: string, body: unknown) {
  const item = requests.find(entry => entry.url === url);
  expect(item, `request ${url}`).toBeDefined();
  await act(async () => { item?.resolve(new Response(JSON.stringify(body), { status: 200 })); });
}

describe("Issue 208 DAG dialog design", () => {
  let harness: RunSidebarHarness;

  beforeEach(() => {
    harness = mountRunSidebar();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await unmountRunSidebar(harness);
  });

  it("draws dependency edges from node dependencies when a live run omits edges", () => {
    const run = makeDag({
      nodes: [
        { id: "source", prompt: "Source", dependsOn: [], state: "completed" },
        { id: "target", prompt: "Target", dependsOn: ["source"], state: "running" },
      ],
      edges: [],
      waves: [{ index: 0, nodeIds: ["source"] }, { index: 1, nodeIds: ["target"] }],
    });
    renderSidebar(harness, activityState({ dags: [run] }));

    expect(harness.container.querySelectorAll(".th-activity-gedge")).toHaveLength(1);
    expect(harness.container.querySelector(".th-activity-gedge")?.getAttribute("d")).toContain("M");
  });

  it("steps through loaded DAGs one at a time with previous and next buttons", async () => {
    const requests = installFetch();
    renderSidebar(harness, activityState(), { dagSource: source });
    expandDag(harness.container);
    const dialog = () => requireElement(document.body.querySelector("[data-run-dag-dialog]"), "DAG dialog");
    await reply(requests, `${base}?limit=10`, {
      runs: ["r1", "r2"].map(run_id => ({ run_id, run_key: "key", name: run_id, status: "running", total: 2, content_token: `token-${run_id}` })),
      next_cursor: null,
    });
    await reply(requests, `${base}/r1`, full("r1"));
    await reply(requests, `${base}/r2`, full("r2"));

    const row = (id: string) => requireElement(dialog().querySelector<HTMLElement>(`[data-activity-dag-run="${id}"]`), `row ${id}`);
    expect(row("r1").hidden).toBe(false);
    expect(row("r2").hidden).toBe(true);
    expect(dialog().querySelector("[data-activity-dag-position]")?.textContent).toBe("1 / 2");
    const prev = requireElement(dialog().querySelector<HTMLButtonElement>("[data-activity-dag-prev]"), "previous DAG");
    const next = requireElement(dialog().querySelector<HTMLButtonElement>("[data-activity-dag-next]"), "next DAG");
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);

    click(next);
    expect(row("r1").hidden).toBe(true);
    expect(row("r2").hidden).toBe(false);
    expect(dialog().querySelector("[data-activity-dag-position]")?.textContent).toBe("2 / 2");
    expect(prev.disabled).toBe(false);
    expect(next.disabled).toBe(true);

    click(prev);
    expect(row("r1").hidden).toBe(false);
    expect(dialog().querySelector("[data-activity-dag-position]")?.textContent).toBe("1 / 2");
  });

  it("keeps dependency lines for nodes whose edges are missing from a partial live run", () => {
    const run = makeDag({
      nodes: [
        { id: "source", prompt: "Source", dependsOn: [], state: "completed" },
        { id: "first", prompt: "First", dependsOn: ["source"], state: "completed" },
        { id: "second", prompt: "Second", dependsOn: ["source"], state: "running" },
      ],
      edges: [{ from: "source", to: "first" }],
      waves: [{ index: 0, nodeIds: ["source"] }, { index: 1, nodeIds: ["first", "second"] }],
    });
    renderSidebar(harness, activityState({ dags: [run] }));

    expect(harness.container.querySelectorAll(".th-activity-gedge")).toHaveLength(2);
  });

  it("includes a selected task's nested descendants in the DAG scope", () => {
    const tasks = [
      makeTask({ taskId: "parent", name: "Parent", status: "running", childSessionId: "parent-session" }),
      makeTask({ taskId: "child", name: "Child", status: "running", parentSessionId: "parent-session", childSessionId: "child-session" }),
      makeTask({ taskId: "other", name: "Other", status: "running", childSessionId: "other-session" }),
    ];
    const dags = [
      makeDag({ runId: "nested-run", name: "Nested", parentSessionId: "child-session", nodes: [{ id: "nested-node", prompt: "p", dependsOn: [], state: "running" }], edges: [], waves: [] }),
      makeDag({ runId: "foreign-run", name: "Foreign", parentSessionId: "other-session", nodes: [{ id: "foreign-node", prompt: "p", dependsOn: [], state: "running" }], edges: [], waves: [] }),
    ];
    renderSidebar(harness, activityState({ tasks, dags }), {
      activeTaskId: "parent",
      onOpenTask: () => undefined,
    });

    expect(harness.container.querySelector('[data-node="nested-node"]')).not.toBeNull();
    expect(harness.container.querySelector('[data-node="foreign-node"]')).toBeNull();
  });

  it("links a scoped task's owned session to its DAG runs", () => {
    const tasks = [makeTask({ taskId: "agent", name: "Agent", status: "running", childSessionId: "agent-session" })];
    const dags = [
      makeDag({ runId: "session-run", name: "Owned", parentSessionId: "agent-session", nodes: [{ id: "owned", prompt: "p", dependsOn: [], state: "running" }], edges: [], waves: [] }),
      makeDag({ runId: "foreign-run", name: "Foreign", parentSessionId: "chat-session", nodes: [{ id: "foreign", prompt: "p", dependsOn: [], state: "running" }], edges: [], waves: [] }),
    ];
    renderSidebar(harness, activityState({ tasks, dags }), {
      activeTaskId: "agent",
      onOpenTask: () => undefined,
    });

    expect(harness.container.querySelector('[data-node="owned"]')).not.toBeNull();
    expect(harness.container.querySelector('[data-node="foreign"]')).toBeNull();
  });

  it("steps through multiple live DAGs in the dialog without stacking them", () => {
    const dags = [
      makeDag({ runId: "one", name: "One" }),
      makeDag({ runId: "two", name: "Two", nodes: [{ id: "only", prompt: "p", dependsOn: [], state: "running" }], edges: [], waves: [] }),
    ];
    renderSidebar(harness, activityState({ dags }));
    expandDag(harness.container);
    const dialog = requireElement(document.body.querySelector("[data-run-dag-dialog]"), "DAG dialog");
    expect(dialog.querySelectorAll(".th-activity-dag")).toHaveLength(1);
    expect(dialog.querySelector("[data-activity-dag-position]")?.textContent).toBe("1 / 2");
    click(requireElement(dialog.querySelector("[data-activity-dag-next]"), "next DAG"));
    expect(dialog.querySelectorAll(".th-activity-dag")).toHaveLength(1);
    expect(dialog.querySelector("[data-activity-dag-position]")?.textContent).toBe("2 / 2");
    expect(dialog.querySelector('[data-node="only"]')).not.toBeNull();
  });

  it("limits the DAG section and dialog to the selected subagent's task tree", () => {
    const tasks = [makeTask({ taskId: "agent", name: "Agent", status: "running" })];
    const dags = [
      makeDag({ runId: "mine", name: "Mine", nodes: [{ id: "mine-node", prompt: "p", dependsOn: [], state: "running", taskId: "agent" }], edges: [], waves: [] }),
      makeDag({ runId: "other", name: "Other", nodes: [{ id: "other-node", prompt: "p", dependsOn: [], state: "running", taskId: "foreign" }], edges: [], waves: [] }),
    ];
    renderSidebar(harness, activityState({ tasks, dags }), {
      activeTaskId: "agent",
      dagSource: source,
      onOpenTask: () => undefined,
    });

    expect(harness.container.querySelector('[data-node="mine-node"]')).not.toBeNull();
    expect(harness.container.querySelector('[data-node="other-node"]')).toBeNull();

    expandDag(harness.container);
    const dialog = requireElement(document.body.querySelector("[data-run-dag-dialog]"), "DAG dialog");
    expect(dialog.querySelector('[data-node="mine-node"]')).not.toBeNull();
    expect(dialog.querySelector('[data-node="other-node"]')).toBeNull();
  });

  it("stretches a dialog graph across the available width instead of leaving it left-aligned", () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) {
      return this.classList.contains("th-activity-graph") ? 900 : 0;
    });
    const chain = makeDag({
      nodes: [
        { id: "source", prompt: "Source", dependsOn: [], state: "completed" },
        { id: "target", prompt: "Target", dependsOn: ["source"], state: "running" },
      ],
      edges: [{ from: "source", to: "target" }],
      waves: [{ index: 0, nodeIds: ["source"] }, { index: 1, nodeIds: ["target"] }],
    });
    renderSidebar(harness, activityState({ dags: [chain] }));
    expandDag(harness.container);
    const dialog = requireElement(document.body.querySelector("[data-run-dag-dialog]"), "DAG dialog");
    const graph = requireElement(dialog.querySelector(".th-activity-graph"), "dialog graph");
    const svg = requireElement(graph.querySelector("svg"), "graph svg");
    expect(Number(svg.getAttribute("width"))).toBeGreaterThanOrEqual(900);
    const targetX = Number(/translate\(([-\d.]+)/.exec(
      dialog.querySelector('[data-node="target"]')?.getAttribute("transform") ?? "",
    )?.[1]);
    const cardWidth = Number(requireElement(dialog.querySelector(".th-activity-gnode-card"), "card").getAttribute("width"));
    expect(targetX + cardWidth).toBeGreaterThan(800);
  });

  it("shows parsed node detail on hover and focus instead of only dumping raw fields", () => {
    const run = makeDag({
      nodes: [
        { id: "source", prompt: "Source prompt", dependsOn: [], state: "completed", taskId: "task-1", attempt: 2 },
        { id: "target", prompt: "Target prompt", dependsOn: ["source"], state: "running", currentTool: "vitest", turns: 4 },
      ],
      edges: [{ from: "source", to: "target" }],
      waves: [{ index: 0, nodeIds: ["source"] }, { index: 1, nodeIds: ["target"] }],
    });
    renderSidebar(harness, activityState({ dags: [run] }));
    expandDag(harness.container);
    const dialog = requireElement(document.body.querySelector("[data-run-dag-dialog]"), "DAG dialog");
    const node = requireElement(dialog.querySelector('[data-node="source"]'), "source node");
    act(() => { node.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
    const inspector = requireElement(dialog.querySelector("[data-activity-dag-inspector]"), "node inspector");
    expect(inspector.textContent).toContain("Source prompt");
    expect(inspector.textContent).toContain("task-1");
    expect(inspector.textContent).toContain("2");
    expect(inspector.querySelector(".th-activity-chip")).not.toBeNull();
    const target = requireElement(dialog.querySelector<SVGElement>('[data-node="target"]'), "target node");
    act(() => { target.focus(); });
    expect(dialog.querySelector("[data-activity-dag-inspector]")?.textContent).toContain("Target prompt");
    expect(dialog.querySelector("[data-activity-dag-inspector]")?.textContent).toContain("vitest");
  });
});


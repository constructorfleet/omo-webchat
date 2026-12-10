import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiJson } from "../../lib/api";
import {
  activityState, click, makeTask, mountRunSidebar, renderSidebar,
  unmountRunSidebar, type RunSidebarHarness,
} from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";
import type { ActivityState } from "./activityTypes";

vi.mock("../../lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../lib/api")>(),
  apiJson: vi.fn(),
}));
const TASKS = "/api/workspaces/ws/chats/chat/tasks";
const CYCLES = 5;
type Pending = {
  readonly path: string;
  readonly promise: Promise<unknown>;
  readonly resolve: (value: unknown) => void;
};
function rosterBody(count: number) {
  return {
    parent_session_id: "sess", truncated_tasks: false,
    tasks: Array.from({ length: count }, (_, index) => ({
      task_id: `full-${index}`, name: `Full agent ${index}`,
      status: index === 0 ? "running" : "completed",
    })),
  };
}

describe("RunSidebar agents roster fetch", () => {
  let harness: RunSidebarHarness;
  let pending: Pending[];
  beforeEach(() => {
    harness = mountRunSidebar();
    pending = [];
    vi.mocked(apiJson).mockImplementation((path: string) => {
      let resolve!: (value: unknown) => void;
      const promise = new Promise<unknown>(onResolve => { resolve = onResolve; });
      pending.push({ path, promise, resolve });
      return promise;
    });
  });
  afterEach(async () => {
    await unmountRunSidebar(harness);
    vi.mocked(apiJson).mockReset();
  });
  function render(activities: ActivityState, connected = true): void {
    renderSidebar(harness, activities, { dagSource: { wsId: "ws", chatId: "chat", connected } });
  }
  function truncatedDigest(): ActivityState {
    return activityState({ tasks: [makeTask({ taskId: "full-0", name: "Full agent 0" })], truncatedTasks: true });
  }
  function rosterCalls(): readonly string[] {
    return vi.mocked(apiJson).mock.calls.map(([path]) => path).filter(path => path === TASKS);
  }
  async function resolveRoster(body: unknown = rosterBody(5)): Promise<void> {
    const index = pending.findIndex(item => item.path === TASKS);
    expect(index, "pending roster request").toBeGreaterThanOrEqual(0);
    const request = pending.splice(index, 1)[0]!;
    await act(async () => { request.resolve(body); await request.promise; });
  }
  function agentNames(): readonly string[] {
    return [...harness.container.querySelectorAll(".th-activity-agent-name")].map(row => row.textContent ?? "");
  }
  function toggleSection(kind: string): void {
    click(requireElement(harness.container.querySelector(`[data-run-section="${kind}"] summary`), `${kind} summary`));
  }

  it("does not fetch without a dagSource through render cycles", () => {
    const activities = truncatedDigest();
    for (let index = 0; index < CYCLES; index += 1) renderSidebar(harness, activities);
    expect(rosterCalls()).toHaveLength(0);
    expect(harness.container.querySelector(".th-run")).not.toBeNull();
  });

  it("fetches independently of another section being collapsed, including reconnect and reopen", async () => {
    const activities = { ...truncatedDigest(), todo: [{ name: "phase", tasks: [{ content: "item", status: "pending" as const }] }] };
    render(activities);
    expect(rosterCalls()).toEqual([TASKS]);
    await resolveRoster();
    toggleSection("todo");
    for (let index = 0; index < CYCLES; index += 1) render(activities);
    expect(rosterCalls()).toHaveLength(1);
    toggleSection("todo");
    render(activities, false);
    render(activities, true);
    expect(rosterCalls()).toHaveLength(2);
    await resolveRoster();
    expect(agentNames()).toHaveLength(5);
  });

  it("fetches exactly once on mount and renders every roster row", async () => {
    render(truncatedDigest());
    expect(rosterCalls()).toEqual([TASKS]);
    expect(harness.container.querySelector('[data-run-section="agents"] [role="status"]')).not.toBeNull();
    await resolveRoster(rosterBody(5));
    expect(rosterCalls()).toEqual([TASKS]);
    expect(agentNames()).toEqual(["Full agent 0", "Full agent 1", "Full agent 2", "Full agent 3", "Full agent 4"]);
    expect([...requireElement(harness.container.querySelector('[data-run-chip="agents"]'), "agents chip").querySelectorAll("span")].map(span => span.textContent))
      .toEqual(["run.chipAgents", "1/1"]);
  });

  it("keeps the accepted roster through section collapse and refreshes on reconnect", async () => {
    const activities = truncatedDigest();
    render(activities);
    await resolveRoster();
    expect(rosterCalls()).toHaveLength(1);
    toggleSection("agents");
    for (let index = 0; index < CYCLES; index += 1) render(activities);
    expect(rosterCalls()).toHaveLength(1);
    expect(agentNames()).toHaveLength(5);
    render(activities, false);
    render(activities, true);
    expect(rosterCalls()).toHaveLength(2);
    await resolveRoster();
    toggleSection("agents");
    expect(agentNames()).toHaveLength(5);
  });
});

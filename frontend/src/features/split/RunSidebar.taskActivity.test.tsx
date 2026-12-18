import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiJson } from "../../lib/api";
import {
  activityState, makeDag, makeTask, mountRunSidebar, renderSidebar, unmountRunSidebar, type RunSidebarHarness,
} from "./RunSidebar.support";

vi.mock("../../lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../lib/api")>(),
  apiJson: vi.fn(),
}));

const BASE = "/api/workspaces/ws/chats/chat/tasks";
const source = { wsId: "ws", chatId: "chat", connected: true };

function activityBody(taskId: string, name: string) {
  return {
    task: { task_id: taskId, name, status: "completed", category: name, child_session_id: `${taskId}-session` },
    todo: [{ name: "Work", tasks: [{ content: "Trace the panel", status: "completed" }, { content: "Fix the scope", status: "in_progress" }] }],
    children: {
      parent_session_id: `${taskId}-session`, truncated_tasks: false,
      tasks: [{ task_id: "nested", name: "Nested agent", status: "running", category: "deep" }],
    },
    processes: {
      at: 1,
      owners: [{
        sessionId: `${taskId}-session`, taskId, depth: 1,
        processes: [{ id: "bash_2", kind: "shell", status: "running", command: "npx vitest run" }],
      }],
    },
  };
}

describe("RunSidebar subagent scope reads the task store", () => {
  let harness: RunSidebarHarness;
  let responses: Map<string, () => Promise<unknown>>;
  beforeEach(() => {
    harness = mountRunSidebar();
    responses = new Map([[BASE, async () => ({ parent_session_id: "parent", truncated_tasks: false, tasks: [{ task_id: "agent", name: "Agent", status: "completed", category: "quick" }] })]]);
    vi.mocked(apiJson).mockImplementation((path: string) => responses.get(path)?.() ?? new Promise(() => undefined));
  });
  afterEach(async () => {
    await unmountRunSidebar(harness);
    vi.mocked(apiJson).mockReset();
  });

  async function scopeTo(taskId: string): Promise<void> {
    await act(async () => {
      renderSidebar(harness, activityState({ tasks: [makeTask({ taskId: "agent", name: "Agent", category: "quick", status: "completed" })] }), {
        dagSource: source, activeTaskId: taskId, onOpenTask: () => undefined, canTerminateProcesses: true,
      });
    });
    await act(async () => { await Promise.resolve(); });
  }

  it("shows the subagent's own to-dos, nested agents and recorded processes", async () => {
    responses.set(`${BASE}/agent/activity`, async () => activityBody("agent", "quick"));
    await scopeTo("agent");
    const panel = harness.container;
    expect([...panel.querySelectorAll('[data-run-section="todo"] .th-activity-todo-text')].map((row) => row.textContent))
      .toEqual(["Trace the panel", "Fix the scope"]);
    expect(panel.querySelector('[data-run-tab="todos"] .th-run-chip-count')?.textContent).toBe("1/2");
    expect([...panel.querySelectorAll('[data-run-section="agents"] [data-subagent-open]')].map((row) => row.getAttribute("data-subagent-open")))
      .toEqual(["nested"]);
    expect(panel.querySelector('[data-run-section="processes"] [data-process="bash_2"] .th-process-command')?.textContent).toBe("npx vitest run");
    // The engine does not own these rows, so it could not terminate them.
    expect(panel.querySelector("[data-process-terminate], [data-process-terminate-all]")).toBeNull();
  });

  it("links a scoped task's DAG runs through the task activity session", async () => {
    responses.set(`${BASE}/agent/activity`, async () => activityBody("agent", "quick"));
    await act(async () => {
      renderSidebar(harness, activityState({
        tasks: [makeTask({ taskId: "agent", name: "Agent", category: "quick", status: "completed" })],
        dags: [makeDag({
          runId: "owned", name: "Owned", parentSessionId: "agent-session",
          nodes: [{ id: "owned-node", prompt: "p", dependsOn: [], state: "running" }], edges: [], waves: [],
        })],
      }), { dagSource: source, activeTaskId: "agent", onOpenTask: () => undefined });
    });
    await act(async () => { await Promise.resolve(); });
    expect(harness.container.querySelector('[data-node="owned-node"]')).not.toBeNull();
  });

  it("scopes a nested subagent that the chat's roster does not list", async () => {
    responses.set(`${BASE}/nested/activity`, async () => activityBody("nested", "deep"));
    await scopeTo("nested");
    expect(harness.container.querySelector("[data-run-sidebar]")?.getAttribute("data-run-scope")).toBe("agent");
    expect(harness.container.querySelector(".th-run-scope-name")?.textContent).toBe("deep");
  });
});

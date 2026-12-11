import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";
import { I18nContext } from "../../i18n";
import type { ActivityDagRun, ActivityState, ActivityTask, TodoPhase } from "./activityTypes";
import { i18n, requireElement } from "./chatPaneTestHarness";
import { RunSidebar, type RunSidebarProps } from "./RunSidebar";
import type { ChatProcesses } from "./useChatProcesses";

export const idleChatProcesses: ChatProcesses = {
  status: "ready",
  snapshot: { at: 0, owners: [] },
  live: true,
  available: true,
  runningCount: 0,
  retry: () => undefined,
  terminate: async () => undefined,
  peek: async () => null,
};

const now = Date.now();
export const iso = (msAgo: number): string => new Date(now - msAgo).toISOString();

export function makeTask(overrides: Partial<ActivityTask> = {}): ActivityTask {
  return {
    taskId: "t1",
    name: "Spawned agent",
    status: "running",
    createdAt: iso(180_000),
    updatedAt: iso(5_000),
    liveProgress: { currentTool: "ripgrep", turns: 4 },
    ...overrides,
  };
}

export function makeDag(overrides: Partial<ActivityDagRun> = {}): ActivityDagRun {
  return {
    runId: "r1",
    runKey: "plan",
    name: "Ship",
    status: "running",
    counts: {
      total: 3,
      pending: 0,
      blocked: 0,
      scheduled: 0,
      running: 1,
      completed: 2,
      failed: 0,
      cancelled: 0,
      skipped: 0,
    },
    nodes: [
      { id: "a", prompt: "alpha step", dependsOn: [], state: "completed" },
      { id: "b", prompt: "beta step", dependsOn: [], state: "completed" },
      { id: "c", prompt: "gamma step", dependsOn: ["a", "b"], state: "running" },
    ],
    edges: [
      { from: "a", to: "c" },
      { from: "b", to: "c" },
    ],
    waves: [],
    ...overrides,
  };
}

export function activityState(
  parts: {
    readonly tasks?: readonly ActivityTask[];
    readonly dags?: readonly ActivityDagRun[];
    readonly todo?: readonly TodoPhase[];
    readonly truncatedTasks?: boolean;
    readonly truncatedDags?: boolean;
  } = {},
): ActivityState {
  return {
    tasks: new Map((parts.tasks ?? []).map((task): readonly [string, ActivityTask] => [task.taskId, task])),
    dags: new Map((parts.dags ?? []).map((run): readonly [string, ActivityDagRun] => [run.runId, run])),
    todo: parts.todo ?? null,
    heartbeats: new Map(),
    ...(parts.truncatedTasks === undefined ? {} : { truncatedTasks: parts.truncatedTasks }),
    ...(parts.truncatedDags === undefined ? {} : { truncatedDags: parts.truncatedDags }),
  };
}

export function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

/** Open the DAG dialog through the dock's Expand button. */
export function expandDag(container: ParentNode): HTMLButtonElement {
  const button = requireElement(
    container.querySelector<HTMLButtonElement>("[data-run-expand]"),
    "run expand button",
  );
  click(button);
  return button;
}

/** Mutable React mount — mutation is the fixture purpose. */
export type RunSidebarHarness = {
  readonly root: Root;
  readonly container: HTMLDivElement;
};

export function mountRunSidebar(): RunSidebarHarness {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  return { root: createRoot(container), container };
}

export async function unmountRunSidebar(harness: RunSidebarHarness): Promise<void> {
  await act(async () => {
    harness.root.unmount();
  });
  harness.container.remove();
  vi.unstubAllGlobals();
}

export function renderSidebar(
  harness: RunSidebarHarness,
  activities: ActivityState,
  props: Partial<Pick<RunSidebarProps, "dagSource" | "width" | "onWidthChange" | "onClose" | "processes" | "canTerminateProcesses" | "notify" | "onOpenTask" | "activeTaskId" | "engineConnected" | "onScopeChat">> = {},
): void {
  act(() => {
    harness.root.render(
      <I18nContext.Provider value={i18n}>
        <RunSidebar
          activities={activities}
          processes={props.processes ?? idleChatProcesses}
          canTerminateProcesses={props.canTerminateProcesses ?? false}
          notify={props.notify ?? (() => undefined)}
          width={props.width ?? 320}
          onWidthChange={props.onWidthChange ?? (() => undefined)}
          onClose={props.onClose ?? (() => undefined)}
          {...(props.dagSource !== undefined ? { dagSource: props.dagSource } : {})}
          {...(props.onOpenTask !== undefined ? { onOpenTask: props.onOpenTask } : {})}
          {...(props.activeTaskId !== undefined ? { activeTaskId: props.activeTaskId } : {})}
          {...(props.engineConnected !== undefined ? { engineConnected: props.engineConnected } : {})}
          {...(props.onScopeChat !== undefined ? { onScopeChat: props.onScopeChat } : {})}
        />
      </I18nContext.Provider>,
    );
  });
}

import {
  agentTimeMs,
  dagTimeMs,
  orderActivities,
  TERMINAL_DAG_STATUSES,
  TERMINAL_TASK_STATUSES,
  todoCounts,
} from "./activityShelfModel";
import { workflowNodeTasks } from "./activityWorkflowNodes";
import type { ActivityDagRun, ActivityState, ActivityTask } from "./activityTypes";

type ActivityCountState = ActivityState & {
  readonly taskRunningCount?: number;
  readonly taskTotalCount?: number;
  readonly taskAgentRunningCount?: number;
  readonly taskAgentTotalCount?: number;
  readonly dagRunRunningCount?: number;
  readonly dagRunTotalCount?: number;
  readonly dagRunCountsUnavailable?: boolean;
};

/** The selected subagent/task tree: exact task identities and the OS/engine
 *  sessions those tasks own. A run belongs to the tree when it names a tree
 *  session as its parent or contains a node for a tree task. */
export interface DagScope {
  readonly taskIds: ReadonlySet<string>;
  readonly sessionIds: ReadonlySet<string>;
}

export function matchesDagScope(run: ActivityDagRun, scope: DagScope): boolean {
  if (run.parentSessionId !== undefined && scope.sessionIds.has(run.parentSessionId)) return true;
  return run.nodes.some(node => node.taskId !== undefined && scope.taskIds.has(node.taskId));
}

export function buildDagScope(
  root: ActivityTask,
  children: readonly ActivityTask[],
  knownTasks: readonly ActivityTask[],
): DagScope {
  const taskIds = new Set<string>();
  const sessionIds = new Set<string>();
  const add = (task: ActivityTask): boolean => {
    if (taskIds.has(task.taskId)) return false;
    taskIds.add(task.taskId);
    if (task.childSessionId !== undefined) sessionIds.add(task.childSessionId);
    return true;
  };
  add(root);
  for (const child of children) add(child);
  const byId = new Map<string, ActivityTask>([[root.taskId, root]]);
  for (const child of children) byId.set(child.taskId, child);
  for (const task of knownTasks) if (!byId.has(task.taskId)) byId.set(task.taskId, task);
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of byId.values()) {
      if (taskIds.has(task.taskId)) continue;
      if (task.parentSessionId !== undefined && sessionIds.has(task.parentSessionId) && add(task)) changed = true;
    }
  }
  return { taskIds, sessionIds };
}

export interface RunSidebarModel {
  readonly tasks: readonly ActivityTask[];
  readonly dagRows: readonly ActivityDagRun[];
  readonly dags: readonly ActivityDagRun[];
  readonly hasActivity: boolean;
  readonly hasLiveActivity: boolean;
  readonly hasDag: boolean;
  readonly previewGraph: boolean;
  readonly todoChip: string | null;
  readonly agentsChip: string | null;
  readonly dagChip: string | null;
}

function taskActivitiesOf(
  tasks: readonly ActivityTask[],
  dags: readonly ActivityDagRun[],
  knownTaskIds: ReadonlySet<string>,
) {
  const workflow = workflowNodeTasks(dags, knownTaskIds);
  return {
    tasks: orderActivities(
      [...tasks, ...workflow.tasks],
      (task) => TERMINAL_TASK_STATUSES.has(task.status),
      agentTimeMs,
    ),
    workflow,
  };
}

export function mergeRosterTasks(
  roster: readonly ActivityTask[],
  live: ReadonlyMap<string, ActivityTask>,
  dags: readonly ActivityDagRun[],
): readonly ActivityTask[] {
  const byId = new Map<string, ActivityTask>();
  for (const task of roster) {
    const current = live.get(task.taskId);
    byId.set(task.taskId, current === undefined ? task : {
      ...task,
      ...current,
      ...(current.runStats === undefined && task.runStats !== undefined ? { runStats: task.runStats } : {}),
    });
  }
  for (const [id, task] of live) {
    if (!byId.has(id)) byId.set(id, task);
  }
  return taskActivitiesOf([...byId.values()], dags, new Set(byId.keys())).tasks;
}

export function buildRunSidebarModel(
  activities: ActivityState,
  hasDagSource: boolean,
): RunSidebarModel {
  const taskRows = [...activities.tasks.values()];
  const dagRows = [...activities.dags.values()];
  const { tasks, workflow } = taskActivitiesOf(
    taskRows,
    dagRows,
    new Set(taskRows.map((task) => task.taskId)),
  );
  const taskCounts: ActivityCountState = activities;
  const dags = orderActivities(
    dagRows,
    (run) => TERMINAL_DAG_STATUSES.has(run.status),
    dagTimeMs,
  );
  const historyPartial = activities.truncatedTasks === true || activities.truncatedDags === true;
  const hasTaskCount = (taskCounts.taskTotalCount !== undefined && taskCounts.taskTotalCount > 0)
    || (taskCounts.taskAgentTotalCount !== undefined && taskCounts.taskAgentTotalCount > 0);
  const hasActivity = hasDagSource
    || activities.todo !== null
    || tasks.length > 0
    || dags.length > 0
    || hasTaskCount
    || historyPartial;
  const hasLiveActivity = tasks.some((task) => !TERMINAL_TASK_STATUSES.has(task.status))
    || dags.some((run) => !TERMINAL_DAG_STATUSES.has(run.status));

  const todoChip = activities.todo === null ? null : (() => {
    const { done, total } = todoCounts(activities.todo);
    return `${done}/${total}`;
  })();

  let agentsChip: string | null;
  if (
    taskCounts.taskAgentRunningCount !== undefined
    && taskCounts.taskAgentTotalCount !== undefined
  ) {
    agentsChip = taskCounts.taskAgentTotalCount === 0
      ? null
      : `${taskCounts.taskAgentRunningCount}/${taskCounts.taskAgentTotalCount}`;
  } else {
    const hasTaskScalars = taskCounts.taskRunningCount !== undefined
      && taskCounts.taskTotalCount !== undefined;
    const workflowRunning = workflow.tasks.filter((task) => task.status === "running").length;
    const running = hasTaskScalars
      ? taskCounts.taskRunningCount + workflowRunning
      : tasks.filter((task) => task.status === "running").length;
    const total = hasTaskScalars
      ? taskCounts.taskTotalCount + workflow.tasks.length
      : tasks.length;
    agentsChip = total === 0 ? null : `${running}/${total}`;
  }

  let dagChip: string | null = null;
  if (taskCounts.dagRunCountsUnavailable !== true) {
    if (
      taskCounts.dagRunRunningCount !== undefined
      && taskCounts.dagRunTotalCount !== undefined
    ) {
      dagChip = taskCounts.dagRunTotalCount === 0
        ? null
        : `${taskCounts.dagRunRunningCount}/${taskCounts.dagRunTotalCount}`;
    } else {
      const membershipIncomplete = activities.truncatedDagRuns
        ?? activities.truncatedDags === true;
      if (!membershipIncomplete && dags.length > 0) {
        const running = dags.filter(
          (run) => !TERMINAL_DAG_STATUSES.has(run.status),
        ).length;
        dagChip = `${running}/${dags.length}`;
      }
    }
  }

  return {
    tasks,
    dagRows,
    dags,
    hasActivity,
    hasLiveActivity,
    hasDag: hasDagSource || dags.length > 0,
    previewGraph: dags.length > 0 && dags.every((run) =>
      run.graphTruncated === false || (run.graphTruncated !== true && run.truncated !== true)),
    todoChip,
    agentsChip,
    dagChip,
  };
}

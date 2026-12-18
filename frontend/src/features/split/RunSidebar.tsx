// allow: SIZE_OK — one supporting pane owns its chrome (scope, tabs, summary, footer) and routes the shared sections.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useT } from "../../i18n";
import { LoadingStatus } from "../../components/LoadingStatus";
import { IconBranch, IconChevron, IconExternal, IconX } from "../../components/icons";
import { lifeSeenThisRunOf, runActivityMsByTaskOf } from "./activityState";
import type { DagSource } from "./useCompleteDag";
import { useTaskRoster } from "./useTaskRoster";
import { useTaskActivity } from "./useTaskActivity";
import { AgentSection, RunSummary, TodoSection } from "./activityShelfSections";
import { agentTimeMs, agoText, TERMINAL_DAG_STATUSES, todoCounts } from "./activityShelfModel";
import { RunSidebarDag } from "./RunSidebarDag";
import {
  buildRunSidebarModel,
  matchesDagScope,
  mergeRosterTasks,
  type DagScope,
} from "./runSidebarModel";
import type { ActivityState, ActivityTask, TodoPhase } from "./activityTypes";
import { ProcessSection } from "./ProcessSection";
import type { ChatProcesses } from "./useChatProcesses";
import type { ToastKind } from "../../components/SessionTree";

export interface RunSidebarProps {
  readonly activities: ActivityState;
  readonly dagSource?: DagSource;
  readonly processes: ChatProcesses;
  readonly canTerminateProcesses: boolean;
  readonly notify: (message: string, kind?: ToastKind) => void;
  readonly width: number;
  readonly onWidthChange: (px: number) => void;
  readonly onClose: () => void;
  /** Opens a subagent's transcript from its row; rows are plain text without it. */
  readonly onOpenTask?: (taskId: string) => void;
  /** The subagent whose transcript is open; the pane scopes to it. */
  readonly activeTaskId?: string | null;
  /** Returns the pane to the chat scope; absent when there is no scope control. */
  readonly onScopeChat?: () => void;
  /** Engine socket state for the pinned footer. */
  readonly engineConnected?: boolean;
  /** The parent chat's name, shown as the agent scope's parent context. */
  readonly chatName?: string;
  readonly provider?: string;
  readonly model?: string;
}

export const RUN_PANEL_MIN = 240;
export const RUN_PANEL_MAX = 560;
export const RUN_PANEL_DEFAULT = 360;
const RUN_PANEL_KEY_STEP = 24;

export type RunTab = "overview" | "todos" | "agents" | "procs";
const RUN_TABS: readonly RunTab[] = ["overview", "todos", "agents", "procs"];

function inProgressTodos(phases: readonly TodoPhase[]): readonly string[] {
  return phases.flatMap((phase) => phase.tasks.filter((task) => task.status === "in_progress").map((task) => task.content));
}

/** Follow the scoped task's descendants by owned session: direct children are
 *  known from the task store/process snapshot, and deeper children link via
 *  their parent session. */
function buildDagScope(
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

export function RunSidebar({
  activities,
  dagSource,
  processes,
  canTerminateProcesses,
  notify,
  width,
  onWidthChange,
  onClose,
  onOpenTask,
  activeTaskId,
  onScopeChat,
  engineConnected,
  chatName,
  provider,
  model: modelName,
}: RunSidebarProps) {
  const { t } = useT();
  const asideRef = useRef<HTMLElement | null>(null);
  const [nowMs, setNowMs] = useState(Date.now);
  const [tab, setTab] = useState<RunTab>("overview");
  const [scopeOpen, setScopeOpen] = useState(false);
  const [dagExpandSignal, setDagExpandSignal] = useState(0);
  const scopeRef = useRef<HTMLDivElement | null>(null);
  const tabsId = useId();
  const runActivityMsByTask = useMemo(() => runActivityMsByTaskOf(activities), [activities]);
  const model = buildRunSidebarModel(activities, dagSource !== undefined);
  const {
    tasks,
    dagRows,
    dags,
    hasActivity,
    hasLiveActivity,
    previewGraph,
    todoChip,
    agentsChip,
    dagChip,
  } = model;

  const taskRoster = useTaskRoster(dagSource, true);
  const agentTasks = taskRoster.status === "ready"
    ? mergeRosterTasks(taskRoster.tasks, activities.tasks, dagRows)
    : tasks;
  const taskActivity = useTaskActivity(dagSource, activeTaskId ?? null);

  useEffect(() => {
    if (!hasLiveActivity) return undefined;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [hasLiveActivity]);

  useEffect(() => {
    if (!scopeOpen) return undefined;
    scopeRef.current?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')?.focus();
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && scopeRef.current?.contains(event.target)) return;
      setScopeOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setScopeOpen(false);
      scopeRef.current?.querySelector<HTMLButtonElement>(".th-run-scope")?.focus();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [scopeOpen]);

  const processTotal = processes.snapshot?.owners.reduce((sum, owner) => sum + owner.processes.length, 0) ?? 0;
  if (!hasActivity && processTotal === 0) return null;
  const taskLabels = new Map(agentTasks.map((task) => [task.taskId, task.name]));
  const scopeActivity = taskActivity.activity !== null && taskActivity.activity.task.taskId === activeTaskId
    ? taskActivity.activity
    : null;
  // A nested subagent is not in the chat's roster; its own record names it.
  // The roster REST rows omit child_session_id, so take it from the task's
  // own activity record when the roster copy has no session to trace.
  const rosterScopeTask = activeTaskId === null || activeTaskId === undefined
    ? undefined
    : agentTasks.find((task) => task.taskId === activeTaskId);
  const scopeTask: ActivityTask | undefined = rosterScopeTask === undefined
    ? scopeActivity?.task
    : rosterScopeTask.childSessionId === undefined
      && scopeActivity?.task.taskId === rosterScopeTask.taskId
      && scopeActivity.task.childSessionId !== undefined
      ? { ...rosterScopeTask, childSessionId: scopeActivity.task.childSessionId }
      : rosterScopeTask;
  const scopeName = scopeTask === undefined ? null : scopeTask.agentType ?? scopeTask.category ?? scopeTask.name;
  // The engine's live snapshot can peek and terminate, so it wins when it
  // lists the scoped agent; the task store's view covers an agent it does
  // not list, such as one that already finished.
  const liveScopeOwner = scopeTask === undefined ? undefined
    : processes.snapshot?.owners.find((owner) => owner.taskId === scopeTask.taskId);
  const scopedProcesses: ChatProcesses = scopeTask === undefined || liveScopeOwner !== undefined || scopeActivity === null
    ? processes
    : {
        ...processes,
        status: "ready",
        available: true,
        snapshot: {
          at: processes.snapshot?.at ?? scopeActivity.processes.at,
          owners: [...(processes.snapshot?.owners ?? []), ...scopeActivity.processes.owners],
        },
      };
  const scopeOwner = scopeTask === undefined ? undefined
    : scopedProcesses.snapshot?.owners.find((owner) => owner.taskId === scopeTask.taskId);
  const liveChildAgents = scopeOwner === undefined ? []
    : agentTasks.filter((task) => task.parentSessionId === scopeOwner.sessionId);
  const childAgents = [
    ...liveChildAgents,
    ...(scopeActivity?.children ?? []).filter((child) => !liveChildAgents.some((task) => task.taskId === child.taskId)),
  ];
  const scopeTodoCounts = scopeActivity?.todo == null ? null : todoCounts(scopeActivity.todo);
  const dagScope = scopeTask === undefined
    ? undefined
    : buildDagScope(scopeTask, childAgents, [
        ...agentTasks,
        ...(scopeActivity === null ? [] : [scopeActivity.task]),
      ]);
  const scopedDags = dagScope === undefined ? dags : dags.filter(run => matchesDagScope(run, dagScope));
  const scopedDagChip = dagScope === undefined
    ? dagChip
    : dagChip === null || scopedDags.length === 0
      ? null
      : `${scopedDags.filter(run => !TERMINAL_DAG_STATUSES.has(run.status)).length}/${scopedDags.length}`;
  const parentTodos = activities.todo === null ? [] : inProgressTodos(activities.todo);
  const freshnessCtx = {
    runInFlight: activities.runInFlight === true,
    lifeSeenThisRun: lifeSeenThisRunOf(activities),
    runActivityMsByTask,
  };
  const runningAgents = agentsChip?.split("/")[0] ?? "—";

  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const aside = asideRef.current;
    if (!aside) return;
    const right = aside.getBoundingClientRect().right;
    const move = (pointerEvent: PointerEvent): void => {
      onWidthChange(Math.min(RUN_PANEL_MAX, Math.max(RUN_PANEL_MIN, Math.round(right - pointerEvent.clientX))));
    };
    const up = (): void => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  };

  const onKeyResize = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onWidthChange(Math.min(RUN_PANEL_MAX, width + RUN_PANEL_KEY_STEP));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onWidthChange(Math.max(RUN_PANEL_MIN, width - RUN_PANEL_KEY_STEP));
    }
  };

  const tabLabel = (id: RunTab): string => t(id === "todos" ? "run.chipTodos" : id === "agents" ? "run.chipAgents" : id === "procs" ? "run.chipProcesses" : "run.tab.overview");
  const tabCount = (id: RunTab): string | null =>
    scopeTask !== undefined
      ? id === "todos" ? (scopeTodoCounts === null ? null : `${scopeTodoCounts.done}/${scopeTodoCounts.total}`)
        : id === "agents" ? String(childAgents.length) : id === "procs" ? String(scopedProcessCount(scopedProcesses, scopeOwner?.sessionId)) : null
      : id === "todos" ? todoChip : id === "agents" ? agentsChip : id === "procs" && processTotal > 0 ? String(processes.runningCount) : null;
  const tabChip = (id: RunTab): string | null =>
    id === "todos" ? "todo" : id === "agents" ? "agents" : id === "procs" ? "processes" : null;

  const todoBody = scopeTask !== undefined
    ? scopeActivity?.todo != null
      ? <TodoSection phases={scopeActivity.todo} runInFlight={scopeTask.status === "running"} t={t} />
      : taskActivity.status === "loading"
        ? <p className="th-activity-empty th-run-empty" role="status">{t("chat.loading")}</p>
        : <p className="th-activity-empty th-run-empty">{t("run.agentTodosEmpty", { name: scopeName ?? "" })}</p>
    : activities.todo !== null
    ? <TodoSection phases={activities.todo} runInFlight={activities.runInFlight === true} t={t} />
    : <p className="th-activity-empty th-run-empty">{t("activity.emptyTodo")}</p>;
  const agentsBody = taskRoster.status === "loading"
    ? <LoadingStatus className="th-activity-empty">{t("chat.loading")}</LoadingStatus>
    : taskRoster.status === "error"
      ? <p className="th-activity-empty" role="alert">
          <button type="button" className="th-activity-view-btn" data-activity-roster-retry onClick={taskRoster.retry}>{t("common.retry")}</button>
        </p>
      : agentTasks.length > 0
        ? <AgentSection tasks={agentTasks} nowMs={nowMs} freshnessCtx={freshnessCtx} t={t} onOpenTask={onOpenTask} activeTaskId={activeTaskId} />
        : <p className="th-activity-empty th-run-empty">{t("activity.emptyAgents")}</p>;
  const childAgentsBody = childAgents.length > 0
    ? <AgentSection tasks={childAgents} nowMs={nowMs} freshnessCtx={freshnessCtx} t={t} onOpenTask={onOpenTask} activeTaskId={activeTaskId} />
    : <p className="th-activity-empty th-run-empty">{t("run.emptyChildAgents", { name: scopeName ?? "" })}</p>;
  const processBody = (
    <ProcessSection
      processes={scopedProcesses}
      taskLabels={taskLabels}
      canTerminate={canTerminateProcesses && scopedProcesses === processes}
      notify={notify}
      t={t}
      {...(scopeTask === undefined ? {} : { scopeTaskId: scopeTask.taskId })}
    />
  );

  const summary = scopeTask !== undefined
    ? (
      <div className="th-run-summary" data-run-summary="agent">
        <div className="th-run-summary-row">
          <span className="th-run-summary-lead">{t("run.summaryAgent", { name: scopeName ?? "", status: t(`activity.status.${scopeTask.status}`) })}</span>
          <span className="th-run-summary-meta">{t("run.summaryRight", { agents: childAgents.filter((task) => task.status === "running").length, processes: scopedProcessCount(scopedProcesses, scopeOwner?.sessionId) })}</span>
        </div>
        <div className="th-run-context" data-run-parent-context>
          <span className="th-run-context-label">{parentTodos.length > 0 ? t("run.parentTodo") : t("run.parentChat")}</span>
          <span className="th-run-context-text">{parentTodos[0] ?? chatName ?? t("run.thisChat")}</span>
        </div>
      </div>
    )
    : activities.todo !== null
      ? <RunSummary phases={activities.todo} right={t("run.summaryRight", { agents: runningAgents, processes: processes.runningCount })} t={t} />
      : null;
  const primaryTodo = activities.todo?.flatMap((phase) => phase.tasks).find((task) => task.status === "in_progress")
    ?? activities.todo?.flatMap((phase) => phase.tasks).find((task) => task.status === "pending");
  const primaryTask = agentTasks.find((task) => task.status === "running") ?? agentTasks[0];

  const section = (id: string, title: string, meta: string | null, body: React.ReactNode) => (
    <details className="th-run-section" data-run-section={id} open>
      <summary className="th-run-section-head">
        <span className="th-run-section-title">{title}</span>
        {meta !== null && <span className="th-run-section-count">{meta}</span>}
      </summary>
      {body}
    </details>
  );

  const overview = scopeTask !== undefined
    ? <>
        {section("todo", t("run.tab.todos"), null, todoBody)}
        {section("agents", t("run.childAgents"), childAgents.length > 0 ? String(childAgents.length) : t("run.none"), childAgentsBody)}
        {section("processes", t("run.processes"), t("processes.runningCount", { count: scopedProcessCount(scopedProcesses, scopeOwner?.sessionId) }), processBody)}
      </>
    : <>
        {hasActivity ? <>
          {section("todo", t("run.tab.todos"), todoChip, todoBody)}
          {section("agents", t("run.subagents"), agentsChip, agentsBody)}
        </> : null}
        {section("processes", t("run.processes"), processTotal > 0 ? t("processes.runningCount", { count: processes.runningCount }) : null, processBody)}
      </>;

  const body = tab === "overview" ? <>{summary}{overview}</>
    : tab === "todos" ? todoBody
      : tab === "agents" ? (scopeTask !== undefined ? childAgentsBody : agentsBody)
        : processBody;

  const scopeStart = scopeTask === undefined ? null : agentTimeMs(scopeTask);
  const footerLeft = scopeTask !== undefined
    ? t("run.footerScoped", { name: scopeName ?? "" })
    : engineConnected === undefined ? null : t(engineConnected ? "chat.header.engineConnected" : "chat.header.engineDisconnected");
  const footerRight = scopeStart !== null
    ? t("run.runTime", { time: agoText(nowMs - scopeStart) })
    : t("run.runTime", { time: agentTasks.length > 0 ? agoText(nowMs - Math.min(...agentTasks.map((task) => agentTimeMs(task) ?? nowMs))) : "—" });

  return (
    <aside
      ref={asideRef}
      className="th-run"
      aria-label={t("run.title")}
      data-run-sidebar
      data-run-scope={scopeTask === undefined ? "chat" : "agent"}
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape" || scopeOpen) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div
        className="th-run-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={t("run.resize")}
        aria-valuemin={RUN_PANEL_MIN}
        aria-valuemax={RUN_PANEL_MAX}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={onKeyResize}
        onDoubleClick={() => onWidthChange(RUN_PANEL_DEFAULT)}
      />
      <header className="th-run-head">
        <span className="th-run-title">{t("run.title")}</span>
        <div className="th-run-scope-wrap" ref={scopeRef}>
          <button
            type="button"
            className="th-run-scope"
            aria-haspopup="listbox"
            aria-expanded={scopeOpen}
            aria-label={t("run.scopeLabel", { scope: scopeName ?? t("run.thisChat") })}
            data-run-scope-trigger
            disabled={onScopeChat === undefined && onOpenTask === undefined}
            onClick={() => setScopeOpen((open) => !open)}
          >
            <IconBranch size={12} />
            <span className="th-run-scope-name">{scopeName ?? t("run.thisChat")}</span>
            <IconChevron size={12} className="th-run-scope-chevron" />
          </button>
          {scopeOpen && (
            <ul className="th-run-scope-menu" role="listbox" aria-label={t("run.scopeMenu")}
              onKeyDown={(event) => {
                if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
                const current = options.findIndex((option) => option === document.activeElement);
                const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : (current + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length;
                options[next]?.focus();
              }}>
              <li>
                <button type="button" role="option" aria-selected={scopeTask === undefined} className="th-run-scope-option" data-run-scope-option="chat"
                  onClick={() => { setScopeOpen(false); onScopeChat?.(); }}>
                  {t("run.thisChat")}
                </button>
              </li>
              {agentTasks.map((task) => (
                <li key={task.taskId}>
                  <button type="button" role="option" aria-selected={task.taskId === activeTaskId} className="th-run-scope-option" data-run-scope-option={task.taskId}
                    disabled={onOpenTask === undefined}
                    onClick={() => { setScopeOpen(false); onOpenTask?.(task.taskId); }}>
                    <span className="th-run-scope-option-name">{task.agentType ?? task.category ?? task.name}</span>
                    <span className="th-run-scope-option-task">{task.taskSummary ?? task.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <span className="th-run-head-grow" />
        {(dagSource !== undefined || scopedDags.length > 0) && (
          <button
            type="button"
            className="th-btn th-btn--ghost th-run-dag-btn"
            data-run-expand
            {...(scopedDagChip === null ? {} : { "data-run-chip": "dag" })}
            aria-label={t("run.expand")}
            onClick={() => setDagExpandSignal((signal) => signal + 1)}
          >
            <IconExternal size={14} />
            <span className="th-run-chip-label">{t("run.chipDag")}</span>
            {scopedDagChip !== null && <span className="th-run-chip-count">{scopedDagChip}</span>}
          </button>
        )}
        <button type="button" className="th-btn-icon th-run-close" title={t("run.close")} aria-label={t("run.close")} data-run-close onClick={onClose}>
          <IconX size={14} />
        </button>
      </header>
      <div className="th-run-tabs" role="tablist" aria-label={t("run.title")} data-run-chips>
        {RUN_TABS.map((id) => {
          const count = tabCount(id);
          const chip = tabChip(id);
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`${tabsId}-${id}`}
              aria-controls={`${tabsId}-panel`}
              tabIndex={tab === id ? 0 : -1}
              className={`th-run-tab${tab === id ? " th-run-tab--on" : ""}`}
              aria-selected={tab === id}
              data-run-tab={id}
              {...(chip !== null && count !== null ? { "data-run-chip": chip } : {})}
              onClick={() => setTab(id)}
              onKeyDown={(event) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === "Home" ? RUN_TABS[0] : event.key === "End" ? RUN_TABS[RUN_TABS.length - 1]
                  : RUN_TABS[(RUN_TABS.indexOf(id) + (event.key === "ArrowRight" ? 1 : RUN_TABS.length - 1)) % RUN_TABS.length];
                if (next !== undefined) {
                  setTab(next);
                  document.getElementById(`${tabsId}-${next}`)?.focus();
                }
              }}
            >
              <span className="th-run-chip-label">{tabLabel(id)}</span>
              {count !== null && <span className="th-run-chip-count">{count}</span>}
            </button>
          );
        })}
      </div>
      <div className="th-run-body" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${tab}`} data-run-tabpanel={tab}>
        {tab === "overview" ? <>
          {scopeTask === undefined && (primaryTask !== undefined || primaryTodo !== undefined || provider !== undefined || modelName !== undefined) ? (
            <div className="th-run-summary th-run-summary--primary" data-run-summary="primary">
              {primaryTask !== undefined && <>
                <span className="th-run-summary-category"><span className="th-run-summary-label">{t("run.summaryCategory")}</span>{primaryTask.agentType ?? primaryTask.category ?? primaryTask.name}</span>
                <span className="th-run-summary-task"><span className="th-run-summary-label">{t("run.summaryTask")}</span>{primaryTask.taskSummary ?? primaryTask.name}</span>
              </>}
              {primaryTodo !== undefined && <span className="th-run-summary-task"><span className="th-run-summary-label">{t("run.summaryTask")}</span>{primaryTodo.content}</span>}
              {(provider !== undefined || modelName !== undefined || primaryTask?.model !== undefined) && (
                <span className="th-run-summary-model"><span className="th-run-summary-label">{t("run.summaryModel")}</span>{[provider, modelName ?? primaryTask?.model].filter((value) => value !== undefined).join(" · ")}</span>
              )}
            </div>
          ) : null}
          {body}
        </> : body}
      </div>
      <RunSidebarDag
        activities={activities}
        {...(dagSource === undefined ? {} : { dagSource })}
        dags={scopedDags}
        dagChip={scopedDagChip}
        previewGraph={previewGraph && scopedDags.length > 0}
        {...(dagScope === undefined ? {} : { scope: dagScope })}
        expandSignal={dagExpandSignal}
        t={t}
      />
      <footer className="th-run-foot" data-run-footer>
        <span className="th-run-foot-left">{footerLeft}</span>
        <span className="th-run-foot-right">{footerRight}</span>
      </footer>
    </aside>
  );
}

function scopedProcessCount(processes: ChatProcesses, sessionId: string | undefined): number {
  if (sessionId === undefined || processes.snapshot === null) return 0;
  return processes.snapshot.owners
    .filter((owner) => owner.sessionId === sessionId || owner.parentSessionId === sessionId)
    .reduce((sum, owner) => sum + owner.processes.filter((process) => process.status === "running").length, 0);
}

export { todoCounts };

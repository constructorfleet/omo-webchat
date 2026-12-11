import { useEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useT } from "../../i18n";
import { IconX } from "../../components/icons";
import { lifeSeenThisRunOf, runActivityMsByTaskOf } from "./activityState";
import type { DagSource } from "./useCompleteDag";
import { useTaskRoster } from "./useTaskRoster";
import { AgentSection, TodoSection } from "./activityShelfSections";
import { RunSidebarDag } from "./RunSidebarDag";
import {
  buildRunSidebarModel,
  mergeRosterTasks,
} from "./runSidebarModel";
import type { ActivityState } from "./activityTypes";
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
  readonly activeTaskId?: string | null;
}

export const RUN_PANEL_MIN = 240;
export const RUN_PANEL_MAX = 560;
const RUN_PANEL_KEY_STEP = 24;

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
}: RunSidebarProps) {
  const { t } = useT();
  const asideRef = useRef<HTMLElement | null>(null);
  const [nowMs, setNowMs] = useState(Date.now);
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

  useEffect(() => {
    if (!hasLiveActivity) return undefined;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [hasLiveActivity]);

  const processTotal = processes.snapshot?.owners.reduce((sum, owner) => sum + owner.processes.length, 0) ?? 0;
  if (!hasActivity && processTotal === 0) return null;
  const taskLabels = new Map(agentTasks.map((task) => [task.taskId, task.name]));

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

  return (
    <aside
      ref={asideRef}
      className="th-run"
      style={{ "--th-run-width": `${width}px` } as React.CSSProperties}
      aria-label={t("run.title")}
      data-run-sidebar
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape") return;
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
        onDoubleClick={() => onWidthChange(320)}
      />
      <header className="th-run-head">
        <span className="th-run-title">{t("run.title")}</span>
        <button
          type="button"
          className="th-btn-icon th-run-close"
          title={t("run.collapse")}
          aria-label={t("run.collapse")}
          onClick={onClose}
        >
          <IconX size={14} />
        </button>
      </header>
      <div className="th-run-chips" data-run-chips>
        {todoChip !== null && (
          <span className="th-run-chip" data-run-chip="todo">
            <span className="th-run-chip-label">{t("run.chipTodos")}</span>
            <span className="th-run-chip-count">{todoChip}</span>
          </span>
        )}
        {agentsChip !== null && (
          <span className="th-run-chip" data-run-chip="agents">
            <span className="th-run-chip-label">{t("run.chipAgents")}</span>
            <span className="th-run-chip-count">{agentsChip}</span>
          </span>
        )}
        {dagChip !== null && (
          <span className="th-run-chip" data-run-chip="dag">
            <span className="th-run-chip-label">{t("run.chipDag")}</span>
            <span className="th-run-chip-count">{dagChip}</span>
          </span>
        )}
        {processTotal > 0 && (
          <span className="th-run-chip" data-run-chip="processes">
            <span className="th-run-chip-label">{t("run.chipProcesses")}</span>
            <span className="th-run-chip-count">{processes.runningCount}</span>
          </span>
        )}
      </div>
      <div className="th-run-body">
        {hasActivity ? <>
        <details className="th-run-section" data-run-section="todo" open>
          <summary className="th-run-section-head">
            <span className="th-run-section-title">{t("run.thisChat")}</span>
            {todoChip !== null && <span className="th-run-section-count">{todoChip}</span>}
          </summary>
          {activities.todo !== null
            ? <TodoSection phases={activities.todo} runInFlight={activities.runInFlight === true} t={t} />
            : <p className="th-activity-empty">{t("activity.emptyTodo")}</p>}
        </details>
        <details className="th-run-section" data-run-section="agents" open>
          <summary className="th-run-section-head">
            <span className="th-run-section-title">{t("run.subagents")}</span>
            {agentsChip !== null && <span className="th-run-section-count">{agentsChip}</span>}
          </summary>
          {taskRoster.status === "loading"
            ? <p className="th-activity-empty" role="status">{t("chat.loading")}</p>
            : taskRoster.status === "error"
              ? <p className="th-activity-empty" role="alert">
                  <button type="button" className="th-activity-view-btn" data-activity-roster-retry onClick={taskRoster.retry}>{t("common.retry")}</button>
                </p>
            : agentTasks.length > 0
              ? <AgentSection
                  tasks={agentTasks}
                  nowMs={nowMs}
                  freshnessCtx={{
                    runInFlight: activities.runInFlight === true,
                    lifeSeenThisRun: lifeSeenThisRunOf(activities),
                    runActivityMsByTask,
                  }}
                  t={t}
                  onOpenTask={onOpenTask}
                  activeTaskId={activeTaskId}
                />
              : <p className="th-activity-empty">{t("activity.emptyAgents")}</p>}
        </details>
        </> : null}
        <details className="th-run-section" data-run-section="processes" open>
          <summary className="th-run-section-head">
            <span className="th-run-section-title">{t("run.processes")}</span>
            {processTotal > 0 && <span className="th-run-section-count">{t("processes.runningCount", { count: processes.runningCount })}</span>}
          </summary>
          <ProcessSection processes={processes} taskLabels={taskLabels} canTerminate={canTerminateProcesses} notify={notify} t={t} />
        </details>
      </div>
      <RunSidebarDag
        activities={activities}
        {...(dagSource === undefined ? {} : { dagSource })}
        dags={dags}
        dagChip={dagChip}
        previewGraph={previewGraph}
        t={t}
      />
    </aside>
  );
}

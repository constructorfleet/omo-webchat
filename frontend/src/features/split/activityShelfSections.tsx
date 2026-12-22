import { useState } from "react";
import type { Translate } from "../../i18n";
import { agentFreshness, type AgentFreshnessContext } from "./activityState";
import {
  agoText,
  agentTimeMs,
  compactTokRate,
  glyphKind,
  lastActivityMs,
  statusKind,
  statusLabel,
  todoCounts,
  type GlyphKind,
  type StatusKind,
} from "./activityShelfModel";
import type { ActivityTask, TodoPhase } from "./activityTypes";

export function RunSummary({ phases, right, t }: {
  readonly phases: readonly TodoPhase[];
  readonly right: string;
  readonly t: Translate;
}) {
  const { done, total } = todoCounts(phases);
  return <div className="th-run-summary" data-run-summary="chat">
    <div className="th-run-summary-row">
      <span className="th-run-summary-lead">{t("run.summaryTodos", { done, total })}</span>
      <span className="th-run-summary-meta">{right}</span>
    </div>
    <div className="th-run-segments" aria-label={`${done}/${total}`}>
      {phases.flatMap((phase) => phase.tasks).map((task, index) =>
        <span key={index} className={`th-run-segment th-run-segment--${task.status}`} />)}
    </div>
  </div>;
}

export function ActivityChip({ kind, label }: {
  readonly kind: StatusKind;
  readonly label: string;
}) {
  return <span className={`th-activity-chip th-activity-chip--${kind}`}>{label}</span>;
}

/** Rail lane (drawn by CSS pseudo-elements); `live` spins only observably running work. */
function StatusGlyph({ kind, live = false }: {
  readonly kind: GlyphKind;
  readonly live?: boolean;
}) {
  return (
    <span className="th-activity-lane" aria-hidden="true">
      <span className={`th-activity-glyph th-activity-glyph--${kind}${live ? " th-activity-glyph--live" : ""}`} />
    </span>
  );
}

function AgentRow({ task, nowMs, freshnessCtx, t, onOpen, active }: {
  readonly task: ActivityTask;
  readonly nowMs: number;
  readonly freshnessCtx: AgentFreshnessContext;
  readonly t: Translate;
  readonly onOpen: ((taskId: string) => void) | undefined;
  readonly active: boolean;
}) {
  const freshness = agentFreshness(task, nowMs, freshnessCtx);
  const time = agentTimeMs(task);
  const lastMs = lastActivityMs(task);
  const progress = task.liveProgress;
  const tool = progress?.currentTool;
  const turns = task.runStats?.turns ?? progress?.turns;
  const lastLine = progress?.lastAssistantLine;
  const tokensPerSecond = progress?.tokensPerSecond;
  const toolCalls = task.runStats?.toolCalls ?? progress?.toolCalls;
  const route = task.agentType ?? task.category;
  const title = route ?? task.name;
  const elapsed = time === null ? null : agoText(nowMs - time);
  // Severed work is not observably progressing: alarm glyph, no spin.
  const glyph: GlyphKind = freshness === "severed" ? "error" : glyphKind(task.status);
  const hasDetail = tool !== undefined || lastLine !== undefined || turns !== undefined
    || toolCalls !== undefined || tokensPerSecond !== undefined;
  return (
    <li
      className={`th-activity-agent th-activity-agent--${glyph}${freshness === "severed" ? " th-activity-severed" : ""}${active ? " th-activity-agent--active" : ""}`}
    >
      <StatusGlyph kind={glyph} live={glyph === "running"} />
      <div className="th-activity-agent-body">
        <div className="th-activity-agent-head">
          {onOpen !== undefined ? (
            <button type="button" className="th-activity-agent-name th-activity-agent-open"
              title={t("subagent.open")} aria-current={active ? "page" : undefined}
              data-subagent-open={task.taskId} onClick={() => onOpen(task.taskId)}>
              {title}
            </button>
          ) : (
            <span className="th-activity-agent-name">{title}</span>
          )}
          <ActivityChip kind={statusKind(task.status)} label={statusLabel(t, task.status)} />
          {task.model !== undefined && <span className="th-subagent-model" title={task.model} data-subagent-model>{task.model}</span>}
          <span className="th-activity-agent-trail">
            {elapsed !== null && (
              <span className="th-activity-agent-meta" data-agent-duration=""
                aria-label={t("activity.duration", { n: elapsed })}>
                {elapsed}
              </span>
            )}
            {freshness === "quiet" && lastMs !== null && (
              <span className="th-activity-agent-meta th-activity-quiet-note">
                {t("activity.lastUpdateAgo", { n: agoText(nowMs - lastMs) })}
              </span>
            )}
            {freshness === "severed" && (
              <span className="th-activity-severed-note">{t("activity.severed")}</span>
            )}
          </span>
        </div>
        {task.taskSummary !== undefined && (
          <div className="th-activity-agent-task">{task.taskSummary}</div>
        )}
        {hasDetail && (
          <div className="th-activity-agent-detail">
            {tool !== undefined && <span className="th-activity-agent-tool">{tool}</span>}
            {lastLine !== undefined && (
              <span className="th-activity-agent-lastline">{lastLine}</span>
            )}
            {turns !== undefined && (
              <span className="th-activity-agent-meta th-activity-agent-turns">
                {t("activity.turns")}
                {" "}
                {turns}
              </span>
            )}
            {toolCalls !== undefined && (
              <span className="th-activity-agent-meta th-activity-agent-toolcalls">
                {t("activity.toolCalls")}
                {" "}
                {toolCalls}
              </span>
            )}
            {tokensPerSecond !== undefined && (
              <span className="th-activity-agent-meta th-activity-agent-rate">
                {t("activity.tokensPerSecond", { n: compactTokRate(tokensPerSecond) })}
              </span>
            )}
          </div>
        )}
        <div className="th-activity-agent-footer">
          <div className="th-activity-agent-progress" aria-hidden="true">
            <span className="th-activity-agent-progress-fill" />
          </div>
          {onOpen !== undefined && <button type="button" className="th-btn th-btn--ghost th-agent-card-open"
            data-agent-open={task.taskId} onClick={() => onOpen(task.taskId)}>{t("activity.open")}</button>}
        </div>
      </div>
    </li>
  );
}

export function AgentSection({ tasks, nowMs, freshnessCtx, t, onOpenTask, activeTaskId }: {
  readonly tasks: readonly ActivityTask[];
  readonly nowMs: number;
  readonly freshnessCtx: AgentFreshnessContext;
  readonly t: Translate;
  readonly onOpenTask?: ((taskId: string) => void) | undefined;
  readonly activeTaskId?: string | null | undefined;
}) {
  // The tab carries the section title and compact counts; the panel body
  // stays pure rows.
  return (
    <section className="th-activity-section">
      <ul className="th-activity-agents th-activity-timeline">
        {tasks.map((task) => (
          <AgentRow key={task.taskId} task={task} nowMs={nowMs} freshnessCtx={freshnessCtx} t={t}
            onOpen={onOpenTask} active={task.taskId === activeTaskId} />
        ))}
      </ul>
    </section>
  );
}

function todoChipKind(status: string): StatusKind {
  if (status === "completed") return "ok";
  if (status === "in_progress") return "running";
  return "muted";
}

export function TodoSection({ phases, runInFlight, t }: {
  readonly phases: readonly TodoPhase[];
  readonly runInFlight: boolean;
  readonly t: Translate;
}) {
  const [showCompleted, setShowCompleted] = useState(true);
  const completedCount = phases.reduce(
    (count, phase) => count + phase.tasks.filter((task) => task.status === "completed").length,
    0,
  );
  const toggleLabel = t(showCompleted ? "run.hideCompleted" : "run.showCompleted");
  return (
    <section className="th-activity-section">
      {completedCount > 0 && (
        <button type="button" className="th-btn th-btn--ghost th-activity-completed-toggle"
          data-todo-completed-toggle aria-pressed={!showCompleted}
          onClick={() => setShowCompleted((visible) => !visible)}>
          {toggleLabel}
        </button>
      )}
      <ul className="th-activity-phases">
        {phases.map((phase) => {
          const visibleTasks = showCompleted
            ? phase.tasks
            : phase.tasks.filter((task) => task.status !== "completed");
          return (
            <li key={phase.name} className="th-activity-phase">
              <details className="th-activity-phase-disclosure" data-todo-phase open>
                <summary className="th-activity-phase-head">
                  <span className="th-activity-phase-name">{phase.name}</span>
                  <span className="th-activity-phase-count">{todoCounts([phase]).done}/{phase.tasks.length}</span>
                </summary>
                <ul className="th-activity-timeline">
                  {visibleTasks.map((task, index) => (
                    <li
                      key={`${phase.name}:${index}`}
                      className={`th-activity-todo-task th-activity-todo-task--${task.status}`}
                    >
                      <StatusGlyph kind={glyphKind(task.status)} live={runInFlight && task.status === "in_progress"} />
                      <span className="th-activity-todo-text">{task.content}</span>
                      <ActivityChip kind={todoChipKind(task.status)} label={t(`activity.todoStatus.${task.status}`)} />
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

import { useContext, useEffect, useState, type ReactNode } from "react";
import { IconCheck } from "../../components/icons";
import { useT } from "../../i18n";
import { agentTimeMs, agoText, statusLabel, TERMINAL_TASK_STATUSES } from "./activityShelfModel";
import { SubagentTasksContext } from "./subagentNavigation";
import { ToolCardBody } from "./ToolCardBody";

interface SubagentCardProps {
  readonly taskIds: readonly string[];
  readonly toolCallId: string;
  readonly title: string;
  readonly route: string | undefined;
  readonly fallbackStatus: "running" | "ok" | "error";
  readonly text: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly actions: ReactNode;
  readonly className: string;
}

export function SubagentCard(props: SubagentCardProps) {
  const { t } = useT();
  const tasks = useContext(SubagentTasksContext);
  const task = tasks.get(props.taskIds[0] ?? "");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (task?.status !== "running") return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [task?.status]);
  const status = task === undefined ? props.fallbackStatus : task.status === "completed" ? "ok"
    : TERMINAL_TASK_STATUSES.has(task.status) ? "error" : "running";
  const label = task === undefined ? t(status === "running" ? "tool.running" : status === "ok" ? "tool.done" : "tool.error") : statusLabel(t, task.status);
  const start = task === undefined ? null : agentTimeMs(task);
  const end = task !== undefined && TERMINAL_TASK_STATUSES.has(task.status) ? Date.parse(task.updatedAt ?? "") : now;
  return <div className={`th-tool th-subagent-card th-chat-record th-tool--${status}${props.className}`} data-tool-call-id={props.toolCallId} data-subagent-card>
    <span className="th-chat-record-rail" aria-hidden="true" />
    <button type="button" className="th-tool-head th-subagent-card-head" aria-expanded={props.open} onClick={props.onToggle}>
      <span className={`th-tool-glyph th-tool-glyph--${status}`} aria-hidden="true">{status === "ok" ? <IconCheck size={12} /> : status === "error" ? "!" : null}</span>
      <strong>{t("subagent.card", { name: task?.agentType ?? task?.category ?? props.route ?? props.title })}</strong>
      <span className={`th-tool-status th-tool-status--${status}`}>{label}</span>
      {start !== null && Number.isFinite(end) && <span data-subagent-elapsed>{agoText(end - start)}</span>}
    </button>
    <p className="th-subagent-card-summary th-tool-name">{task?.taskSummary ?? props.title}</p>
    {props.text !== "" && <p className="th-tool-preview">{props.text.split("\n").filter((line) => line.trim() !== "").at(-1)}</p>}
    {(task?.model !== undefined || props.actions !== null) && <div className="th-subagent-card-meta">
      {task?.model !== undefined && <span className="th-subagent-model" title={task.model} data-subagent-model>{task.model}</span>}
      {props.actions}
    </div>}
    {props.open && props.text.length > 0 && <ToolCardBody text={props.text} />}
  </div>;
}

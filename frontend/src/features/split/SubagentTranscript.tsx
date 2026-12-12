import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ModalDialog } from "../../components/ModalDialog";
import { IconChevron, IconFile, IconX } from "../../components/icons";
import { useT } from "../../i18n";
import { ActivityChip } from "./activityShelfSections";
import { agoText, statusKind, statusLabel, TERMINAL_TASK_STATUSES } from "./activityShelfModel";
import { parseEntries } from "./chatEntries";
import { ChatTranscript } from "./ChatTranscript";
import type { SubagentTask } from "./subagentTranscriptParse";
import { mergeTranscriptItems } from "./useChatFrameState";
import { useSubagentTranscript } from "./useSubagentTranscript";
import { CopyControl } from "./CopyControl";
import type { ResolvedTurnDisplay, TurnBlockType } from "../../lib/turnDisplaySettings";

export interface SubagentTranscriptProps {
  readonly wsId: string;
  readonly chatId: string;
  readonly chatName: string;
  readonly taskId: string;
  readonly focused: boolean;
  readonly turnDisplay?: Readonly<Record<TurnBlockType, ResolvedTurnDisplay>> | undefined;
  /** Opens another task's transcript, or returns to the conversation with null. */
  readonly onNavigate: (taskId: string | null) => void;
}

const NO_TOOL_CALLS = {};

function taskTitle(task: { readonly name: string; readonly taskSummary?: string }): string {
  return task.taskSummary ?? task.name;
}

function elapsedMs(task: SubagentTask, nowMs: number, finished: boolean): number | null {
  const start = Date.parse(task.startedAt ?? task.createdAt ?? "");
  if (!Number.isFinite(start)) return null;
  const end = finished ? Date.parse(task.updatedAt ?? "") : nowMs;
  return Number.isFinite(end) ? Math.max(0, end - start) : null;
}

export function SubagentTranscript({ wsId, chatId, chatName, taskId, focused, turnDisplay, onNavigate }: SubagentTranscriptProps) {
  const { t } = useT();
  const view = useSubagentTranscript(wsId, chatId, taskId);
  const task = view.task;
  const finished = task !== null && TERMINAL_TASK_STATUSES.has(task.status);
  const [nowMs, setNowMs] = useState(Date.now);
  const [briefOpen, setBriefOpen] = useState(false);
  useEffect(() => {
    if (task === null || finished) return undefined;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [task, finished]);

  const items = useMemo(() => mergeTranscriptItems(parseEntries(view.entries), []), [view.entries]);
  const first = items[0];
  const hasBrief = first?.kind === "message" && first.message.role === "user";
  const brief = hasBrief ? (first.message.blocks ?? []).map((block) => block.text ?? "").join("\n") : "";
  const transcriptItems = hasBrief ? items.slice(1) : items;
  const parent = view.lineage[view.lineage.length - 1];
  const parentName = parent !== undefined ? taskTitle(parent) : chatName;
  const route = task?.agentType ?? task?.category;
  const elapsed = task === null ? null : elapsedMs(task, nowMs, finished);

  return (
    <div className="th-chat-main th-subagent" data-subagent-task={taskId}>
      <div className="th-chat-main-content">
        <div className="th-subagent-head">
          <nav className="th-subagent-crumbs" aria-label={t("subagent.breadcrumbs")}>
            <ol>
              <li>
                <button type="button" className="th-subagent-crumb" onClick={() => onNavigate(null)}>{chatName}</button>
              </li>
              {view.lineage.map(item => (
                <li key={item.taskId}>
                  <IconChevron size={10} />
                  <button type="button" className="th-subagent-crumb" onClick={() => onNavigate(item.taskId)}>{taskTitle(item)}</button>
                </li>
              ))}
              <li aria-current="page">
                <IconChevron size={10} />
                <span className="th-subagent-crumb th-subagent-crumb--current">{task !== null ? taskTitle(task) : taskId}</span>
                {task !== null && <ActivityChip kind={statusKind(task.status)} label={statusLabel(t, task.status)} />}
              </li>
            </ol>
          </nav>
          {brief.length > 0 && <button type="button" className="th-btn th-btn--ghost th-subagent-brief"
            aria-haspopup="dialog" onClick={() => setBriefOpen(true)}>
            <IconFile size={14} />{t("subagent.viewBrief")}
          </button>}
          <button type="button" className="th-btn-icon th-subagent-close" title={t("subagent.close")}
            aria-label={t("subagent.close")} onClick={() => onNavigate(null)}>
            <IconX size={14} />
          </button>
        </div>
        <div className="th-subagent-meta" data-agent-meta>
          <strong>{route ?? task?.name ?? taskId}</strong>
          {task?.model !== undefined && <span>{task.model}</span>}
          {task !== null && <ActivityChip kind={statusKind(task.status)} label={statusLabel(t, task.status)} />}
          {elapsed !== null && <span>{agoText(elapsed)}</span>}
          <button type="button" className="th-btn th-btn--ghost th-subagent-parent"
            onClick={() => onNavigate(parent?.taskId ?? null)}>
            {t("subagent.parent", { name: parentName })}
          </button>
        </div>
        {brief.length > 0 && <ModalDialog open={briefOpen} onClose={() => setBriefOpen(false)}
          labelledBy="th-subagent-brief-title" closeLabel={t("common.close")} variant="wide">
          <div className="th-task-brief-dialog">
            <h2 id="th-subagent-brief-title" className="th-modal-title">{t("subagent.viewBrief")}</h2>
            <div className="th-task-brief-content"><ReactMarkdown remarkPlugins={[remarkGfm]}>{brief}</ReactMarkdown></div>
            <CopyControl label={t("subagent.copyBrief")} text={brief} />
          </div>
        </ModalDialog>}
        {view.load === "loading" && <p className="th-subagent-state" role="status">{t("subagent.loading")}</p>}
        {view.load === "gone" && <p className="th-subagent-state" role="alert">{t("subagent.unavailable")}</p>}
        {view.load === "error" && (
          <p className="th-subagent-state" role="alert">
            {t("subagent.error")}
            {" "}
            <button type="button" className="th-btn th-btn--ghost" onClick={view.retry}>{t("common.retry")}</button>
          </p>
        )}
        {view.load === "ready" && (
          <ChatTranscript
            items={transcriptItems}
            historyLoaded
            streaming=""
            thinking=""
            toolCalls={NO_TOOL_CALLS}
            doneReason={null}
            error={task?.errorMessage ?? ""}
            restoreVersion={view.restoreVersion}
            turnDisplay={turnDisplay}
            focused={focused}
            olderHistory={view.older}
          />
        )}
        {view.load === "ready" && items.length === 0 && (
          <p className="th-subagent-state" role="status">{t("subagent.empty")}</p>
        )}
        {view.load === "ready" && task !== null && !finished && (
          <p className="th-subagent-live" role="status">
            <span className="th-chat-status-spinner" aria-hidden="true" />
            {t("subagent.working", { name: taskTitle(task) })}
          </p>
        )}
      </div>
    </div>
  );
}

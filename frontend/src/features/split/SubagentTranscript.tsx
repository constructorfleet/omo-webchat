import { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ModalDialog } from "../../components/ModalDialog";
import { LoadingStatus } from "../../components/LoadingStatus";
import { IconFile, IconX } from "../../components/icons";
import { useT } from "../../i18n";
import { MarkdownLink } from "../../lib/externalLink";
import { TERMINAL_TASK_STATUSES } from "./activityShelfModel";
import { parseEntries } from "./chatEntries";
import { ChatTranscript } from "./ChatTranscript";
import { mergeTranscriptItems } from "./useChatFrameState";
import { useSubagentTranscript } from "./useSubagentTranscript";
import { CopyControl } from "./CopyControl";
import { TranscriptThreadContext, type TranscriptThread } from "./transcriptLink";
import type { ResolvedTurnDisplay, TurnBlockType } from "../../lib/turnDisplaySettings";

export interface SubagentTranscriptProps {
  readonly wsId: string;
  readonly chatId: string;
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

export function SubagentTranscript({ wsId, chatId, taskId, focused, turnDisplay, onNavigate }: SubagentTranscriptProps) {
  const { t } = useT();
  const view = useSubagentTranscript(wsId, chatId, taskId);
  const task = view.task;
  const finished = task !== null && TERMINAL_TASK_STATUSES.has(task.status);
  const [briefOpen, setBriefOpen] = useState(false);

  const items = useMemo(() => mergeTranscriptItems(parseEntries(view.entries), []), [view.entries]);
  const first = items[0];
  const hasBrief = first?.kind === "message" && first.message.role === "user";
  const brief = hasBrief ? (first.message.blocks ?? []).map((block) => block.text ?? "").join("\n") : "";
  const transcriptItems = hasBrief ? items.slice(1) : items;
  const title = task !== null ? taskTitle(task) : taskId;
  const thread = useMemo<TranscriptThread>(() => ({ wsId, chatId, taskId }), [wsId, chatId, taskId]);

  return (
    <div className="th-chat-main th-subagent" data-subagent-task={taskId}>
      <div className="th-chat-main-content">
        <div className="th-subagent-head">
          <h2 className="th-subagent-task" title={title} data-subagent-title>{title}</h2>
          {task?.model !== undefined && <span className="th-subagent-model" title={task.model} data-subagent-model>{task.model}</span>}
          {brief.length > 0 && <button type="button" className="th-btn th-btn--ghost th-btn-icon th-subagent-brief"
            aria-haspopup="dialog" aria-label={t("subagent.viewBrief")} title={t("subagent.viewBrief")}
            onClick={() => setBriefOpen(true)}>
            <IconFile size={16} />
          </button>}
          <button type="button" className="th-btn th-btn--ghost th-btn-icon th-subagent-close"
            aria-label={t("subagent.close")} title={t("subagent.close")} data-subagent-close
            onClick={() => onNavigate(null)}>
            <IconX size={16} />
          </button>
        </div>
        {brief.length > 0 && <ModalDialog open={briefOpen} onClose={() => setBriefOpen(false)}
          labelledBy="th-subagent-brief-title" closeLabel={t("common.close")} variant="wide">
          <div className="th-task-brief-dialog">
            <h2 id="th-subagent-brief-title" className="th-dialog-title th-dialog-header">{t("subagent.viewBrief")}</h2>
            <div className="th-task-brief-content th-dialog-scroll"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: MarkdownLink }}>{brief}</ReactMarkdown></div>
            <footer className="th-dialog-footer th-dialog-actions">
              <CopyControl label={t("subagent.copyBrief")} text={brief} />
            </footer>
          </div>
        </ModalDialog>}
        {view.load === "loading" && <LoadingStatus className="th-subagent-state">{t("subagent.loading")}</LoadingStatus>}
        {view.load === "gone" && <p className="th-subagent-state" role="alert">{t("subagent.unavailable")}</p>}
        {view.load === "error" && (
          <p className="th-subagent-state" role="alert">
            {t("subagent.error")}
            {" "}
            <button type="button" className="th-btn th-btn--ghost" onClick={view.retry}>{t("common.retry")}</button>
          </p>
        )}
        {view.load === "ready" && (
          <TranscriptThreadContext.Provider value={thread}>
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
          </TranscriptThreadContext.Provider>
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

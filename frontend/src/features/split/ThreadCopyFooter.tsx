import type { RefObject } from "react";
import { useT } from "../../i18n";
import { parseAskUserAnswerFrame } from "./askUserAnswer";
import type { UiMessage } from "./chatEntries";
import { threadSegments, type ThreadCopyMessage } from "./transcriptCopy";
import { TranscriptCopyMenu, useCopyLabels } from "./TranscriptCopyMenu";
import type { TranscriptItem } from "./useChatFrameState";

export interface ThreadCopyFooterProps {
  readonly items: readonly TranscriptItem[];
  readonly scope: RefObject<HTMLElement | null>;
  readonly link?: string | undefined;
  /** Earlier history exists that is not loaded, so the copy cannot carry it. */
  readonly partial: boolean;
}

function firstText(message: UiMessage): string {
  return (message.blocks ?? []).find((block) => block.kind === "text")?.text ?? "";
}

export function threadCopyMessages(items: readonly TranscriptItem[]): readonly ThreadCopyMessage[] {
  const messages: ThreadCopyMessage[] = [];
  for (const item of items) {
    if (item.kind !== "message") continue;
    const { message } = item;
    if (message.summaryKind !== undefined || message.role === "custom") continue;
    if (message.customType === "steer" || message.role === "user") {
      if (message.role === "user" && parseAskUserAnswerFrame(firstText(message)) !== undefined) continue;
      messages.push({ role: "user", message });
      continue;
    }
    if (message.role === "assistant") messages.push({ role: "assistant", message });
  }
  return messages;
}

export function ThreadCopyFooter({ items, scope, link, partial }: ThreadCopyFooterProps) {
  const { t } = useT();
  const labels = useCopyLabels();
  return (
    <div className="th-thread-copy">
      <TranscriptCopyMenu
        kind="thread"
        copyLabel={t("chat.copyThread")}
        segments={(include) => threadSegments(threadCopyMessages(items), include, labels)}
        scope={scope}
        link={link}
        linkLabel={t("chat.copyThreadLink")}
      />
      {partial && <span className="th-thread-copy-note">{t("chat.copyThreadPartial")}</span>}
    </div>
  );
}

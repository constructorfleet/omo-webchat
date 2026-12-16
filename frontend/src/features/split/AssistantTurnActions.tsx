import { useT } from "../../i18n";
import type { UiMessage } from "./chatEntries";
import { messageSegments } from "./transcriptCopy";
import { TranscriptCopyMenu } from "./TranscriptCopyMenu";

export interface AssistantTurnActionsProps {
  readonly message: UiMessage;
  readonly at?: number;
  readonly model?: string;
  readonly usage?: number;
  readonly link?: string;
}

export function AssistantTurnActions({ message, at, model, usage, link }: AssistantTurnActionsProps) {
  const { t } = useT();
  return (
    <div className="th-turn-copy-controls">
      <TranscriptCopyMenu
        kind="turn"
        className=" th-turn-hover-actions"
        copyLabel={t("chat.copyAsMarkdown")}
        segments={(include) => messageSegments(message, include)}
        scope=".th-chat-msg"
        link={link}
        linkLabel={t("chat.copyLink")}
      />
      <div className="th-turn-metadata">
        {at !== undefined && <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleTimeString()}</time>}
        {model !== undefined && <span data-turn-model>{model}</span>}
        {usage !== undefined && <span data-turn-usage>{t("chat.turnTokens", { count: usage })}</span>}
      </div>
    </div>
  );
}

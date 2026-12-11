import { useRef, useState } from "react";
import { useT } from "../../i18n";
import { copyToClipboard } from "../../lib/clipboard";
import { renderedTurnCopyContent } from "./turnCopy";

export interface AssistantTurnActionsProps {
  readonly markdown: string;
  readonly at?: number;
  readonly model?: string;
  readonly usage?: number;
  readonly link?: string;
}

type CopyFormat = "text" | "markdown" | "html" | "link";

export function AssistantTurnActions({ markdown, at, model, usage, link }: AssistantTurnActionsProps) {
  const { t } = useT();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  const copy = async (format: CopyFormat): Promise<void> => {
    setStatus("idle");
    const message = menuRef.current?.closest<HTMLElement>(".th-chat-msg");
    if (message === null || message === undefined) {
      setStatus("failed");
      return;
    }
    const rendered = renderedTurnCopyContent(message);
    try {
      switch (format) {
        case "link":
          if (link !== undefined) await copyToClipboard(new URL(link, window.location.href).href);
          break;
        case "text":
          await copyToClipboard(rendered.plainText);
          break;
        case "markdown":
          await copyToClipboard(markdown);
          break;
        case "html":
          await copyToClipboard(rendered.plainText, rendered.html);
          break;
        default: {
          const unhandled: never = format;
          throw new TypeError(`Unsupported copy format: ${unhandled}`);
        }
      }
      setStatus("copied");
    } catch (error: unknown) {
      if (!(error instanceof Error)) throw error;
      setStatus("failed");
    }
  };

  return (
    <div className="th-turn-copy-controls" ref={menuRef}>
      <div className="th-turn-hover-actions" role="toolbar" aria-label={t("chat.copyTurn")}>
        <button type="button" className="th-btn th-btn--ghost" onClick={() => void copy("text")}>{t("chat.copyAsText")}</button>
        <button type="button" className="th-btn th-btn--ghost" onClick={() => void copy("markdown")}>{t("chat.copyAsMarkdown")}</button>
        {link !== undefined && <button type="button" className="th-btn th-btn--ghost" onClick={() => void copy("link")}>{t("chat.copyLink")}</button>}
      </div>
      <div className="th-turn-copy-menu" role="group" aria-label={t("chat.copyTurn")}>
        <button type="button" className="th-btn th-btn--ghost" onClick={() => void copy("text")}>
          {t("chat.copyAsText")}
        </button>
        <button type="button" className="th-btn th-btn--ghost" onClick={() => void copy("markdown")}>
          {t("chat.copyAsMarkdown")}
        </button>
        <button type="button" className="th-btn th-btn--ghost" onClick={() => void copy("html")}>
          {t("chat.copyAsHtml")}
        </button>
        <span className="th-copy-control-status" role="status" aria-live="polite">
          {status === "copied" ? t("chat.copySuccess") : status === "failed" ? t("chat.copyFailed") : ""}
        </span>
        {at !== undefined && <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleTimeString()}</time>}
        {model !== undefined && <span data-turn-model>{model}</span>}
        {usage !== undefined && <span data-turn-usage>{t("chat.turnTokens", { count: usage })}</span>}
        {link !== undefined && <button type="button" className="th-btn th-btn--ghost" onClick={() => void copy("link")}>{t("chat.copyLink")}</button>}
      </div>
    </div>
  );
}

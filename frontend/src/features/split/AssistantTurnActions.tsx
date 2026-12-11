import { useRef, useState } from "react";
import { useT } from "../../i18n";
import { copyToClipboard } from "../../lib/clipboard";
import { renderedTurnCopyContent } from "./turnCopy";

export interface AssistantTurnActionsProps {
  readonly markdown: string;
}

type CopyFormat = "text" | "markdown" | "html";

export function AssistantTurnActions({ markdown }: AssistantTurnActionsProps) {
  const { t } = useT();
  const menuRef = useRef<HTMLDetailsElement | null>(null);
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
    } catch {
      setStatus("failed");
    }
  };

  return (
    <details className="th-turn-copy-controls" ref={menuRef}>
      <summary className="th-turn-copy-trigger">{t("chat.copyTurn")}</summary>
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
      </div>
    </details>
  );
}

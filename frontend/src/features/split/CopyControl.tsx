import { useState } from "react";
import { useT } from "../../i18n";
import { copyToClipboard } from "../../lib/clipboard";
import { IconCheck, IconCopy } from "../../components/icons";

export interface CopyControlProps {
  readonly label: string;
  readonly text: string;
  readonly html?: string;
  readonly iconOnly?: boolean;
}

export function CopyControl({ label, text, html, iconOnly = false }: CopyControlProps) {
  const { t } = useT();
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  const copy = async (): Promise<void> => {
    setStatus("idle");
    try {
      await copyToClipboard(text, html);
      setStatus("copied");
    } catch (error: unknown) {
      if (!(error instanceof Error)) throw error;
      setStatus("failed");
    }
  };

  return (
    <span className="th-copy-control">
      <button
        type="button"
        className="th-btn th-btn--ghost th-copy-control-button"
        aria-label={label}
        title={label}
        onClick={() => void copy()}
      >
        {iconOnly ? <span aria-hidden="true">{status === "copied" ? <IconCheck size={14} /> : <IconCopy size={14} />}</span> : label}
      </button>
      {status !== "idle" && <span className="th-copy-control-status" role="status" aria-live="polite">
        {status === "copied" ? t("chat.copySuccess") : status === "failed" ? t("chat.copyFailed") : ""}
      </span>}
    </span>
  );
}

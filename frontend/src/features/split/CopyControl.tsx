import { useState } from "react";
import { useT } from "../../i18n";
import { copyToClipboard } from "../../lib/clipboard";

export interface CopyControlProps {
  readonly label: string;
  readonly text: string;
  readonly html?: string;
}

export function CopyControl({ label, text, html }: CopyControlProps) {
  const { t } = useT();
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  const copy = async (): Promise<void> => {
    setStatus("idle");
    try {
      await copyToClipboard(text, html);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  };

  return (
    <span className="th-copy-control">
      <button
        type="button"
        className="th-btn th-btn--ghost th-copy-control-button"
        onClick={() => void copy()}
      >
        {label}
      </button>
      <span className="th-copy-control-status" role="status" aria-live="polite">
        {status === "copied" ? t("chat.copySuccess") : status === "failed" ? t("chat.copyFailed") : ""}
      </span>
    </span>
  );
}

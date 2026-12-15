import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { ModalDialog } from "../../components/ModalDialog";
import { CopyControl } from "./CopyControl";

export function elapsedText(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export type RunDetailTone = "running" | "ok" | "error" | "stopped";

export interface RunDetailDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  /** Localized kind: the tool name, or the process kind (shell, terminal, monitor). */
  readonly kind: string;
  readonly tone: RunDetailTone;
  readonly statusLabel: string;
  /** The complete command, code or tool call with its arguments. */
  readonly invocation: string;
  readonly output: string;
  /** Replaces the output body while it is loading or could not be read. */
  readonly outputNote?: string | undefined;
  readonly error?: string | undefined;
  readonly startedAtMs?: number | undefined;
  readonly endedAtMs?: number | undefined;
}

/**
 * The call-out view of one tool call or background process: what ran, its
 * kind, status and run time, any failure in an error banner, and the whole
 * output. Callers pass their current live values on every render, so the
 * output and the run time stay current while the dialog is open.
 */
export function RunDetailDialog(props: RunDetailDialogProps) {
  const { open, onClose, title, kind, tone, statusLabel, invocation, output, outputNote, error, startedAtMs, endedAtMs } = props;
  const { t } = useT();
  const titleId = useId();
  const ticking = open && tone === "running" && startedAtMs !== undefined && endedAtMs === undefined;
  const [nowMs, setNowMs] = useState(Date.now);
  useEffect(() => {
    if (!ticking) return undefined;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  // Follow the output tail while the reader is at the bottom; a reader who
  // scrolled up keeps their place as new output arrives.
  const outputRef = useRef<HTMLPreElement | null>(null);
  const followRef = useRef(true);
  useLayoutEffect(() => {
    const element = outputRef.current;
    if (element !== null && followRef.current) element.scrollTop = element.scrollHeight;
  }, [output, open]);

  const duration = startedAtMs === undefined
    ? t("runDetail.durationUnknown")
    : elapsedText((endedAtMs ?? nowMs) - startedAtMs);

  return (
    <ModalDialog open={open} onClose={onClose} labelledBy={titleId} closeLabel={t("common.close")} variant="wide">
      <div className="th-run-detail" data-run-detail>
        <h2 id={titleId} className="th-run-detail-title">{title}</h2>
        <dl className="th-run-detail-facts">
          <div><dt>{t("runDetail.kind")}</dt><dd data-run-detail-kind>{kind}</dd></div>
          <div>
            <dt>{t("runDetail.status")}</dt>
            <dd><span className={`th-tool-status th-tool-status--${tone}`} data-run-detail-status={tone}>{statusLabel}</span></dd>
          </div>
          <div><dt>{t("runDetail.duration")}</dt><dd data-run-detail-duration>{duration}</dd></div>
        </dl>
        {error !== undefined && (
          <div className="th-alert th-alert--error th-run-detail-error" role="alert" data-run-detail-error>
            <span className="th-run-detail-error-body">
              <strong>{t("runDetail.errorTitle")}</strong>
              <span className="th-run-detail-error-detail">{error}</span>
            </span>
          </div>
        )}
        <section className="th-run-detail-section">
          <div className="th-tool-caption-row">
            <span className="th-tool-caption">{t("runDetail.invocation")}</span>
            <CopyControl label={t("tool.copyCommand")} text={invocation} iconOnly />
          </div>
          <pre className="th-tool-io th-run-detail-invocation" data-run-detail-invocation>{invocation}</pre>
        </section>
        <section className="th-run-detail-section th-run-detail-section--output">
          <div className="th-tool-caption-row">
            <span className="th-tool-caption">{t("tool.output")}</span>
            {outputNote === undefined && output.length > 0 && <CopyControl label={t("tool.copyOutput")} text={output} iconOnly />}
          </div>
          {outputNote !== undefined ? (
            <p className="th-activity-empty" role="status">{outputNote}</p>
          ) : (
            <pre
              ref={outputRef}
              className="th-tool-io th-run-detail-output"
              data-run-detail-output
              onScroll={(event) => {
                const element = event.currentTarget;
                followRef.current = element.scrollTop + element.clientHeight >= element.scrollHeight - 2;
              }}
            >{output.length > 0 ? output : t("runDetail.noOutput")}</pre>
          )}
        </section>
      </div>
    </ModalDialog>
  );
}

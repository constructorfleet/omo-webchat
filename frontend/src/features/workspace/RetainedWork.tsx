import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ApiError } from "../../lib/api";
import { useConfirm } from "../../components/ConfirmDialog";
import { ModalDialog } from "../../components/ModalDialog";
import { useT } from "../../i18n";
import type { Translate } from "../../i18n";
import { cleanupRetainedWork, getRetainedWork } from "./retainedWorkApi";
import type { RetainedWorkItem, RetainedWorkReason } from "./retainedWorkApi";
import "../../styles/retained-work.css";

type InventoryState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "loaded"; readonly items: readonly RetainedWorkItem[] };

export interface RetainedWorkModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

function bytesLabel(bytes: number | null, unknown: string): string {
  if (bytes === null) return unknown;
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;
  let scaled = bytes;
  let unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? String(scaled) : scaled.toFixed(1)} ${units[unit]}`;
}

function ageLabel(item: RetainedWorkItem, lang: string, unknown: string): string {
  const timestamp = item.updatedAt ?? item.createdAt;
  if (timestamp === null) return unknown;
  const ageMs = Date.now() - new Date(timestamp).getTime();
  const relative = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  if (Math.abs(ageMs) < 24 * 60 * 60 * 1000) {
    return relative.format(Math.round(-ageMs / (60 * 60 * 1000)), "hour");
  }
  return relative.format(Math.round(-ageMs / (24 * 60 * 60 * 1000)), "day");
}

function statusLabel(status: string, retired: boolean, t: Translate): string {
  if (retired) return t("workspace.retained.status.retired");
  switch (status) {
    case "preparing":
      return t("workspace.retained.status.preparing");
    case "ready":
      return t("workspace.retained.status.ready");
    case "failed":
      return t("workspace.retained.status.failed");
    default:
      return t("workspace.retained.status.unknown");
  }
}

function reasonLabel(reason: RetainedWorkReason, t: Translate): string {
  switch (reason) {
    case "childWork":
      return t("workspace.retained.reason.childWork");
    case "uncommitted":
      return t("workspace.retained.reason.uncommitted");
    case "unmerged":
      return t("workspace.retained.reason.unmerged");
    case "clean":
      return t("workspace.retained.reason.clean");
    case "manifest":
      return t("workspace.retained.reason.manifest");
    case "reconcile":
      return t("workspace.retained.reason.reconcile");
    case "notReady":
      return t("workspace.retained.reason.notReady");
    case "shared":
      return t("workspace.retained.reason.shared");
    case "identity":
      return t("workspace.retained.reason.identity");
    case "livenessUnknown":
      return t("workspace.retained.reason.livenessUnknown");
    case "activeNeedsDiscard":
      return t("workspace.retained.reason.active");
    case "expiryVerification":
      return t("workspace.retained.reason.expiryVerification");
    case "artifactsChanged":
      return t("workspace.retained.reason.artifactsChanged");
    case "retainedUntilExpiry":
      return t("workspace.retained.reason.retainedUntilExpiry");
    case "awaitingExpiry":
      return t("workspace.retained.reason.awaitingExpiry");
    case "retirementReconcile":
      return t("workspace.retained.reason.retirementReconcile");
    case "expiryReconcile":
      return t("workspace.retained.reason.expiryReconcile");
    case "unknownLifecycle":
      return t("workspace.retained.reason.unknownLifecycle");
    case "unknown":
      return t("workspace.retained.reason.unknown");
    default: {
      const neverReason: never = reason;
      throw new Error(`Unhandled retained-work reason: ${JSON.stringify(neverReason)}`);
    }
  }
}

function retentionLabel(item: RetainedWorkItem, t: Translate, lang: string): string {
  if (item.reviewEligible) return t("workspace.retained.reviewEligible");
  if (item.reviewAfter !== null) {
    const date = new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(new Date(item.reviewAfter));
    return t("workspace.retained.reviewAfter", { date });
  }
  if (item.retired && item.retainUntil !== null) {
    const until = new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(new Date(item.retainUntil));
    return t("workspace.retained.retainedUntil", { date: until });
  }
  if (item.retired) return t("workspace.retained.retained");
  if (item.active && !item.livenessKnown) return t("workspace.retained.livenessUnknown");
  if (item.eligible) return t("workspace.retained.eligible");
  if (item.active) return t("workspace.retained.active");
  return t("workspace.retained.protected");
}

function RetainedWorkRow({
  item,
  busy,
  actionBlocked,
  onCleanup,
}: {
  readonly item: RetainedWorkItem;
  readonly busy: boolean;
  readonly actionBlocked: boolean;
  readonly onCleanup: (item: RetainedWorkItem) => void;
}) {
  const { t, lang } = useT();
  const canCleanup = !item.retired && item.cleanupSafe
    && item.livenessKnown
    && ((!item.active && item.eligible) || (item.active && item.reason === "activeNeedsDiscard"));
  const actionLabel = item.active
    ? t("workspace.retained.stopAndDiscard")
    : t("workspace.retained.cleanUp");
  return (
    <article className="th-retained-work-item" role="listitem">
      <header className="th-retained-work-heading">
        <h3 className="th-retained-work-title">
          <span>{t("workspace.retained.chat")}</span>{" "}
          <code>{item.chatId}</code>
        </h3>
        <span className="th-retained-work-status" aria-label={t("workspace.retained.status")}>
          {statusLabel(item.status, item.retired, t)}
        </span>
      </header>
      <p className="th-retained-work-generation">
        {t("workspace.retained.generation")}: <code>{item.generation}</code>
      </p>
      <dl className="th-stats-grid">
        <div className="th-stats-row">
          <dt className="th-stats-label">{t("workspace.retained.reason")}</dt>
          <dd className="th-stats-value">{reasonLabel(item.reason, t)}</dd>
        </div>
        <div className="th-stats-row">
          <dt className="th-stats-label">{t("workspace.retained.age")}</dt>
          <dd className="th-stats-value">{ageLabel(item, lang, t("workspace.retained.unknown"))}</dd>
        </div>
        <div className="th-stats-row">
          <dt className="th-stats-label">{t("workspace.retained.size")}</dt>
          <dd className="th-stats-value">{bytesLabel(item.bytes, t("workspace.retained.unknown"))}</dd>
        </div>
        <div className="th-stats-row th-stats-row--responsive">
          <dt className="th-stats-label">{t("workspace.retained.retention")}</dt>
          <dd className="th-stats-value">{retentionLabel(item, t, lang)}</dd>
        </div>
      </dl>
      {canCleanup ? (
        <div className="th-retained-work-actions">
          <button
            type="button"
            className={`th-btn ${item.active ? "th-btn--danger" : "th-btn--ghost"}`}
            disabled={busy || actionBlocked}
            onClick={() => onCleanup(item)}
          >
            {busy ? t("workspace.retained.working") : actionLabel}
          </button>
        </div>
      ) : null}
    </article>
  );
}

export function RetainedWorkModal({ open, onClose }: RetainedWorkModalProps) {
  const { t, lang } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const [state, setState] = useState<InventoryState>({ kind: "loading" });
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [actionError, setActionError] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let cancelled = false;
    setState({ kind: "loading" });
    void getRetainedWork(controller.signal)
      .then((items) => {
        if (!cancelled) setState({ kind: "loaded", items });
      })
      .catch((error: unknown) => {
        if (cancelled || (error instanceof DOMException && error.name === "AbortError")) return;
        if (error instanceof Error) {
          setState({ kind: "error" });
          return;
        }
        throw error;
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, refreshVersion]);

  const refresh = (): void => {
    setConflict(false);
    setActionError(false);
    setRefreshVersion((version) => version + 1);
  };

  const requestCleanup = async (item: RetainedWorkItem): Promise<void> => {
    if (busy || conflict) return;
    const active = item.active;
    const accepted = await confirm({
      title: t("workspace.retained.confirmTitle"),
      message: t(
        active ? "workspace.retained.confirmActive" : "workspace.retained.confirmClean",
        {
          chatId: item.chatId,
          generation: item.generation,
          bytes: bytesLabel(item.bytes, t("workspace.retained.unknown")),
        },
      ),
      confirmLabel: t(active ? "workspace.retained.confirmStop" : "workspace.retained.confirmRemove"),
      cancelLabel: t("common.cancel"),
      danger: true,
    });
    if (!accepted) return;
    setBusy(true);
    setConflict(false);
    setActionError(false);
    try {
      await cleanupRetainedWork(item.chatId, item.revision, active);
      setRefreshVersion((version) => version + 1);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true);
        return;
      }
      if (error instanceof Error) {
        setActionError(true);
        return;
      }
      throw error;
    } finally {
      setBusy(false);
    }
  };

  let content: ReactNode;
  switch (state.kind) {
    case "loading":
      content = <div className="th-stats-loading" role="status">{t("workspace.retained.loading")}</div>;
      break;
    case "error":
      content = (
        <div className="th-retained-work-notice">
          <p className="th-alert th-alert--error" role="alert">{t("workspace.retained.error")}</p>
          <button type="button" className="th-btn th-btn--ghost" onClick={refresh}>
            {t("workspace.retained.retry")}
          </button>
        </div>
      );
      break;
    case "loaded":
      content = state.items.length === 0
        ? <p className="th-storage-empty th-retained-work-empty" id="th-retained-work-list">{t("workspace.retained.empty")}</p>
        : (
          <div className="th-retained-work-list" id="th-retained-work-list" role="list">
            {state.items.map((item) => (
              <RetainedWorkRow
                key={`${item.chatId}:${item.generation}`}
                item={item}
                busy={busy}
                actionBlocked={conflict}
                onCleanup={(selected) => { void requestCleanup(selected); }}
              />
            ))}
          </div>
        );
      break;
    default: {
      const neverState: never = state;
      throw new Error(`Unhandled retained work state: ${JSON.stringify(neverState)}`);
    }
  }

  return (
    <>
      <ModalDialog
        open={open}
        id="th-retained-work-dialog"
        onClose={onClose}
        labelledBy="th-retained-work-title"
        closeLabel={t("common.close")}
      >
        <div className="th-stats th-retained-work">
          <header className="th-retained-work-header th-dialog-header">
            <div>
              <h2 className="th-dialog-title" id="th-retained-work-title">
                {t("workspace.retained.title")}
              </h2>
              <p className="th-retained-work-description">{t("workspace.retained.description")}</p>
            </div>
            {state.kind === "loaded" ? (
              <button type="button" className="th-btn th-btn--ghost" disabled={busy} onClick={refresh}>
                {t("workspace.retained.refresh")}
              </button>
            ) : null}
          </header>
          {conflict ? (
            <div className="th-retained-work-notice" role="alert">
              <p>{t("workspace.retained.conflict")}</p>
              <button type="button" className="th-btn th-btn--ghost" disabled={busy} onClick={refresh}>
                {t("workspace.retained.refresh")}
              </button>
            </div>
          ) : null}
          {actionError ? (
            <p className="th-alert th-alert--error" role="alert">{t("workspace.retained.actionError")}</p>
          ) : null}
          {content}
        </div>
      </ModalDialog>
      {confirmDialog}
    </>
  );
}

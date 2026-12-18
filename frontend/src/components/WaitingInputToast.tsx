import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import {
  browserNotificationPermission,
  requestBrowserNotificationPermission,
  showBrowserNotification,
  usePageHidden,
} from "../lib/browserNotifications";
import type { BrowserNotificationPermission } from "../lib/browserNotifications";
import type { LiveSessionSummary } from "../features/workspace/useLiveSessionSummaries";

export interface WaitingInputToastProps {
  readonly waiting: readonly LiveSessionSummary[];
  readonly viewing: ReadonlySet<string>;
  readonly onAnswer: (sessionId: string) => void;
}

/** Persistent warning over the page while a live session waits for the user
 * outside the currently viewed panes. Also raises a browser notification for
 * a background tab when the browser has granted permission. */
export function WaitingInputToast({ waiting, viewing, onAnswer }: WaitingInputToastProps) {
  const { t } = useT();
  const hidden = usePageHidden();
  const [permission, setPermission] = useState<BrowserNotificationPermission>(browserNotificationPermission);
  const notified = useRef(new Set<string>());
  const active = waiting.find((summary) => !viewing.has(summary.id)) ?? null;
  const activeId = active?.id ?? null;
  const title = active === null ? "" : active.title.length > 0 ? active.title : active.id;
  const message = active === null ? "" : t("toast.waitingForInput", { name: title });

  useEffect(() => {
    const current = new Set(activeId === null ? [] : [activeId]);
    for (const id of notified.current) {
      if (!current.has(id)) notified.current.delete(id);
    }
    if (activeId === null || notified.current.has(activeId) || !hidden || permission !== "granted") return;
    const shown = showBrowserNotification({
      title: t("toast.waitingForInputTitle"),
      body: message,
      tag: `th-waiting-${activeId}`,
      onClick: () => onAnswer(activeId),
    });
    if (shown) notified.current.add(activeId);
  }, [activeId, hidden, message, onAnswer, permission, t]);

  if (active === null) return null;

  const enableNotifications = (): void => {
    void requestBrowserNotificationPermission().then(setPermission);
  };

  return (
    <div className="th-toast th-toast--waiting" role="status">
      <span className="th-toast-message">{message}</span>
      <button
        type="button"
        className="th-btn th-btn--ghost th-toast-action"
        onClick={() => onAnswer(active.id)}
      >
        {t("toast.waitingForInputAction")}
      </button>
      {permission === "default" && (
        <button
          type="button"
          className="th-btn th-btn--ghost th-toast-notify-enable"
          onClick={enableNotifications}
        >
          {t("toast.enableNotifications")}
        </button>
      )}
    </div>
  );
}

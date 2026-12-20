import { useEffect, useState } from "react";
import type { AuthMode } from "../features/auth/auth";
import { useT } from "../i18n";
import type { ChatMode, ProviderDiscoveryState } from "../features/workspace/workspace";
import { LoadingStatus } from "./LoadingStatus";
import { ModalDialog } from "./ModalDialog";

export interface NewChatDialogProps {
  readonly open: boolean;
  readonly providerDiscovery: ProviderDiscoveryState;
  readonly authMode?: AuthMode;
  readonly creating?: boolean;
  readonly createErrorKey?: string | null;
  readonly onRetryProviders: () => void;
  readonly onClose: () => void;
  readonly onCreate: (mode: ChatMode) => void;
}

export function NewChatDialog({
  open,
  providerDiscovery,
  authMode = "password",
  creating = false,
  createErrorKey,
  onRetryProviders,
  onClose,
  onCreate,
}: NewChatDialogProps) {
  const { t } = useT();
  const unavailable = providerDiscovery.status === "loaded"
    && !providerDiscovery.providers.some((provider) => provider.id === "omo" && provider.available);
  const providerReady = providerDiscovery.status === "loaded" && !unavailable;
  const [mode, setMode] = useState<ChatMode>("isolated");
  const requiresMultiUser = authMode === "sso-dev";
  useEffect(() => {
    if (!open) setMode("isolated");
  }, [open]);
  let messageKey = "newChat.providersLoading";
  if (providerDiscovery.status === "error") {
    messageKey = "newChat.providersError";
  } else if (unavailable) {
    messageKey = "newChat.unavailable";
  }
  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      labelledBy="th-new-chat-title"
      closeLabel={t("common.close")}
      initialFocusSelector={providerReady ? "[data-new-chat-create]" : "[data-new-chat-retry]"}
    >
      <div className="th-confirm th-new-chat">
        <h2 id="th-new-chat-title" className="th-confirm-title th-new-chat-title">{t("newChat.title")}</h2>
        <p className="th-confirm-message th-new-chat-description">{t("newChat.description")}</p>
        {!providerReady ? (
          providerDiscovery.status === "loading" && !unavailable
            ? <LoadingStatus className="th-confirm-message">{t(messageKey)}</LoadingStatus>
            : <p className="th-alert th-alert--error th-new-chat-error" role="alert">{t(messageKey)}</p>
        ) : null}
        {providerReady ? (
          <fieldset className="th-new-chat-modes" disabled={creating}>
            <legend>{t("newChat.mode.title")}</legend>
            <label className="th-new-chat-mode">
              <input
                type="radio"
                name="chat-mode"
                value="isolated"
                checked={mode === "isolated"}
                onChange={() => setMode("isolated")}
              />
              <span>
                <span className="th-new-chat-mode-title">{t("newChat.mode.isolated")}</span>
                <span className="th-new-chat-mode-description">{t("newChat.mode.isolatedDescription")}</span>
              </span>
            </label>
            <label className="th-new-chat-mode">
              <input
                type="radio"
                name="chat-mode"
                value="shared"
                checked={mode === "shared"}
                onChange={() => setMode("shared")}
              />
              <span>
                <span className="th-new-chat-mode-title">{t("newChat.mode.shared")}</span>
                <span className="th-new-chat-mode-description">{t("newChat.mode.sharedDescription")}</span>
              </span>
            </label>
            {mode === "shared" ? (
              <p className="th-new-chat-mode-note">{t("newChat.mode.actorExecution")}</p>
            ) : null}
          </fieldset>
        ) : null}
        {(createErrorKey ?? (providerReady && requiresMultiUser ? "newChat.requiresMultiUser" : null)) !== null ? (
          <p className="th-alert th-alert--error th-new-chat-error" role="alert">
            {t(createErrorKey ?? "newChat.requiresMultiUser")}
          </p>
        ) : null}
        <div className="th-new-chat-actions th-confirm-actions">
          <button type="button" className="th-btn th-btn--ghost" disabled={creating} onClick={onClose}>
            {t("wizard.cancel")}
          </button>
          {providerReady ? (
            <button
              type="button"
              className="th-btn th-btn--primary"
              data-new-chat-create
              disabled={creating || requiresMultiUser}
              aria-busy={creating || undefined}
              onClick={() => onCreate(mode)}
            >
              {t(creating ? "newChat.creating" : "newChat.create")}
            </button>
          ) : (
            <button
              type="button"
              className="th-btn th-btn--primary"
              data-new-chat-retry
              onClick={onRetryProviders}
            >
              {t("common.retry")}
            </button>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}

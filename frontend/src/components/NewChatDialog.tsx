import { useT } from "../i18n";
import type { ProviderDiscoveryState } from "../features/workspace/workspace";
import { LoadingStatus } from "./LoadingStatus";
import { ModalDialog } from "./ModalDialog";

export interface NewChatDialogProps {
  readonly open: boolean;
  readonly providerDiscovery: ProviderDiscoveryState;
  readonly onRetryProviders: () => void;
  readonly onClose: () => void;
}

export function NewChatDialog({ open, providerDiscovery, onRetryProviders, onClose }: NewChatDialogProps) {
  const { t } = useT();
  const unavailable = providerDiscovery.status === "loaded"
    && !providerDiscovery.providers.some((provider) => provider.id === "omo" && provider.available);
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
      initialFocusSelector="[data-new-chat-retry]"
    >
      <div className="th-confirm th-new-chat">
        <h2 id="th-new-chat-title" className="th-confirm-title">{t("newChat.title")}</h2>
        <p className="th-confirm-message">{t("newChat.description")}</p>
        {providerDiscovery.status === "loading"
          ? <LoadingStatus className="th-confirm-message">{t(messageKey)}</LoadingStatus>
          : <p className="th-alert th-alert--error" role="alert">{t(messageKey)}</p>}
        <div className="th-new-chat-actions th-confirm-actions">
          <button type="button" className="th-btn th-btn--ghost" onClick={onClose}>
            {t("wizard.cancel")}
          </button>
          <button
            type="button"
            className="th-btn th-btn--primary"
            data-new-chat-retry
            onClick={onRetryProviders}
          >
            {t("common.retry")}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}

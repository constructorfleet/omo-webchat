import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { ModalDialog } from "../../components/ModalDialog";
import { useT } from "../../i18n";
import { LoadingStatus } from "../../components/LoadingStatus";
import { assertNever } from "../../lib/assertNever";
import { ProviderPrompt } from "./ProviderPrompt";
import { ProviderRow } from "./ProviderRow";
import type { UserProvider } from "./providers";
import { useProviderCatalog } from "./useProviderCatalog";
import { useProviderLogin } from "./useProviderLogin";
import "../../styles/providers.css";

export interface ProvidersDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly embedded?: boolean;
  readonly onDirtyChange?: (dirty: boolean) => void;
}

export function ProvidersDialog({ open, onClose, embedded = false, onDirtyChange }: ProvidersDialogProps) {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const catalog = useProviderCatalog(open);
  const login = useProviderLogin(open, catalog.reload);
  const [keyProvider, setKeyProvider] = useState<string | null>(null);
  // The last way the user acted on a card; a card shows only that flow's fields and messages.
  const [cardMode, setCardMode] = useState<{ readonly provider: string; readonly kind: "oauth" | "apiKey" | "disconnect" } | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [region, setRegion] = useState("");
  const titleId = "th-providers-title";
  const keyDraftDirty = apiKey.trim() !== "" || region.trim() !== "";

  useEffect(() => {
    onDirtyChange?.(keyDraftDirty);
  }, [keyDraftDirty, onDirtyChange]);

  const askDiscardKey = useCallback(async (): Promise<boolean> => {
    if (!keyDraftDirty) return true;
    return confirm({
      title: t("providers.discardTitle"),
      message: t("providers.discardMessage"),
      confirmLabel: t("providers.discardConfirm"),
      cancelLabel: t("common.cancel"),
    });
  }, [confirm, keyDraftDirty, t]);

  const clearKeyDraft = (): void => {
    setKeyProvider(null);
    setApiKey("");
    setRegion("");
  };

  const closeKeyForm = async (): Promise<void> => {
    if (await askDiscardKey()) clearKeyDraft();
  };

  const openKeyForm = async (provider: string): Promise<void> => {
    if (keyProvider === provider) {
      await closeKeyForm();
      return;
    }
    if (!(await askDiscardKey())) return;
    setKeyProvider(provider);
    setApiKey("");
    setRegion("");
    setCardMode({ provider, kind: "apiKey" });
  };

  const connect = async (provider: UserProvider): Promise<void> => {
    if (keyProvider !== null) {
      if (!(await askDiscardKey())) return;
      clearKeyDraft();
    }
    setCardMode({ provider: provider.id, kind: "oauth" });
    await login.start(provider);
  };

  const disconnect = async (provider: string): Promise<void> => {
    setCardMode({ provider, kind: "disconnect" });
    await catalog.disconnect(provider);
  };

  const requestClose = async (): Promise<void> => {
    if (catalog.busy || !(await askDiscardKey())) return;
    if (!(await login.close())) return;
    clearKeyDraft();
    onClose();
  };

  const saveKey = async (provider: string): Promise<void> => {
    if (await catalog.saveKey(provider, apiKey, region)) clearKeyDraft();
  };

  const providerName = (providerId: string): string => {
    const provider = catalog.providers.find((candidate) => candidate.id === providerId);
    return provider?.displayNameKey === undefined
      ? provider?.name ?? providerId
      : t(provider.displayNameKey);
  };

  const loginResultMessage = (() => {
    if (login.result === null) return null;
    const name = providerName(login.result.provider);
    switch (login.result.state) {
      case "success":
        return t("providers.loginSucceeded", { provider: name });
      case "failed":
        return t("providers.loginFailed", { provider: name });
      case "cancelled":
        return t("providers.loginCancelled", { provider: name });
      default:
        return assertNever(login.result.state);
    }
  })();

  // Everything about one provider's sign-in renders in its own card, where the user acted.
  const providerDetails = (providerId: string): ReactNode => {
    const active = login.activeProvider === providerId;
    const mode = cardMode?.provider === providerId ? cardMode.kind : null;
    const oauth = active || mode === "oauth";
    const loginError = oauth && login.error?.provider === providerId ? login.error.text : null;
    const actionError = !oauth && catalog.actionError?.provider === providerId ? catalog.actionError.text : null;
    const notice = !oauth && catalog.notice?.provider === providerId ? catalog.notice.text : null;
    const result = oauth && login.result?.provider === providerId ? login.result : null;
    const loginURL = active ? login.loginURL : null;
    const localCallback = active && login.localCallback;
    const prompt = login.prompt?.provider === providerId ? login.prompt : null;
    if (
      loginError === null && actionError === null && notice === null && result === null
      && loginURL === null && !localCallback && prompt === null
    ) {
      return null;
    }
    return (
      <>
        {loginError !== null ? <p className="th-alert th-alert--error" role="alert">{loginError}</p> : null}
        {actionError !== null ? <p className="th-alert th-alert--error" role="alert">{actionError}</p> : null}
        {notice !== null ? <p className="th-provider-notice" role="status">{notice}</p> : null}
        {result !== null ? (
          <p className={`th-provider-notice th-provider-notice--${result.state}`} role="status">
            {loginResultMessage}
          </p>
        ) : null}
        {loginURL !== null ? (
          <div className="th-provider-signin">
            <p className="th-provider-status-note" role="status">{t("providers.signInReady")}</p>
            <button className="th-btn th-btn--primary" type="button" onClick={login.openLogin}>
              {t("providers.openSignIn")}
            </button>
          </div>
        ) : null}
        {localCallback ? (
          <p className="th-provider-status-note" role="status">{t("providers.localCallbackHint")}</p>
        ) : null}
        {prompt !== null ? (
          <ProviderPrompt
            key={prompt.requestId}
            prompt={prompt}
            value={login.promptValue}
            busy={login.promptBusy || catalog.busy}
            socketReady={login.socketReady}
            onChange={login.setPromptValue}
            onSubmit={login.submitPrompt}
            onCancel={() => void login.cancel()}
          />
        ) : null}
      </>
    );
  };

  const content = (
    <div className="th-providers" aria-busy={catalog.loading || catalog.busy || login.startingProvider !== null}>
      {embedded ? null : (
        <header className="th-dialog-header">
          <h2 id={titleId} className="th-dialog-title">{t("providers.title")}</h2>
        </header>
      )}
      <div className="th-provider-body th-dialog-scroll">
            {!login.socketReady ? (
              <p className="th-provider-status-note" role="status">{t("providers.socketConnecting")}</p>
            ) : null}
            {catalog.loadError ? (
              <div className="th-alert th-alert--error" role="alert">
                <span>{t("providers.loadError")}</span>
                <button className="th-btn th-btn--ghost" type="button" onClick={() => void catalog.reload()}>
                  {t("providers.retry")}
                </button>
              </div>
            ) : null}
            {catalog.loading && catalog.providers.length === 0 ? (
              <LoadingStatus className="th-provider-status-note">{t("providers.loading")}</LoadingStatus>
            ) : null}
            {!catalog.loading && !catalog.loadError && catalog.providers.length === 0 ? (
              <p className="th-provider-empty">{t("providers.empty")}</p>
            ) : null}
            {catalog.providers.length > 0 ? (
              <ul className="th-provider-list">
                {catalog.providers.map((provider) => (
                  <ProviderRow
                    key={provider.id}
                    provider={provider}
                    busy={catalog.busy}
                    loginBusy={login.loginBusy}
                    socketReady={login.socketReady}
                    activeLogin={login.activeProvider === provider.id}
                    keyOpen={keyProvider === provider.id}
                    apiKey={apiKey}
                    region={region}
                    details={providerDetails(provider.id)}
                    onConnect={() => void connect(provider)}
                    onOpenKey={() => void openKeyForm(provider.id)}
                    onChangeKey={setApiKey}
                    onChangeRegion={setRegion}
                    onSaveKey={() => void saveKey(provider.id)}
                    onCancelKey={() => void closeKeyForm()}
                    onDisconnect={() => void disconnect(provider.id)}
                    onCancelLogin={() => void login.cancel()}
                  />
                ))}
              </ul>
            ) : null}
      </div>
    </div>
  );

  return (
    <>
      {embedded ? content : (
        <ModalDialog
          open={open}
          onClose={() => void requestClose()}
          labelledBy={titleId}
          id="th-providers-dialog"
          closeLabel={t("common.close")}
        >
          {content}
        </ModalDialog>
      )}
      {confirmDialog}
    </>
  );
}

import type { FormEvent, ReactNode } from "react";
import { IconKey, IconLink, IconPower, IconX } from "../../components/icons";
import { useT } from "../../i18n";
import type { UserProvider } from "./providers";

export interface ProviderRowProps {
  readonly provider: UserProvider;
  readonly busy: boolean;
  readonly loginBusy: boolean;
  readonly socketReady: boolean;
  readonly activeLogin: boolean;
  readonly keyOpen: boolean;
  readonly apiKey: string;
  readonly region: string;
  /** Fields and messages of this card's current flow (OAuth or API key), shown inside the card. */
  readonly details: ReactNode;
  readonly onConnect: () => void;
  readonly onOpenKey: () => void;
  readonly onChangeKey: (value: string) => void;
  readonly onChangeRegion: (value: string) => void;
  readonly onSaveKey: () => void;
  readonly onCancelKey: () => void;
  readonly onDisconnect: () => void;
  readonly onCancelLogin: () => void;
}

export function ProviderRow({
  provider,
  busy,
  loginBusy,
  socketReady,
  activeLogin,
  keyOpen,
  apiKey,
  region,
  details,
  onConnect,
  onOpenKey,
  onChangeKey,
  onChangeRegion,
  onSaveKey,
  onCancelKey,
  onDisconnect,
  onCancelLogin,
}: ProviderRowProps) {
  const { t } = useT();
  const connectionStateClass = provider.configured
    ? "th-provider-status--connected"
    : "th-provider-status--not-configured";
  const sharedStateClass = provider.usingSharedKey
    ? "th-provider-shared--using"
    : "th-provider-shared--available";
  const saveKey = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (apiKey.trim() !== "" && !busy) onSaveKey();
  };

  return (
    <li className="th-provider-row" aria-busy={busy || loginBusy}>
      <div className="th-provider-row-heading">
        <div className="th-provider-row-identity">
          <h3>{provider.displayNameKey === undefined ? provider.name : t(provider.displayNameKey)}</h3>
          <span className={`th-provider-status ${connectionStateClass}`}>
            {provider.configured ? t("providers.connected") : t("providers.notConfigured")}
          </span>
          {provider.usingSharedKey ? (
            <span className={`th-provider-shared ${sharedStateClass}`}>{t("providers.shared.using")}</span>
          ) : provider.sharedAvailable ? (
            <span className={`th-provider-shared ${sharedStateClass}`}>{t("providers.shared.available")}</span>
          ) : null}
        </div>
        <div className="th-provider-actions">
          {activeLogin ? (
            <button className="th-btn th-provider-action" type="button" disabled={busy} aria-label={t("providers.cancelLogin")} title={t("providers.cancelLogin")} onClick={onCancelLogin}>
              <IconX size={14} />
              <span className="th-provider-action-label">{t("providers.cancelLogin")}</span>
            </button>
          ) : null}
          {provider.supportsOAuth ? (
            <button
              className="th-btn th-provider-action th-provider-action--primary"
              type="button"
              disabled={busy || loginBusy || !socketReady}
              aria-label={t("providers.connect")}
              title={t("providers.connect")}
              onClick={onConnect}
            >
              <IconLink size={14} />
              <span className="th-provider-action-label">{t("providers.connect")}</span>
            </button>
          ) : null}
          {provider.supportsApiKey ? (
            <button
              className="th-btn th-provider-action"
              type="button"
              disabled={busy || loginBusy}
              aria-label={t("providers.addKey")}
              title={t("providers.addKey")}
              aria-expanded={keyOpen}
              onClick={onOpenKey}
            >
              <IconKey size={14} />
              <span className="th-provider-action-label">{t("providers.addKey")}</span>
            </button>
          ) : null}
          {provider.configured && !provider.usingSharedKey ? (
            <button
              className="th-btn th-provider-action th-provider-action--danger"
              type="button"
              disabled={busy || loginBusy}
              aria-label={t("providers.disconnect")}
              title={t("providers.disconnect")}
              onClick={onDisconnect}
            >
              <IconPower size={14} />
              <span className="th-provider-action-label">{t("providers.disconnect")}</span>
            </button>
          ) : null}
        </div>
      </div>
      {keyOpen && provider.supportsApiKey ? (
        <form className="th-provider-key-form" onSubmit={saveKey}>
          <label className="th-field">
            <span className="th-field-label">{t("providers.apiKey")}</span>
            <input
              className="th-input"
              type="password"
              autoComplete="new-password"
              autoFocus
              aria-label={t("providers.apiKey")}
              placeholder={t("providers.apiKeyPlaceholder")}
              required
              value={apiKey}
              disabled={busy}
              onChange={(event) => onChangeKey(event.currentTarget.value)}
            />
          </label>
          <label className="th-field">
            <span className="th-field-label">{t("providers.region")}</span>
            <input
              className="th-input"
              type="text"
              autoComplete="off"
              aria-label={t("providers.region")}
              placeholder={t("providers.regionPlaceholder")}
              value={region}
              disabled={busy}
              onChange={(event) => onChangeRegion(event.currentTarget.value)}
            />
          </label>
          <div className="th-provider-actions">
            <button className="th-btn th-btn--primary" type="submit" disabled={busy || apiKey.trim() === ""}>
              {busy ? t("providers.savingKey") : t("providers.saveKey")}
            </button>
            <button className="th-btn th-btn--ghost" type="button" disabled={busy} onClick={onCancelKey}>
              {t("common.cancel")}
            </button>
          </div>
        </form>
      ) : null}
      {details === null ? null : <div className="th-provider-details">{details}</div>}
    </li>
  );
}

import { useCallback, useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { useT } from "../../i18n";
import type { Translate } from "../../i18n";
import { apiErrorCode } from "../../lib/api";
import { listSshKeys } from "../sshKeys/sshKeys";
import type { SshKey } from "../sshKeys/sshKeys";
import { deleteGiteaAuth, listGiteaAuth, setGiteaSSHAuth } from "./toolAuth";
import type { GiteaAuthAccount } from "./toolAuth";

export interface GiteaSSHAuthFormProps {
  readonly active: boolean;
  readonly onDirtyChange: (dirty: boolean) => void;
}

function giteaAuthError(error: unknown, t: Translate): string {
  switch (apiErrorCode(error)) {
    case "invalid_credential":
      return t("toolAuth.gitea.error.invalid");
    case "key_not_found":
      return t("toolAuth.gitea.error.keyNotFound");
    case "account_not_ready":
      return t("toolAuth.error.accountNotReady");
    default:
      return t("toolAuth.gitea.error.generic");
  }
}

export function GiteaSSHAuthForm({ active, onDirtyChange }: GiteaSSHAuthFormProps) {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const hostHelpId = useId();
  const keyHelpId = useId();
  const [accounts, setAccounts] = useState<readonly GiteaAuthAccount[]>([]);
  const [keys, setKeys] = useState<readonly SshKey[]>([]);
  const [host, setHost] = useState("");
  const [keyName, setKeyName] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setLoadError(false);
    try {
      const [auth, sshKeys] = await Promise.all([listGiteaAuth(signal), listSshKeys(signal)]);
      if (signal?.aborted) return;
      setAccounts(auth.accounts);
      setKeys(sshKeys);
      setKeyName((current) => current !== "" ? current : sshKeys[0]?.name ?? "");
      setLoaded(true);
    } catch (failure) {
      if (signal?.aborted || !(failure instanceof Error)) return;
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [active, reload]);

  const reportDirty = (nextHost: string, nextKeyName: string): void => {
    onDirtyChange(nextHost.trim() !== "" || nextKeyName !== (keys[0]?.name ?? ""));
  };

  const connect = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const instance = host.trim();
    if (busy || instance === "" || keyName === "") return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await setGiteaSSHAuth(instance, keyName);
      setAccounts(result.accounts);
      setHost("");
      onDirtyChange(false);
      setNotice(t("toolAuth.gitea.saved"));
    } catch (failure) {
      if (!(failure instanceof Error)) throw failure;
      setError(giteaAuthError(failure, t));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async (account: GiteaAuthAccount): Promise<void> => {
    const accepted = await confirm({
      title: t("toolAuth.gitea.removeTitle"),
      message: t("toolAuth.gitea.removeMessage", { user: account.user, host: account.host }),
      confirmLabel: t("toolAuth.gitea.remove"),
      cancelLabel: t("common.cancel"),
      danger: true,
    });
    if (!accepted) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await deleteGiteaAuth(account.host, account.user);
      setAccounts(result.accounts);
      setNotice(t("toolAuth.gitea.removed"));
    } catch (failure) {
      if (!(failure instanceof Error)) throw failure;
      setError(giteaAuthError(failure, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="th-admin-resource-group th-admin-card" aria-busy={busy}>
      <strong>{t("toolAuth.gitea.title")}</strong>
      <p className="th-admin-help">{t("toolAuth.gitea.help")}</p>
      {loadError ? (
        <div className="th-alert th-alert--error" role="alert">
          <span>{t("toolAuth.gitea.error.load")}</span>
          <button className="th-btn th-btn--ghost" type="button" onClick={() => void reload()}>
            {t("resources.retry")}
          </button>
        </div>
      ) : null}
      {error !== null ? <p className="th-alert th-alert--error" role="alert">{error}</p> : null}
      {notice !== null ? <p className="th-admin-notice" role="status">{notice}</p> : null}
      {loaded && accounts.length > 0 ? (
        <ul className="th-admin-resource-list">
          {accounts.map((account) => (
            <li className="th-admin-resource th-resource-row" key={`${account.host}\u0000${account.user}`}>
              <strong>{account.user}</strong>
              <span className="th-admin-resource-status">{account.host} · SSH</span>
              <div className="th-admin-actions">
                <button className="th-btn th-btn--danger" type="button" disabled={busy}
                  aria-label={t("toolAuth.gitea.removeFor", { user: account.user, host: account.host })}
                  onClick={() => void disconnect(account)}>
                  {t("toolAuth.gitea.remove")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="th-admin-form" onSubmit={(event) => void connect(event)}>
        <label className="th-field">
          <span className="th-field-label">{t("toolAuth.gitea.host")}</span>
          <input className="th-input th-input--mono" type="url" required spellCheck={false}
            aria-describedby={hostHelpId} placeholder="https://gitea.example.com" value={host} disabled={busy}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setHost(next);
              reportDirty(next, keyName);
            }} />
          <span className="th-field-help" id={hostHelpId}>{t("toolAuth.gitea.hostHelp")}</span>
        </label>
        <label className="th-field">
          <span className="th-field-label">{t("toolAuth.gitea.sshKey")}</span>
          <select className="th-input" value={keyName} disabled={busy || keys.length === 0}
            aria-describedby={keys.length === 0 ? keyHelpId : undefined}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setKeyName(next);
              reportDirty(host, next);
            }}>
            {keys.map((key) => <option key={key.name} value={key.name}>{key.name} · {key.fingerprint}</option>)}
          </select>
          {keys.length === 0 ? (
            <span className="th-field-help" id={keyHelpId}>{t("toolAuth.gitea.noKeys")}</span>
          ) : null}
        </label>
        <div className="th-admin-form-footer">
          <button className="th-btn th-btn--primary" type="submit"
            disabled={busy || host.trim() === "" || keyName === ""}>
            {t("toolAuth.gitea.save")}
          </button>
        </div>
      </form>
      {confirmDialog}
    </div>
  );
}

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { useT } from "../../i18n";
import type { Translate } from "../../i18n";
import { apiErrorCode } from "../../lib/api";
import { deleteGitHubAuth, getGitHubAuth, setGitHubAuth } from "./toolAuth";
import { GiteaSSHAuthForm } from "./GiteaSSHAuthForm";

export interface ToolAuthSectionProps {
  readonly active: boolean;
  readonly onDirtyChange: (dirty: boolean) => void;
}

function toolAuthError(error: unknown, t: Translate): string {
  switch (apiErrorCode(error)) {
    case "invalid_credential":
      return t("toolAuth.error.invalid");
    case "account_not_ready":
      return t("toolAuth.error.accountNotReady");
    default:
      return t("toolAuth.error.generic");
  }
}

export function ToolAuthSection({ active, onDirtyChange }: ToolAuthSectionProps) {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const titleId = useId();
  const helpId = useId();
  const [configured, setConfigured] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [credential, setCredential] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const githubDirtyRef = useRef(false);
  const giteaDirtyRef = useRef(false);

  const reportDirty = (): void => {
    onDirtyChange(githubDirtyRef.current || giteaDirtyRef.current);
  };

  const reload = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setLoadError(false);
    try {
      const status = await getGitHubAuth(signal);
      if (signal?.aborted) return;
      setConfigured(status.configured);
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

  const save = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy || credential === "") return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const status = await setGitHubAuth(credential);
      setConfigured(status.configured);
      setCredential("");
      githubDirtyRef.current = false;
      reportDirty();
      setNotice(t("toolAuth.saved"));
    } catch (failure) {
      if (!(failure instanceof Error)) throw failure;
      setError(toolAuthError(failure, t));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (): Promise<void> => {
    const accepted = await confirm({
      title: t("toolAuth.removeTitle"),
      message: t("toolAuth.removeMessage"),
      confirmLabel: t("toolAuth.remove"),
      cancelLabel: t("common.cancel"),
      danger: true,
    });
    if (!accepted) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await deleteGitHubAuth();
      setConfigured(false);
      setCredential("");
      githubDirtyRef.current = false;
      reportDirty();
      setNotice(t("toolAuth.removed"));
    } catch (failure) {
      if (!(failure instanceof Error)) throw failure;
      setError(toolAuthError(failure, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="th-admin-resource-group th-tool-auth" aria-labelledby={titleId} aria-busy={busy}>
      <h4 id={titleId}>{t("toolAuth.title")}</h4>
      <p className="th-admin-help">{t("toolAuth.help")}</p>
      {loadError ? (
        <div className="th-alert th-alert--error" role="alert">
          <span>{t("toolAuth.error.load")}</span>
          <button className="th-btn th-btn--ghost" type="button" onClick={() => void reload()}>
            {t("resources.retry")}
          </button>
        </div>
      ) : null}
      {error !== null ? <p className="th-alert th-alert--error" role="alert">{error}</p> : null}
      {notice !== null ? <p className="th-admin-notice" role="status">{notice}</p> : null}
      {loaded ? (
        <div>
          <span className={`th-admin-badge${configured ? " th-admin-badge--on" : ""}`}>
            {configured ? t("admin.configured") : t("admin.notConfigured")}
          </span>
        </div>
      ) : null}
      <form className="th-admin-form" onSubmit={(event) => void save(event)}>
        <label className="th-field th-field--wide">
          <span className="th-field-label">{t("toolAuth.githubToken")}</span>
          <input
            className="th-input th-input--mono"
            type="password"
            autoComplete="new-password"
            aria-describedby={helpId}
            value={credential}
            disabled={busy}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setCredential(next);
              githubDirtyRef.current = next !== "";
              reportDirty();
            }}
          />
          <span className="th-field-help" id={helpId}>{t("toolAuth.tokenHelp")}</span>
        </label>
        <div className="th-admin-form-footer">
          {configured ? (
            <button
              className="th-btn th-btn--danger-outline th-admin-footer-start"
              type="button"
              disabled={busy}
              onClick={() => void remove()}
            >
              {t("toolAuth.remove")}
            </button>
          ) : null}
          <button className="th-btn th-btn--primary" type="submit" disabled={busy || credential === ""}>
            {configured ? t("toolAuth.replace") : t("toolAuth.save")}
          </button>
        </div>
      </form>
      <GiteaSSHAuthForm active={active} onDirtyChange={(dirty) => {
        giteaDirtyRef.current = dirty;
        reportDirty();
      }} />
      {confirmDialog}
    </section>
  );
}

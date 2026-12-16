import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { LoadingStatus } from "../../components/LoadingStatus";
import { ModalDialog } from "../../components/ModalDialog";
import { useT } from "../../i18n";
import type { Translate } from "../../i18n";
import { apiErrorCode } from "../../lib/api";
import type { OmoConfigDiagnostics } from "../omoConfig/OmoConfigEditor";
import { parseOmoConfig } from "../omoConfig/omoConfigFormat";
import { loadAgentSettings, saveAgentSettings } from "./agentSettings";
import type { AgentSettings } from "./agentSettings";
import "../../styles/providers.css";
import "../../styles/omo-config.css";

const OmoConfigEditor = lazy(async () => ({
  default: (await import("../omoConfig/OmoConfigEditor")).OmoConfigEditor,
}));

export interface AgentSettingsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const EMPTY_SETTINGS = "{\n  \"retry\": {\n    \"modelFallback\": true,\n    \"fallbackChains\": {}\n  }\n}\n";

function saveErrorMessage(error: unknown, t: Translate): string {
  switch (apiErrorCode(error)) {
    case "invalid_config":
      return t("agentSettings.error.invalid");
    case "config_too_large":
      return t("agentSettings.error.tooLarge");
    case "config_changed":
      return t("agentSettings.error.changed");
    case "config_not_a_file":
      return t("agentSettings.error.notAFile");
    case "no_account":
      return t("agentSettings.error.noAccount");
    case "account_not_ready":
      return t("agentSettings.error.accountNotReady");
    default:
      return t("agentSettings.error.generic");
  }
}

function baselineOf(settings: AgentSettings): string {
  return settings.exists ? settings.content : EMPTY_SETTINGS;
}

export function AgentSettingsDialog({ open, onClose }: AgentSettingsDialogProps) {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [value, setValue] = useState("");
  const [diagnostics, setDiagnostics] = useState<OmoConfigDiagnostics>({ errors: 0, warnings: 0 });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [conflict, setConflict] = useState(false);
  const dirty = settings !== null && value !== baselineOf(settings);
  const titleId = "th-agent-settings-title";

  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setLoadError(null);
    setError(null);
    setSaved(false);
    setConflict(false);
    try {
      const next = await loadAgentSettings(signal);
      if (signal?.aborted) return;
      setSettings(next);
      setValue(baselineOf(next));
      const parsed = parseOmoConfig(baselineOf(next), "json");
      setDiagnostics({ errors: parsed.errors.length, warnings: 0 });
    } catch (failure) {
      if (signal?.aborted || !(failure instanceof Error)) return;
      setSettings(null);
      setLoadError(saveErrorMessage(failure, t));
    }
  }, [t]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, open]);

  const discardOk = async (): Promise<boolean> => !dirty || confirm({
      title: t("agentSettings.discardTitle"),
      message: t("agentSettings.discardMessage"),
      confirmLabel: t("agentSettings.discardConfirm"),
      cancelLabel: t("common.cancel"),
      danger: true,
    });

  const close = async (): Promise<void> => {
    if (saving || !(await discardOk())) return;
    setSettings(null);
    setValue("");
    onClose();
  };

  const reload = async (): Promise<void> => {
    if (saving || !(await discardOk())) return;
    await load();
  };

  const save = async (): Promise<void> => {
    if (settings === null || saving || !dirty || diagnostics.errors > 0) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    setConflict(false);
    try {
      const next = await saveAgentSettings(value, settings.revision);
      setSettings(next);
      setValue(next.content);
      setSaved(true);
    } catch (failure) {
      if (!(failure instanceof Error)) throw failure;
      setConflict(apiErrorCode(failure) === "config_changed");
      setError(saveErrorMessage(failure, t));
    } finally {
      setSaving(false);
    }
  };

  const changeValue = (next: string): void => {
    setValue(next);
    setDiagnostics({ errors: parseOmoConfig(next, "json").errors.length, warnings: 0 });
    setSaved(false);
  };

  return (
    <>
      <ModalDialog
        open={open}
        onClose={() => void close()}
        labelledBy={titleId}
        id="th-agent-settings-dialog"
        closeLabel={t("common.close")}
        variant="media"
      >
        <div className="th-providers th-omo-config" aria-busy={saving || (settings === null && loadError === null)}>
          <header className="th-dialog-header">
            <h2 id={titleId} className="th-dialog-title">{t("agentSettings.title")}</h2>
          </header>
          <div className="th-provider-body th-dialog-scroll">
            <p className="th-provider-status-note">{t("agentSettings.intro")}</p>
            {settings !== null ? (
              <p className="th-omo-config-path">
                <code>{settings.path}</code>
                {settings.exists ? null : <span> {t("agentSettings.newFile")}</span>}
              </p>
            ) : null}
            {loadError !== null ? (
              <div className="th-alert th-alert--error" role="alert">
                <span>{loadError}</span>
                <button className="th-btn th-btn--ghost" type="button" onClick={() => void load()}>
                  {t("agentSettings.retry")}
                </button>
              </div>
            ) : null}
            {error !== null ? (
              <div className="th-alert th-alert--error" role="alert">
                <span>{error}</span>
                {conflict ? (
                  <button className="th-btn th-btn--ghost" type="button" onClick={() => void reload()}>
                    {t("agentSettings.reloadFile")}
                  </button>
                ) : null}
              </div>
            ) : null}
            {saved && !dirty ? <p className="th-provider-notice" role="status">{t("agentSettings.saved")}</p> : null}
            {settings === null && loadError === null ? (
              <LoadingStatus className="th-provider-status-note">{t("agentSettings.loading")}</LoadingStatus>
            ) : null}
            {settings !== null ? (
              <div className="th-omo-config-editor">
                 <Suspense fallback={<LoadingStatus className="th-provider-status-note">{t("agentSettings.loading")}</LoadingStatus>}>
                  <OmoConfigEditor
                    value={value}
                    schema={null}
                    ariaLabel={t("agentSettings.editorLabel")}
                    format="json"
                    modelPath="agent-settings.jsonc"
                    onChange={changeValue}
                    onDiagnostics={setDiagnostics}
                  />
                </Suspense>
              </div>
            ) : null}
          </div>
          {settings !== null ? (
            <footer className="th-omo-config-footer th-dialog-footer">
              <p className="th-provider-status-note" role="status">
                {diagnostics.errors > 0
                  ? t("agentSettings.syntaxErrors", { count: diagnostics.errors })
                  : t("agentSettings.reload")}
              </p>
              <div className="th-dialog-actions">
                <button
                  className="th-btn th-btn--ghost"
                  type="button"
                  disabled={!dirty || saving}
                  onClick={() => changeValue(baselineOf(settings))}
                >
                  {t("agentSettings.revert")}
                </button>
                <button
                  className="th-btn th-btn--primary"
                  type="button"
                  disabled={!dirty || saving || diagnostics.errors > 0}
                  onClick={() => void save()}
                >
                  {saving ? t("agentSettings.saving") : t("agentSettings.save")}
                </button>
              </div>
            </footer>
          ) : null}
        </div>
      </ModalDialog>
      {confirmDialog}
    </>
  );
}

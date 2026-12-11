import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { ModalDialog } from "../../components/ModalDialog";
import { useT } from "../../i18n";
import type { Translate } from "../../i18n";
import { apiErrorCode } from "../../lib/api";
import { useAvailableModelCatalog } from "../../lib/chatModelCatalog";
import { loadOmoConfig, loadOmoSchema, OMO_CONFIG_TEMPLATE, saveOmoConfig } from "./omoConfig";
import type { OmoConfig, OmoConfigScope } from "./omoConfig";
import { OmoConfigEditorPanel } from "./OmoConfigEditorPanel";
import { parseOmoConfig } from "./omoConfigFormat";
import { augmentOmoConfigSchema } from "./omoConfigSchema";
import { useOmoConfigDraft } from "./useOmoConfigDraft";
import "../../styles/providers.css";
import "../../styles/omo-config.css";

export interface OmoConfigDialogProps {
  readonly scope: OmoConfigScope | null;
  readonly onClose: () => void;
}

function scopeKeyOf(scope: OmoConfigScope | null): string | null {
  if (scope === null) return null;
  return scope.kind === "user" ? "user" : `project:${scope.workspaceId}`;
}

function baselineOf(config: OmoConfig): string {
  return config.exists ? config.content : OMO_CONFIG_TEMPLATE;
}

function saveErrorMessage(error: unknown, t: Translate): string {
  switch (apiErrorCode(error)) {
    case "invalid_config":
      return t("omoConfig.error.invalid");
    case "config_too_large":
      return t("omoConfig.error.tooLarge");
    case "config_changed":
      return t("omoConfig.error.changed");
    case "config_not_a_file":
      return t("omoConfig.error.notAFile");
    case "no_account":
      return t("omoConfig.error.noAccount");
    case "account_not_ready":
      return t("omoConfig.error.accountNotReady");
    default:
      return t("omoConfig.error.generic");
  }
}

export function OmoConfigDialog({ scope, onClose }: OmoConfigDialogProps) {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const open = scope !== null;
  // Callers pass a fresh scope object each render; reload only when its target changes.
  const scopeKey = scopeKeyOf(scope);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [config, setConfig] = useState<OmoConfig | null>(null);
  const draft = useOmoConfigDraft();
  const [schema, setSchema] = useState<unknown>(null);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const titleId = "th-omo-config-title";
  const dirty = config !== null && draft.dirty(baselineOf(config));
  const availableModels = useAvailableModelCatalog();
  const editorSchema = useMemo(() => {
    const parsed = parseOmoConfig(draft.value, "json");
    return augmentOmoConfigSchema(schema, availableModels, parsed.value ?? {}, t);
  }, [schema, availableModels, draft.value, t]);

  const load = useCallback(async (target: OmoConfigScope, signal?: AbortSignal): Promise<void> => {
    setLoadError(null);
    setError(null);
    setConflict(false);
    setSaved(false);
    try {
      const next = await loadOmoConfig(target, signal);
      if (signal?.aborted) return;
      const content = baselineOf(next);
      setConfig(next);
      draft.reset(content);
    } catch (failure) {
      if (signal?.aborted || !(failure instanceof Error)) return;
      setConfig(null);
      setLoadError(saveErrorMessage(failure, t));
    }
  }, [draft.reset, t]);

  useEffect(() => {
    const target = scopeRef.current;
    if (scopeKey === null || target === null) return;
    const controller = new AbortController();
    void load(target, controller.signal);
    loadOmoSchema(controller.signal).then(
      (next) => {
        setSchema(next);
        setSchemaMissing(false);
      },
      (failure: unknown) => {
        if (!controller.signal.aborted && failure instanceof Error) setSchemaMissing(true);
      },
    );
    return () => controller.abort();
  }, [load, scopeKey]);

  const discardOk = async (): Promise<boolean> => !dirty || confirm({
    title: t("omoConfig.discardTitle"),
    message: t("omoConfig.discardMessage"),
    confirmLabel: t("omoConfig.discardConfirm"),
    cancelLabel: t("common.cancel"),
    danger: true,
  });

  const close = async (): Promise<void> => {
    if (saving || !(await discardOk())) return;
    setConfig(null);
    draft.clear();
    onClose();
  };

  const reload = async (): Promise<void> => {
    if (scope === null || !(await discardOk())) return;
    await load(scope);
  };

  const save = async (): Promise<void> => {
    if (scope === null || config === null || saving || !dirty || draft.diagnostics.errors > 0) return;
    if (draft.codeFormat === "yaml") {
      const parsed = parseOmoConfig(draft.yamlValue ?? "", "yaml");
      if (parsed.value === null) {
        draft.setDiagnostics({ errors: Math.max(1, parsed.errors.length), warnings: 0 });
        return;
      }
    }
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const next = await saveOmoConfig(scope, draft.value, config.revision);
      setConfig(next);
      draft.acceptSaved(next.content);
      setConflict(false);
      setSaved(true);
    } catch (failure) {
      if (!(failure instanceof Error)) throw failure;
      setConflict(apiErrorCode(failure) === "config_changed");
      setError(saveErrorMessage(failure, t));
    } finally {
      setSaving(false);
    }
  };

  const title = scope?.kind === "project"
    ? t("omoConfig.projectTitle", { project: scope.name })
    : t("omoConfig.userTitle");

  return (
    <>
      <ModalDialog
        open={open}
        onClose={() => void close()}
        labelledBy={titleId}
        id="th-omo-config-dialog"
        closeLabel={t("common.close")}
        variant="media"
      >
        <div className="th-providers th-omo-config" aria-busy={saving || (config === null && loadError === null)}>
          <header className="th-providers-header">
            <h2 id={titleId}>{title}</h2>
          </header>
          <div className="th-provider-body">
            <p className="th-provider-status-note">
              {scope?.kind === "project" ? t("omoConfig.projectIntro") : t("omoConfig.userIntro")}
            </p>
            {config !== null ? (
              <p className="th-omo-config-path">
                <code>{config.path}</code>
                {config.exists ? null : <span> {t("omoConfig.newFile")}</span>}
              </p>
            ) : null}
            {loadError !== null ? (
              <div className="th-alert th-alert--error" role="alert">
                <span>{loadError}</span>
                <button className="th-btn th-btn--ghost" type="button" onClick={() => scope !== null && void load(scope)}>
                  {t("omoConfig.retry")}
                </button>
              </div>
            ) : null}
            {schemaMissing ? <p className="th-provider-status-note" role="status">{t("omoConfig.schemaMissing")}</p> : null}
            {error !== null ? (
              <div className="th-alert th-alert--error" role="alert">
                <span>{error}</span>
                {conflict ? (
                  <button className="th-btn th-btn--ghost" type="button" onClick={() => void reload()}>
                    {t("omoConfig.reload")}
                  </button>
                ) : null}
              </div>
            ) : null}
            {saved && !dirty ? <p className="th-provider-notice" role="status">{t("omoConfig.saved")}</p> : null}
            {config !== null ? (
              <OmoConfigEditorPanel draft={draft} schema={editorSchema} ariaLabel={title} />
            ) : null}
            {config !== null ? (
              <div className="th-omo-config-footer">
                <p className="th-provider-status-note" role="status">
                  {draft.diagnostics.errors > 0
                    ? t("omoConfig.syntaxErrors", { count: draft.diagnostics.errors })
                    : draft.diagnostics.warnings > 0
                      ? t("omoConfig.schemaWarnings", { count: draft.diagnostics.warnings })
                      : t("omoConfig.hotReload")}
                </p>
                <div className="th-provider-actions">
                  <button
                    className="th-btn th-btn--ghost"
                    type="button"
                    disabled={!dirty || saving}
                    onClick={() => config !== null && draft.revert(baselineOf(config))}
                  >
                    {t("omoConfig.revert")}
                  </button>
                  <button
                    className="th-btn th-btn--primary"
                    type="button"
                    disabled={!dirty || saving || draft.diagnostics.errors > 0}
                    onClick={() => void save()}
                  >
                    {saving ? t("omoConfig.saving") : t("omoConfig.save")}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </ModalDialog>
      {confirmDialog}
    </>
  );
}

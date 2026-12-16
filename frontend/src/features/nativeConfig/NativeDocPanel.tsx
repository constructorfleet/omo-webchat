import { lazy, Suspense, useState } from "react";
import type { ReactElement } from "react";
import type { Translate } from "../../i18n";
import { parseOmoConfig, stringifyOmoConfig } from "../omoConfig/omoConfigFormat";
import type { OmoConfigFormat } from "../omoConfig/omoConfigFormat";
import { NativeServersForm } from "./NativeServersForm";
import { nativeConfigFileName } from "./nativeConfig";
import { LoadingStatus } from "../../components/LoadingStatus";
import type { NativeConfigKind, NativeConfigScope } from "./nativeConfig";
import { docKey } from "./useNativeConfigDocs";
import type { NativeConfigDocs, NativeDocEntry } from "./useNativeConfigDocs";

const NativeCodeEditor = lazy(async () => ({ default: (await import("../omoConfig/OmoConfigEditor")).OmoConfigEditor }));

/** One selectable scope tab: its route target, ids, and labels. */
export interface ScopeOption {
  readonly key: string;
  readonly scope: NativeConfigScope;
  readonly tabId: string;
  readonly panelId: string;
  readonly label: string;
  readonly roleLabel: string;
}

export function scopeHintKey(scopeKey: string, kind: NativeConfigKind): string {
  if (scopeKey === "personal") return kind === "mcp" ? "nativeConfig.personalMcpHint" : "nativeConfig.personalLspHint";
  if (scopeKey === "global") return kind === "mcp" ? "nativeConfig.globalMcpHint" : "nativeConfig.globalLspHint";
  return kind === "mcp" ? "nativeConfig.projectHint" : "nativeConfig.projectLspHint";
}

export function kindLabelKey(kind: NativeConfigKind): string {
  return kind === "mcp" ? "nativeConfig.kind.mcp" : "nativeConfig.kind.lsp";
}

export interface NativeDocPanelProps {
  readonly option: ScopeOption;
  readonly kind: NativeConfigKind;
  readonly entry: NativeDocEntry | undefined;
  readonly t: Translate;
  readonly load: NativeConfigDocs["load"];
  readonly changeDraft: NativeConfigDocs["changeDraft"];
  readonly save: NativeConfigDocs["save"];
  readonly reload: NativeConfigDocs["reload"];
}

/** The active scope's document: inheritance hint, file truth, editor, and actions. */
export function NativeDocPanel({ option, kind, entry, t, load, changeDraft, save, reload }: NativeDocPanelProps): ReactElement {
  const key = docKey(option.key, kind);
  const [mode, setMode] = useState<"form" | "code">("form");
  const [format, setFormat] = useState<OmoConfigFormat>("json");
  const draft = entry?.status === "ready" ? entry.draft : null;
  const parsed = draft === null ? null : parseOmoConfig(draft, format);
  const changeFormat = (next: OmoConfigFormat): void => {
    if (next === format || draft === null) return;
    const current = parseOmoConfig(draft, format);
    if (current.value === null) return;
    changeDraft(key, stringifyOmoConfig(current.value, next));
    setFormat(next);
  };
  return (
    <div className="th-native-doc" data-th-own-keys="">
      <p className="th-native-hint">{t(scopeHintKey(option.key, kind))}</p>
      {entry === undefined || entry.status === "loading" ? (
        <LoadingStatus className="th-admin-status">{t("nativeConfig.loading")}</LoadingStatus>
      ) : null}
      {entry?.status === "error" ? (
        <div className="th-alert th-alert--error" role="alert">
          <span>{t("nativeConfig.error.load")}</span>
          <span>{entry.message}</span>
          <button className="th-btn th-btn--ghost" type="button" onClick={() => void load(key, option.scope, kind)}>
            {t("resources.retry")}
          </button>
        </div>
      ) : null}
      {entry?.status === "ready" ? (
        <>
          <p className="th-native-file">
            <span className="th-native-file-label">{t("nativeConfig.fileLabel")}</span>
            <code>{entry.doc.path}</code>
          </p>
          {entry.doc.exists ? null : (
            <p className="th-native-file" role="note">
              {t("nativeConfig.emptyFile", { file: nativeConfigFileName(kind) })}
            </p>
          )}
          {entry.saveError !== null ? (
            <p className="th-alert th-alert--error" role="alert">{entry.saveError}</p>
          ) : null}
          {entry.saved ? <p className="th-admin-notice" role="status">{t("nativeConfig.saved")}</p> : null}
          <div className="th-native-editor">
            <div className="th-native-editor-controls">
              <div className="th-settings-seg" role="radiogroup" aria-label={t("nativeConfig.mode.label")}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === "form"}
                  className={`th-settings-seg-btn${mode === "form" ? " th-settings-seg-btn--on" : ""}`}
                  onClick={() => setMode("form")}
                >
                  {t("nativeConfig.mode.form")}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === "code"}
                  className={`th-settings-seg-btn${mode === "code" ? " th-settings-seg-btn--on" : ""}`}
                  onClick={() => setMode("code")}
                >
                  {t("nativeConfig.mode.code")}
                </button>
              </div>
              <label className="th-native-format">
                <span>{t("nativeConfig.format.label")}</span>
                <select
                  className="th-input"
                  value={format}
                  onChange={(event) => changeFormat(event.currentTarget.value === "yaml" ? "yaml" : "json")}
                >
                  <option value="json">{t("nativeConfig.format.json")}</option>
                  <option value="yaml">{t("nativeConfig.format.yaml")}</option>
                </select>
              </label>
            </div>
            {mode === "code" ? (
              <div className="th-native-code">
                <Suspense fallback={<LoadingStatus className="th-admin-status">{t("omoConfig.loadingEditor")}</LoadingStatus>}>
                  <NativeCodeEditor
                    value={entry.draft}
                    schema={null}
                    ariaLabel={t("nativeConfig.editorLabel", { kind: t(kindLabelKey(kind)) })}
                    format={format}
                    modelPath={`native-${kind}.${format === "yaml" ? "yaml" : "json"}`}
                    onChange={(value) => changeDraft(key, value)}
                    onDiagnostics={() => undefined}
                  />
                </Suspense>
              </div>
            ) : parsed === null || parsed.value === null ? (
              <p className="th-alert th-alert--error" role="alert">{t("nativeConfig.form.invalid")}</p>
            ) : (
              <NativeServersForm
                kind={kind}
                value={parsed.value}
                onChange={(next) => changeDraft(key, stringifyOmoConfig(next, format))}
              />
            )}
          </div>
          <div className="th-native-actions">
            <button
              type="button"
              className="th-btn th-btn--primary"
              disabled={entry.saving || entry.draft === entry.baseline}
              onClick={() => void save(key, option.scope, kind)}
            >
              {t("nativeConfig.save")}
            </button>
            <button
              type="button"
              className="th-btn th-btn--ghost"
              disabled={entry.saving}
              onClick={() => void reload(key, option.scope, kind)}
            >
              {t("nativeConfig.reload")}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

import { lazy, Suspense } from "react";
import type { ReactElement } from "react";
import type { Translate } from "../../i18n";
import { nativeConfigFileName } from "./nativeConfig";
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
  return (
    <div className="th-native-doc" data-th-own-keys="">
      <p className="th-native-hint">{t(scopeHintKey(option.key, kind))}</p>
      {entry === undefined || entry.status === "loading" ? (
        <p className="th-admin-status" role="status">{t("nativeConfig.loading")}</p>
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
            <Suspense fallback={<p className="th-admin-status" role="status">{t("omoConfig.loadingEditor")}</p>}>
              <NativeCodeEditor
                value={entry.draft}
                schema={null}
                ariaLabel={t("nativeConfig.editorLabel", { kind: t(kindLabelKey(kind)) })}
                format="json"
                modelPath={`native-${kind}.json`}
                onChange={(value) => changeDraft(key, value)}
                onDiagnostics={() => undefined}
              />
            </Suspense>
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

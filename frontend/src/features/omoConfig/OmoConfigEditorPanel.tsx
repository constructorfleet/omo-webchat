import { lazy, Suspense } from "react";
import { useT } from "../../i18n";
import { LoadingStatus } from "../../components/LoadingStatus";
import { IconChevron } from "../../components/icons";
import type { OmoConfigDraft } from "./useOmoConfigDraft";

const OmoConfigEditor = lazy(async () => ({ default: (await import("./OmoConfigEditor")).OmoConfigEditor }));
const OmoConfigForm = lazy(async () => ({ default: (await import("./OmoConfigForm")).OmoConfigForm }));

export interface OmoConfigEditorPanelProps {
  readonly draft: OmoConfigDraft;
  readonly schema: unknown;
  readonly ariaLabel: string;
}

export function OmoConfigEditorPanel({ draft, schema, ariaLabel }: OmoConfigEditorPanelProps) {
  const { t } = useT();
  return (
    <div className="th-omo-config-content" data-th-own-keys="">
      <div className="th-omo-config-toolbar">
        <div className="th-omo-config-mode th-omo-config-seg" role="group" aria-label={t("omoConfig.editorMode")}>
          <button
            className="th-omo-config-seg-option"
            type="button"
            aria-pressed={draft.editorMode === "form"}
            disabled={draft.diagnostics.errors > 0}
            onClick={() => draft.changeEditorMode("form")}
          >
            {t("omoConfig.formMode")}
          </button>
          <button
            className="th-omo-config-seg-option"
            type="button"
            aria-pressed={draft.editorMode === "code"}
            onClick={() => draft.changeEditorMode("code")}
          >
            {t("omoConfig.codeMode")}
          </button>
        </div>
        {draft.editorMode === "code" ? (
          <label className="th-omo-config-code-format th-omo-config-select" htmlFor="th-omo-config-code-format">
            <span className="th-field-label">{t("omoConfig.codeFormat")}</span>
            <select
              id="th-omo-config-code-format"
              className="th-input"
              value={draft.codeFormat}
              onChange={(event) => draft.changeCodeFormat(event.currentTarget.value === "yaml" ? "yaml" : "json")}
            >
              <option value="json">{t("omoConfig.json")}</option>
              <option value="yaml">{t("omoConfig.yaml")}</option>
            </select>
            <IconChevron size={14} className="th-omo-config-select-chevron" />
          </label>
        ) : null}
      </div>
      {draft.editorMode === "form" ? (
        <Suspense fallback={<LoadingStatus className="th-provider-status-note">{t("omoConfig.loadingEditor")}</LoadingStatus>}>
          <OmoConfigForm value={draft.formValue} schema={schema} onChange={draft.changeFormValue} />
        </Suspense>
      ) : (
        <>
          {draft.codeFormat === "yaml" ? <p className="th-provider-status-note">{t("omoConfig.yamlSaveFormat")}</p> : null}
          {draft.codeErrors[0] === undefined ? null : (
            <p className="th-omo-config-code-error" role="alert">{draft.codeErrors[0]}</p>
          )}
          <div className="th-omo-config-editor">
            <Suspense fallback={<LoadingStatus className="th-provider-status-note">{t("omoConfig.loadingEditor")}</LoadingStatus>}>
              <OmoConfigEditor
                value={draft.activeCode}
                schema={schema}
                ariaLabel={ariaLabel}
                format={draft.codeFormat}
                onChange={draft.changeCode}
                onDiagnostics={draft.codeFormat === "json" ? draft.setDiagnostics : () => undefined}
              />
            </Suspense>
          </div>
        </>
      )}
    </div>
  );
}

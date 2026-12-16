import { useId } from "react";
import { IconRefresh } from "../../components/icons";
import { LoadingStatus } from "../../components/LoadingStatus";
import { Panel } from "../../components/Panel";
import { useT } from "../../i18n";
import {
  TURN_DISPLAY_BLOCKS,
  TURN_DISPLAY_MODES,
  type TurnBlockType,
  type TurnDisplayMode,
  type TurnDisplayScope,
  type TurnDisplaySource,
} from "../../lib/turnDisplaySettings";
import type { TurnDisplaySettingsState } from "./useTurnDisplaySettings";

const BLOCK_LABEL_KEYS: Readonly<Record<TurnBlockType, string>> = {
  thinking: "turnDisplay.block.thinking",
  tools: "turnDisplay.block.tools",
  subagents: "turnDisplay.block.subagents",
  summaries: "turnDisplay.block.summaries",
  hooks: "turnDisplay.block.hooks",
  answers: "turnDisplay.block.answers",
};

const MODE_LABEL_KEYS: Readonly<Record<TurnDisplayMode, string>> = {
  hide: "turnDisplay.mode.hide",
  minimal: "turnDisplay.mode.minimal",
  collapsed: "turnDisplay.mode.collapsed",
  expanded: "turnDisplay.mode.expanded",
};

const SOURCE_LABEL_KEYS: Readonly<Record<TurnDisplaySource, string>> = {
  default: "turnDisplay.source.default",
  user: "turnDisplay.source.user",
  project: "turnDisplay.source.project",
  conversation: "turnDisplay.source.conversation",
};

const SCOPE_LABEL_KEYS: Readonly<Record<TurnDisplayScope["kind"], string>> = {
  user: "turnDisplay.scope.user",
  project: "turnDisplay.scope.project",
  conversation: "turnDisplay.scope.conversation",
};

function isMode(value: string): value is TurnDisplayMode {
  return TURN_DISPLAY_MODES.some((mode) => mode === value);
}

export interface TurnDisplaySettingsEditorProps {
  readonly scope: TurnDisplayScope;
  readonly state: TurnDisplaySettingsState;
  readonly headingId?: string;
  readonly readOnly?: boolean;
}

export function TurnDisplaySettingsEditor({
  scope,
  state,
  headingId,
  readOnly = false,
}: TurnDisplaySettingsEditorProps) {
  const { t } = useT();
  const generatedHeadingId = useId();
  const titleId = headingId ?? generatedHeadingId;
  const data = state.data;

  return (
    <Panel
      as="section"
      variant="raised"
      className="th-turn-display-panel th-turn-display-settings"
      aria-labelledby={titleId}
      aria-busy={state.loading || state.saving}
    >
        <h3 id={titleId} className="th-turn-display-title">{t(SCOPE_LABEL_KEYS[scope.kind])}</h3>
        {state.failed && (
          <div className="th-turn-display-error" role="alert">
            <span>{t("turnDisplay.error")}</span>
            <button type="button" className="th-btn th-btn--ghost" onClick={state.reload}>
              {t("turnDisplay.retry")}
            </button>
          </div>
        )}
        {state.loading && !data ? (
          <LoadingStatus className="th-turn-display-loading">{t("turnDisplay.loading")}</LoadingStatus>
        ) : (
          <div className="th-turn-display-list">
            {TURN_DISPLAY_BLOCKS.map((block) => {
              const current = data?.resolved[block];
              const inherited = data?.inheritedResolved[block];
              const overridden = data?.modes[block] !== undefined;
              const selection = data?.modes[block] ?? current?.mode ?? "collapsed";
              const source = overridden ? inherited?.source ?? "default" : current?.source ?? "default";
              const sourceMode = overridden ? inherited?.mode ?? "collapsed" : current?.mode ?? "collapsed";
              const sourceText = t(SOURCE_LABEL_KEYS[source]);
              const modeText = t(MODE_LABEL_KEYS[sourceMode]);

              return (
                <div className="th-turn-display-row" key={block}>
                  <label className="th-field th-turn-display-field">
                    <span className="th-field-label">{t(BLOCK_LABEL_KEYS[block])}</span>
                    <select
                      className="th-input th-turn-display-select"
                      value={selection}
                      disabled={readOnly || state.loading || state.saving || data === null}
                      onChange={(event) => {
                        const mode = event.currentTarget.value;
                        if (isMode(mode)) void state.setMode(block, mode);
                      }}
                    >
                      {TURN_DISPLAY_MODES.map((mode) => (
                        <option value={mode} key={mode}>{t(MODE_LABEL_KEYS[mode])}</option>
                      ))}
                    </select>
                  </label>
                  <div className="th-turn-display-preview" aria-label={t("turnDisplay.previewLabel", { block: t(BLOCK_LABEL_KEYS[block]) })}>
                    <span className="th-turn-display-preview-label">{t("turnDisplay.previewLabel", { block: t(BLOCK_LABEL_KEYS[block]) })}</span>
                    {selection === "hide" ? (
                      <span>{t("turnDisplay.preview.hidden", { block: t(BLOCK_LABEL_KEYS[block]) })}</span>
                    ) : selection === "minimal" ? (
                      <span className="th-chat-thinking--minimal">{t("turnDisplay.thought")}</span>
                    ) : selection === "expanded" ? (
                      <span>{t("turnDisplay.preview.expanded", { block: t(BLOCK_LABEL_KEYS[block]) })}</span>
                    ) : (
                      <details className="th-turn-display-preview-collapsed" open>
                        <summary>{t("turnDisplay.preview.collapsed", { block: t(BLOCK_LABEL_KEYS[block]) })}</summary>
                        <span>{t("turnDisplay.preview.detail")}</span>
                      </details>
                    )}
                  </div>
                  <div className="th-turn-display-inheritance">
                    <span>
                      {t(overridden ? "turnDisplay.resetHint" : "turnDisplay.currentValue", {
                        source: sourceText,
                        mode: modeText,
                      })}
                    </span>
                    <button
                      type="button"
                      className="th-btn th-btn--ghost th-turn-display-reset"
                      aria-label={t("turnDisplay.resetBlock", { block: t(BLOCK_LABEL_KEYS[block]) })}
                      title={t(scope.kind === "user" ? "turnDisplay.resetDefault" : "turnDisplay.resetInheritance")}
                      disabled={readOnly || !overridden || state.loading || state.saving}
                      onClick={() => void state.setMode(block, undefined)}
                    >
                      <IconRefresh size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {state.saving && <p className="th-turn-display-saving" role="status">{t("turnDisplay.saving")}</p>}
    </Panel>
  );
}

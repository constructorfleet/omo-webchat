import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useT } from "../../i18n";
import { apiErrorCode } from "../../lib/api";
import { useAvailableModelCatalog } from "../../lib/chatModelCatalog";
import { loadOmoConfig, OMO_CONFIG_TEMPLATE, omoConfigErrorMessage, saveOmoConfig } from "../omoConfig/omoConfig";
import type { OmoConfig } from "../omoConfig/omoConfig";
import { buildModelRows, isExclusionPattern, readExcludedModels, setModelExcluded } from "./modelExclusions";
import type { ModelRow } from "./modelExclusions";
import "../../styles/omo-config.css";
import "../../styles/models-settings.css";

const USER_SCOPE = { kind: "user" } as const;

function rowMatches(row: ModelRow, provider: string, query: string): boolean {
  if (provider !== "" && row.provider !== provider) return false;
  if (query === "") return true;
  return [row.key, row.modelId, row.name].some((value) => value.toLowerCase().includes(query));
}

/** Enables and disables models through `exclude_models` in the signed-in user's omo config. */
export function ModelsSection() {
  const { t } = useT();
  const catalog = useAvailableModelCatalog();
  const titleId = useId();
  const [config, setConfig] = useState<OmoConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [provider, setProvider] = useState("");
  const [query, setQuery] = useState("");

  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setLoadError(null);
    setError(null);
    setConflict(false);
    try {
      const next = await loadOmoConfig(USER_SCOPE, signal);
      if (!signal?.aborted) setConfig(next);
    } catch (failure) {
      if (signal?.aborted || !(failure instanceof Error)) return;
      setConfig(null);
      setLoadError(omoConfigErrorMessage(failure, t));
    }
  }, [t]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const content = config === null ? null : config.exists ? config.content : OMO_CONFIG_TEMPLATE;
  const entries = useMemo(() => (content === null ? null : readExcludedModels(content)), [content]);
  const rows = useMemo(() => (entries === null ? [] : buildModelRows(catalog, entries)), [catalog, entries]);
  const patterns = useMemo(() => (entries ?? []).filter(isExclusionPattern), [entries]);
  const providers = useMemo(
    () => [...new Set(rows.map((row) => row.provider).filter((name) => name !== ""))].sort(),
    [rows],
  );
  const needle = query.trim().toLowerCase();
  const visible = rows.filter((row) => rowMatches(row, provider, needle));

  const toggle = async (row: ModelRow): Promise<void> => {
    if (config === null || content === null || pending !== null) return;
    setPending(row.key);
    setError(null);
    setConflict(false);
    try {
      const next = setModelExcluded(content, row.provider, row.modelId, !row.excluded);
      setConfig(await saveOmoConfig(USER_SCOPE, next, config.revision));
    } catch (failure) {
      if (!(failure instanceof Error)) throw failure;
      setConflict(apiErrorCode(failure) === "config_changed");
      setError(omoConfigErrorMessage(failure, t));
    } finally {
      setPending(null);
    }
  };

  return (
    <section className="th-settings-group th-models" aria-labelledby={titleId} aria-busy={pending !== null}>
      <header className="th-settings-group-header">
        <h3 id={titleId}>{t("models.title")}</h3>
        <p>{t("models.intro")}</p>
      </header>
      {config !== null ? <p className="th-models-path"><code>{config.path}</code></p> : null}
      {config === null && loadError === null ? <p className="th-models-note" role="status">{t("models.loading")}</p> : null}
      {loadError !== null ? (
        <div className="th-alert th-alert--error" role="alert">
          <span>{loadError}</span>
          <button className="th-btn th-btn--ghost" type="button" onClick={() => void load()}>
            {t("omoConfig.retry")}
          </button>
        </div>
      ) : null}
      {error !== null ? (
        <div className="th-alert th-alert--error" role="alert">
          <span>{error}</span>
          {conflict ? (
            <button className="th-btn th-btn--ghost" type="button" onClick={() => void load()}>
              {t("omoConfig.reload")}
            </button>
          ) : null}
        </div>
      ) : null}
      {config !== null && entries === null ? (
        <div className="th-alert th-alert--error" role="alert">{t("models.invalidConfig")}</div>
      ) : null}
      {entries !== null ? (
        <>
          {catalog.length === 0 ? <p className="th-models-note" role="status">{t("models.catalogEmpty")}</p> : null}
          {patterns.length > 0 ? (
            <p className="th-models-note">{t("models.patterns", { patterns: patterns.join(", ") })}</p>
          ) : null}
          <div className="th-models-filters">
            <select
              className="th-settings-select"
              aria-label={t("models.providerFilter")}
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
            >
              <option value="">{t("models.allProviders")}</option>
              {providers.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
            <input
              type="search"
              className="th-input th-models-search"
              aria-label={t("models.search")}
              placeholder={t("models.searchPlaceholder")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {visible.length === 0 ? (
            rows.length === 0 ? null : <p className="th-models-note" role="status">{t("models.noMatch")}</p>
          ) : (
            <div className="th-settings-card th-models-list">
              {visible.map((row) => (
                <div key={row.key} className="th-settings-row th-models-row">
                  <div className="th-settings-row-copy">
                    <span className="th-settings-row-label">{row.name}</span>
                    <code className="th-models-key">{row.key}</code>
                    {row.pattern !== null ? (
                      <span className="th-settings-row-hint">{t("models.excludedByPattern", { pattern: row.pattern })}</span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!row.excluded}
                    aria-label={t("models.toggle", { model: row.key })}
                    disabled={pending !== null || row.pattern !== null}
                    className="th-omo-config-switch"
                    onClick={() => void toggle(row)}
                  >
                    <span className="th-omo-config-switch-knob" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}

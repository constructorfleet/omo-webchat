import { useCallback, useEffect, useMemo, useState } from "react";
import { apiErrorCode } from "../../lib/api";
import { isRecord } from "../../lib/chatWsParseFields";
import { useAvailableModelCatalog } from "../../lib/chatModelCatalog";
import { useT } from "../../i18n";
import { loadOmoSchema, OMO_CONFIG_TEMPLATE } from "../omoConfig/omoConfig";
import { parseOmoConfig } from "../omoConfig/omoConfigFormat";
import { augmentOmoConfigSchema } from "../omoConfig/omoConfigSchema";
import { OmoConfigEditorPanel } from "../omoConfig/OmoConfigEditorPanel";
import { useOmoConfigDraft } from "../omoConfig/useOmoConfigDraft";
import { SHARED_CREDENTIAL_PROVIDERS } from "./admin";
import type { SharedCredentialProvider } from "./admin";
import {
  deleteDefaultOmoConfig,
  getDefaultOmoConfig,
  getSharedCredential,
  putDefaultOmoConfig,
} from "./admin";
import type { DefaultOmoConfig } from "./admin";
import "../../styles/omo-config.css";

const REASONING_LEVELS = ["", "off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export function DefaultOmoConfigPanel({
  onDirtyChange,
}: {
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
}) {
  const { t } = useT();
  const draft = useOmoConfigDraft();
  const availableModels = useAvailableModelCatalog();
  const [config, setConfig] = useState<DefaultOmoConfig | null>(null);
  const [baseline, setBaseline] = useState("");
  const [rawSchema, setRawSchema] = useState<unknown>(null);
  const [configuredProviders, setConfiguredProviders] = useState<readonly SharedCredentialProvider[]>([]);
  const [provider, setProvider] = useState<SharedCredentialProvider>("openai");
  const [modelId, setModelId] = useState("");
  const [reasoning, setReasoning] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [status, setStatus] = useState<{ tone: "success" | "error"; message: string } | null>(null);

  const parsedDraft = useMemo(() => parseOmoConfig(draft.value, "json"), [draft.value]);
  const schema = useMemo(
    () => augmentOmoConfigSchema(rawSchema, availableModels, parsedDraft.value ?? {}, t),
    [rawSchema, availableModels, parsedDraft.value, t],
  );

  const dirty = config !== null && draft.dirty(baseline);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoadError(false);
    try {
      const [nextConfig, nextSchema, shared] = await Promise.all([
        getDefaultOmoConfig(),
        loadOmoSchema(),
        Promise.all(SHARED_CREDENTIAL_PROVIDERS.map(({ id }) => getSharedCredential(id, signal))),
      ]);
      if (signal?.aborted) return;
      const content = nextConfig.exists ? nextConfig.content : OMO_CONFIG_TEMPLATE;
      draft.reset(content);
      setBaseline(content);
      setConfig(nextConfig);
      setRawSchema(nextSchema);
      setConfiguredProviders(shared.filter((item) => item.configured).map((item) => item.provider));
    } catch {
      if (!signal?.aborted) setLoadError(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      onDirtyChange?.(false);
    };
  }, [load]);

  const applyProviderDefault = () => {
    const trimmedModel = modelId.trim();
    if (trimmedModel === "") return;
    const next: Record<string, unknown> = { ...(parsedDraft.value ?? {}) };
    const existingProfiles = isRecord(next["model_profiles"]) ? next["model_profiles"] : {};
    const existingDefault = isRecord(existingProfiles["default"]) ? existingProfiles["default"] : {};
    next["model_profile"] = "default";
    next["model_profiles"] = {
      ...existingProfiles,
      default: {
        ...existingDefault,
        display_name: "Default",
        models: [{
          model: `${provider}/${trimmedModel}`,
          ...(reasoning !== "" ? { reasoning } : {}),
        }],
      },
    };
    draft.changeFormValue(next);
    setStatus(null);
  };

  const save = async () => {
    if (config === null || draft.diagnostics.errors > 0) return;
    setBusy(true);
    setStatus(null);
    try {
      const saved = await putDefaultOmoConfig(draft.value, config.revision);
      draft.acceptSaved(saved.content);
      setBaseline(saved.content);
      setConfig(saved);
      setStatus({ tone: "success", message: t("admin.defaults.saved") });
    } catch (error) {
      const code = apiErrorCode(error);
      setStatus({
        tone: "error",
        message: t(code === "config_changed"
          ? "admin.defaults.error.conflict"
          : code === "invalid_config"
            ? "admin.defaults.error.invalid"
            : "admin.defaults.error.generic"),
      });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setStatus(null);
    try {
      await deleteDefaultOmoConfig();
      draft.reset(OMO_CONFIG_TEMPLATE);
      setBaseline(OMO_CONFIG_TEMPLATE);
      setConfig({ exists: false, content: "", revision: "" });
      setConfirmRemove(false);
      setStatus({ tone: "success", message: t("admin.defaults.removed") });
    } catch {
      setStatus({ tone: "error", message: t("admin.defaults.error.generic") });
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <section className="th-admin-panel">
        <p role="alert" className="th-alert th-alert--error">{t("admin.defaults.error.load")}</p>
        <button type="button" className="th-btn th-btn--secondary" onClick={() => void load()}>
          {t("admin.retry")}
        </button>
      </section>
    );
  }
  if (config === null) {
    return <p className="th-admin-loading">{t("admin.defaults.loading")}</p>;
  }

  return (
    <section className="th-admin-panel" aria-label={t("admin.defaults.title")}>
      <div className="th-admin-panel-header">
        <div>
          <h3 className="th-admin-section-title">{t("admin.defaults.title")}</h3>
          <p className="th-admin-panel-desc">{t("admin.defaults.description")}</p>
        </div>
        <span className={`th-admin-badge${config.exists ? " th-admin-badge--on" : ""}`}>
          {t(config.exists ? "admin.configured" : "admin.notConfigured")}
        </span>
      </div>

      <div className="th-admin-form th-default-provider-row">
        <label className="th-field">
          <span className="th-field-label">{t("admin.defaults.provider")}</span>
          <select
            className="th-select"
            value={provider}
            onChange={(event) => setProvider(event.target.value as SharedCredentialProvider)}
          >
            {SHARED_CREDENTIAL_PROVIDERS.map(({ id }) => (
              <option key={id} value={id}>{id}</option>
            ))}
          </select>
        </label>
        <label className="th-field">
          <span className="th-field-label">{t("admin.defaults.model")}</span>
          <input
            className="th-input th-input--mono"
            type="text"
            spellCheck={false}
            value={modelId}
            placeholder="gpt-5.2"
            onChange={(event) => setModelId(event.target.value)}
          />
        </label>
        <label className="th-field">
          <span className="th-field-label">{t("admin.defaults.reasoning")}</span>
          <select
            className="th-select"
            value={reasoning}
            onChange={(event) => setReasoning(event.target.value)}
          >
            {REASONING_LEVELS.map((level) => (
              <option key={level} value={level}>
                {level === "" ? t("admin.defaults.reasoningNone") : level}
              </option>
            ))}
          </select>
        </label>
        <div className="th-field th-default-provider-action">
          <button
            type="button"
            className="th-btn th-btn--secondary"
            disabled={modelId.trim() === ""}
            onClick={applyProviderDefault}
          >
            {t("admin.defaults.applyProvider")}
          </button>
        </div>
      </div>
      <p className="th-field-help">
        {t(configuredProviders.length > 0 ? "admin.defaults.providerHintConfigured" : "admin.defaults.providerHintEmpty", {
          providers: configuredProviders.join(", "),
        })}
      </p>

      <OmoConfigEditorPanel draft={draft} schema={schema} ariaLabel={t("admin.defaults.editor")} />

      {status !== null && (
        status.tone === "error" ? (
          <p role="alert" className="th-alert th-alert--error">{status.message}</p>
        ) : (
          <p className="th-admin-notice" role="status">{status.message}</p>
        )
      )}

      <div className="th-admin-form-footer">
        {config.exists && !confirmRemove && (
          <button
            type="button"
            className="th-btn th-btn--danger-outline th-admin-footer-start"
            disabled={busy}
            onClick={() => setConfirmRemove(true)}
          >
            {t("admin.defaults.remove")}
          </button>
        )}
        {confirmRemove && (
          <>
            <span className="th-admin-panel-desc">{t("admin.defaults.removeConfirm")}</span>
            <button
              type="button"
              className="th-btn th-btn--danger th-admin-footer-start"
              disabled={busy}
              onClick={() => void remove()}
            >
              {t("admin.defaults.remove")}
            </button>
            <button
              type="button"
              className="th-btn th-btn--secondary"
              disabled={busy}
              onClick={() => setConfirmRemove(false)}
            >
              {t("admin.defaults.cancel")}
            </button>
          </>
        )}
        <button
          type="button"
          className="th-btn th-btn--primary"
          onClick={() => void save()}
          disabled={!dirty || busy || draft.diagnostics.errors > 0}
        >
          {busy ? t("admin.defaults.saving") : t("admin.defaults.save")}
        </button>
      </div>
    </section>
  );
}

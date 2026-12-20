import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { apiJson } from "../lib/api";
import { LoadingStatus } from "./LoadingStatus";
import "../styles/project-automation.css";

type HookType =
  | "Observer"
  | "Guard"
  | "Transformer"
  | "Enricher"
  | "Validator"
  | "Interceptor"
  | "Orchestrator"
  | "Finalizer";

interface HookSetting {
  readonly id: string;
  readonly enabled: boolean;
  readonly event: "SessionStart" | "SubagentStart" | "SubagentStop" | "SessionEnd" | "SessionDelete";
  readonly type: HookType;
}

interface HookBundle {
  readonly id: string;
  readonly hookIds: readonly string[];
}

interface ProjectHookCatalog {
  readonly hooks: readonly HookSetting[];
  readonly bundles: readonly HookBundle[];
  readonly nativeConfigPath: string;
  readonly rulesPath: string;
}

const eventGroups = [
  "SessionStart",
  "SubagentStart",
  "SubagentStop",
  "SessionEnd",
  "SessionDelete",
] as const;

export interface ProjectHooksProps {
  readonly workspaceId: string;
  readonly onOpenOmoConfig: () => void;
  readonly onOpenProjectFiles?: () => void;
}

export function ProjectHooks({ workspaceId, onOpenOmoConfig, onOpenProjectFiles }: ProjectHooksProps) {
  const { t } = useT();
  const path = `/api/workspaces/${encodeURIComponent(workspaceId)}/hooks`;
  const [catalog, setCatalog] = useState<ProjectHookCatalog | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const requestController = useRef<AbortController | null>(null);
  const saving = useRef(false);

  const load = useCallback(async (): Promise<void> => {
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    setFailed(false);
    try {
      const value = await apiJson<ProjectHookCatalog>(path, { signal: controller.signal });
      if (!controller.signal.aborted) setCatalog(value);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof Error) {
        setFailed(true);
        return;
      }
      throw error;
    }
  }, [path]);

  useEffect(() => {
    void load();
    return () => requestController.current?.abort();
  }, [load]);

  const save = async (
    write: (signal: AbortSignal) => Promise<ProjectHookCatalog>,
  ): Promise<void> => {
    if (saving.current || catalog === null) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    try {
      const value = await write(controller.signal);
      if (!controller.signal.aborted) setCatalog(value);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof Error) {
        setFailed(true);
        return;
      }
      throw error;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const bundleOptions = catalog === null
    ? []
    : [{ id: "off", hookIds: [] }, ...catalog.bundles];
  const enabledIds = new Set(catalog?.hooks.filter(hook => hook.enabled).map(hook => hook.id) ?? []);
  const selectedBundle = catalog === null
    ? "custom"
    : bundleOptions.find(bundle =>
      bundle.hookIds.length === enabledIds.size && bundle.hookIds.every(id => enabledIds.has(id)))?.id ?? "custom";
  const switchHook = (id: string, enabled: boolean): void => {
    void save(signal => apiJson<ProjectHookCatalog>(path, {
      method: "PATCH",
      body: { id, enabled },
      signal,
    }));
  };
  const applyBundle = (value: string): void => {
    const bundle = bundleOptions.find(option => option.id === value);
    if (bundle === undefined) return;
    void save(signal => apiJson<ProjectHookCatalog>(path, {
      method: "PUT",
      body: { ids: bundle.hookIds },
      signal,
    }));
  };
  const openProjectFiles = (): void => {
    if (onOpenProjectFiles === undefined) return;
    if (catalog === null) {
      onOpenProjectFiles();
      return;
    }
    const ids = catalog.hooks.filter(hook => hook.enabled).map(hook => hook.id);
    void save(async signal => {
      const next = await apiJson<ProjectHookCatalog>(path, {
        method: "PUT",
        body: { ids },
        signal,
      });
      onOpenProjectFiles();
      return next;
    });
  };

  return (
    <section className="th-project-automation-section" aria-labelledby="th-project-hooks" aria-busy={busy || catalog === null}>
      <h3 id="th-project-hooks">{t("projects.hooks.title")}</h3>
      <p className="th-project-automation-intro">{t("projects.hooks.intro")}</p>
      {failed ? (
        <div className="th-project-automation-error th-alert th-alert--error" role="alert">
          <p>{t(catalog === null ? "projects.hooks.loadError" : "projects.hooks.saveError")}</p>
          {catalog === null ? (
            <button className="th-btn th-btn--ghost" type="button" onClick={() => void load()}>
              {t("projects.hooks.retry")}
            </button>
          ) : null}
        </div>
      ) : null}
      {catalog === null && !failed ? (
        <LoadingStatus className="th-project-automation-loading">{t("projects.hooks.loading")}</LoadingStatus>
      ) : null}
      {catalog !== null ? (
        <>
          <label className="th-field">
            <span className="th-field-label">{t("projects.hooks.bundle.label")}</span>
            <select
              className="th-input th-project-automation-bundle"
              value={selectedBundle}
              disabled={busy}
              onChange={event => applyBundle(event.currentTarget.value)}
            >
              {bundleOptions.map(bundle => (
                <option value={bundle.id} key={bundle.id}>{t(`projects.hooks.bundle.${bundle.id}`)}</option>
              ))}
              <option value="custom" disabled={selectedBundle !== "custom"}>
                {t("projects.hooks.bundle.custom")}
              </option>
            </select>
          </label>
          <p className="th-project-automation-bundle-description" role="status">
            {t(selectedBundle === "custom"
              ? "projects.hooks.bundle.customDescription"
              : `projects.hooks.bundle.${selectedBundle}Description`)}
          </p>
          {eventGroups.map(event => (
            <section key={event} className="th-project-automation-event-group">
              <h4 className="th-project-automation-event-heading">{t(`projects.hooks.event.${event}`)}</h4>
              <div className="th-project-automation-list">
                {catalog.hooks.filter(hook => hook.event === event).map(({ id, enabled, type }) => {
                  const hookName = t(`projects.hooks.${id}`);
                  const hookType = t(`projects.hooks.type.${type}`);
                  const descriptionId = `th-project-hook-description-${workspaceId}-${id}`;
                  return (
                    <label key={id} className="th-project-automation-toggle">
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={`${hookName} (${hookType})`}
                        aria-describedby={descriptionId}
                        checked={enabled}
                        disabled={busy}
                        onChange={change => switchHook(id, change.currentTarget.checked)}
                      />
                      <span className="th-project-automation-label">
                        <span className="th-project-automation-title">
                          {hookName}
                          <span className="th-project-automation-type">{hookType}</span>
                        </span>
                        <small id={descriptionId}>{t(`projects.hooks.${id}.description`)}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
            </section>
          ))}
        </>
      ) : null}
      <div className="th-project-automation-native">
        <div className="th-project-automation-native-copy">
          <h4>{t("projects.hooks.nativeHooksTitle")}</h4>
          <p>{t("projects.hooks.nativeHooksDescription")}</p>
          <ul className="th-project-automation-native-paths">
            <li>
              <span>{t("projects.hooks.nativeHooksPathLabel")}</span>
              <code>{catalog?.nativeConfigPath ?? ".senpi/hooks.json"}</code>
            </li>
            <li>
              <span>{t("projects.hooks.nativeRulesPathLabel")}</span>
              <code>{catalog?.rulesPath ?? ".omo/rules"}</code>
            </li>
          </ul>
        </div>
        {onOpenProjectFiles ? (
          <button
            className="th-btn th-btn--ghost"
            type="button"
            aria-haspopup="dialog"
            aria-controls="th-pfiles-dialog"
            disabled={busy}
            onClick={openProjectFiles}
          >
            {t("projects.hooks.nativeHooksAction")}
          </button>
        ) : null}
      </div>
      <div className="th-project-automation-native">
        <div className="th-project-automation-native-copy">
          <h4>{t("projects.hooks.nativeConfigTitle")}</h4>
          <p>{t("projects.hooks.nativeConfigDescription")}</p>
        </div>
        <button
          className="th-btn th-btn--ghost"
          type="button"
          aria-haspopup="dialog"
          aria-controls="th-omo-config-dialog"
          disabled={busy}
          onClick={onOpenOmoConfig}
        >
          {t("projects.hooks.nativeConfigAction")}
        </button>
      </div>
    </section>
  );
}

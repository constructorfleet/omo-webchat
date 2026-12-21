import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { apiJson } from "../lib/api";
import { LoadingStatus } from "./LoadingStatus";
import { ProjectHookEventGroups } from "./ProjectHookEventGroups";
import type { ProjectHookCatalog } from "./ProjectHookCatalog";
import "../styles/project-automation.css";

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
  const sectionRef = useRef<HTMLElement | null>(null);
  const pendingFocusRestore = useRef<HTMLElement | null>(null);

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

  useEffect(() => {
    if (busy) return;
    const target = pendingFocusRestore.current;
    pendingFocusRestore.current = null;
    if (target === null || document.activeElement !== document.body || !target.isConnected || target.closest("[inert]") !== null) {
      return;
    }
    target.focus();
  }, [busy]);

  const save = async (
    write: (signal: AbortSignal) => Promise<ProjectHookCatalog>,
  ): Promise<void> => {
    if (saving.current || catalog === null) return;
    const activeElement = document.activeElement;
    pendingFocusRestore.current = activeElement instanceof HTMLElement && sectionRef.current?.contains(activeElement)
      ? activeElement
      : null;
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
  const importNativeSettings = (): void => {
    void save(signal => apiJson<ProjectHookCatalog>(`${path}/import`, {
      method: "POST",
      signal,
    }));
  };

  return (
    <section ref={sectionRef} className="th-project-automation-section" aria-labelledby="th-project-hooks" aria-busy={busy || catalog === null}>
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
          <ProjectHookEventGroups
            workspaceId={workspaceId}
            hooks={catalog.hooks}
            busy={busy}
            onChange={switchHook}
          />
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
        <div className="th-project-automation-native-actions">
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
          <button
            className="th-btn th-btn--ghost"
            type="button"
            disabled={busy || catalog === null}
            onClick={importNativeSettings}
          >
            {t("projects.hooks.importAction")}
          </button>
        </div>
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

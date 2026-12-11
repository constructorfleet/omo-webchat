import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useT } from "../../i18n";
import type { AuthUser } from "../auth/auth";
import { listWorkspaces } from "../workspace/workspace";
import type { Workspace } from "../workspace/workspace";
import type { NativeConfigKind } from "./nativeConfig";
import { docKey, useNativeConfigDocs } from "./useNativeConfigDocs";
import { kindLabelKey, NativeDocPanel } from "./NativeDocPanel";
import type { ScopeOption } from "./NativeDocPanel";
import "../../styles/native-config.css";

const NATIVE_KINDS: readonly NativeConfigKind[] = ["mcp", "lsp"];

function editableProject(workspace: Workspace): boolean {
  return workspace.role === "owner" || workspace.role === "editor";
}

export interface NativeConfigSectionProps {
  readonly active: boolean;
  readonly user: AuthUser;
  readonly onDirtyChange: (dirty: boolean) => void;
}

export function NativeConfigSection({ active, user, onDirtyChange }: NativeConfigSectionProps): ReactElement {
  const { t } = useT();
  const [kind, setKind] = useState<NativeConfigKind>("mcp");
  const [scope, setScope] = useState<string>("personal");
  const [projects, setProjects] = useState<readonly Workspace[] | null>(null);
  const [projectsError, setProjectsError] = useState(false);
  const { docs, dirty, load, changeDraft, save, reload, confirmDialog } = useNativeConfigDocs();
  const loadRef = useRef(load);
  loadRef.current = load;
  // One load per scope+kind for the section's life. Entries are keyed by that
  // same pair, so a response can never land on the wrong scope, and the ref
  // keeps a repeated activation from issuing a duplicate request.
  const loadedKeys = useRef<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setProjectsError(false);
    void (async () => {
      try {
        const rows = await listWorkspaces();
        if (!cancelled) setProjects(rows.filter(editableProject));
      } catch (failure) {
        if (cancelled || !(failure instanceof Error)) return;
        setProjectsError(true);
      }
    })();
    return () => { cancelled = true; };
  }, [active]);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const scopeOptions = useMemo<readonly ScopeOption[]>(() => {
    const projectScopes = (projects ?? [])
      .slice()
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((project): ScopeOption => ({
        key: `project:${project.id}`,
        scope: { kind: "project", wsId: project.id },
        tabId: `th-native-tab-project-${project.id}`,
        panelId: `th-native-panel-project-${project.id}`,
        label: project.name,
        roleLabel: project.role === "owner" ? t("nativeConfig.role.owner") : t("nativeConfig.role.editor"),
      }));
    const personal: ScopeOption = {
      key: "personal",
      scope: { kind: "personal" },
      tabId: "th-native-tab-personal",
      panelId: "th-native-panel-personal",
      label: t("nativeConfig.scope.personal"),
      roleLabel: t("nativeConfig.role.personal"),
    };
    const global: ScopeOption = {
      key: "global",
      scope: { kind: "global" },
      tabId: "th-native-tab-global",
      panelId: "th-native-panel-global",
      label: t("nativeConfig.scope.global"),
      roleLabel: t("nativeConfig.role.admin"),
    };
    return user.admin ? [personal, ...projectScopes, global] : [personal, ...projectScopes];
  }, [projects, t, user.admin]);

  useEffect(() => {
    if (!scopeOptions.some((option) => option.key === scope)) setScope("personal");
  }, [scopeOptions, scope]);

  useEffect(() => {
    if (!active) return;
    const target = scopeOptions.find((option) => option.key === scope);
    if (target === undefined) return;
    const key = docKey(scope, kind);
    if (loadedKeys.current.has(key)) return;
    loadedKeys.current = new Set([...loadedKeys.current, key]);
    void loadRef.current(key, target.scope, kind);
  }, [active, kind, scope, scopeOptions]);

  const retryProjects = (): void => {
    setProjects(null);
    setProjectsError(false);
  };

  return (
    <section className="th-admin-resource-group th-native-config" aria-labelledby="th-native-config-title">
      <h4 id="th-native-config-title">{t("nativeConfig.title")}</h4>
      <p className="th-admin-help">{t("nativeConfig.help")}</p>
      {projectsError ? (
        <div className="th-alert th-alert--error" role="alert">
          <span>{t("nativeConfig.projects.error")}</span>
          <button className="th-btn th-btn--ghost" type="button" onClick={retryProjects}>
            {t("resources.retry")}
          </button>
        </div>
      ) : null}
      <div className="th-native-config-controls">
        <div className="th-settings-seg" role="radiogroup" aria-label={t("nativeConfig.kind.label")}>
          {NATIVE_KINDS.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={kind === option}
              className={`th-settings-seg-btn${kind === option ? " th-settings-seg-btn--on" : ""}`}
              onClick={() => setKind(option)}
            >
              {t(kindLabelKey(option))}
            </button>
          ))}
        </div>
        <div className="th-native-tabs" role="tablist" aria-label={t("nativeConfig.scope.label")}>
          {scopeOptions.map((option) => (
            <button
              key={option.key}
              id={option.tabId}
              type="button"
              role="tab"
              className="th-native-tab"
              aria-selected={scope === option.key}
              aria-controls={option.panelId}
              tabIndex={scope === option.key ? 0 : -1}
              onClick={(event) => {
                setScope(option.key);
                event.currentTarget.scrollIntoView?.({ block: "nearest", inline: "nearest" });
              }}
            >
              <span>{option.label}</span>
              <span className="th-native-tab-role">{option.roleLabel}</span>
            </button>
          ))}
        </div>
      </div>
      {projects !== null && projects.length === 0 && !user.admin ? (
        <p className="th-admin-empty">{t("nativeConfig.noProjects")}</p>
      ) : null}
      {scopeOptions.map((option) => (
        <section
          key={option.key}
          id={option.panelId}
          role="tabpanel"
          aria-labelledby={option.tabId}
          hidden={option.key !== scope}
          className="th-native-panel"
        >
          {option.key === scope && active ? (
            <NativeDocPanel
              option={option}
              kind={kind}
              entry={docs[docKey(option.key, kind)]}
              t={t}
              load={load}
              changeDraft={changeDraft}
              save={save}
              reload={reload}
            />
          ) : null}
        </section>
      ))}
      {confirmDialog}
    </section>
  );
}

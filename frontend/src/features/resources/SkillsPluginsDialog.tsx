import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { LoadingStatus } from "../../components/LoadingStatus";
import { ModalDialog } from "../../components/ModalDialog";
import type { AuthUser } from "../auth/auth";
import { useT } from "../../i18n";
import type { Translate } from "../../i18n";
import { assertNever } from "../../lib/assertNever";
import type { ResourceScopePath } from "./resources";
import type { Team, TeamRole } from "../teams/teams";
import type { TeamsManagementState } from "../teams/useTeamsManagement";
import { ResourceScopePanel } from "./ResourceScopePanel";
import "../../styles/admin-console.css";
import "../../styles/resources.css";

interface ResourceScopeOption {
  readonly key: string;
  readonly path: ResourceScopePath;
  readonly panelId: string;
  readonly tabId: string;
  readonly label: string;
  readonly roleLabel: string;
  readonly canManage: boolean;
}

function teamRole(team: Team, userId: string): TeamRole | "owner" {
  if (team.ownerId === userId) return "owner";
  return team.members[userId] ?? "member";
}

function teamRoleLabel(role: TeamRole | "owner", t: Translate): string {
  switch (role) {
    case "owner":
      return t("resources.role.owner");
    case "manager":
      return t("resources.role.manager");
    case "member":
      return t("resources.role.member");
    default:
      return assertNever(role);
  }
}

export interface SkillsPluginsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly user: AuthUser;
  readonly teams: TeamsManagementState;
  readonly embedded?: boolean;
  readonly onDirtyChange?: (dirty: boolean) => void;
}

export function SkillsPluginsDialog({ open, onClose, user, teams, embedded = false, onDirtyChange }: SkillsPluginsDialogProps) {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const [selectedScope, setSelectedScope] = useState("user");
  const [dirtyScopes, setDirtyScopes] = useState<Readonly<Record<string, boolean>>>({});
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const titleId = "th-resources-title";

  const scopes = useMemo<readonly ResourceScopeOption[]>(() => {
    const teamScopes = [...teams.teams]
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((team) => {
        const role = teamRole(team, user.userId);
        const path: ResourceScopePath = `team:${team.id}`;
        return {
          key: path,
          path,
          panelId: `th-resources-panel-team-${team.id}`,
          tabId: `th-resources-tab-team-${team.id}`,
          label: team.name,
          roleLabel: teamRoleLabel(role, t),
          canManage: role === "owner" || role === "manager",
        };
      });
    return [
      {
        key: "user",
        path: "user",
        panelId: "th-resources-panel-user",
        tabId: "th-resources-tab-user",
        label: t("resources.scope.mine"),
        roleLabel: t("resources.role.personal"),
        canManage: true,
      },
      ...teamScopes,
      {
        key: "global",
        path: "global",
        panelId: "th-resources-panel-global",
        tabId: "th-resources-tab-global",
        label: t("resources.scope.global"),
        roleLabel: user.admin ? t("resources.role.admin") : t("resources.role.readOnly"),
        canManage: user.admin,
      },
    ];
  }, [teams.teams, t, user.admin, user.userId]);

  useEffect(() => {
    if (!scopes.some((scope) => scope.key === selectedScope)) setSelectedScope("user");
  }, [scopes, selectedScope]);

  useEffect(() => {
    onDirtyChange?.(Object.values(dirtyScopes).some(Boolean));
  }, [dirtyScopes, onDirtyChange]);

  const reportDirty = useCallback((scopeKey: string, dirty: boolean): void => {
    setDirtyScopes((current) => current[scopeKey] === dirty
      ? current
      : { ...current, [scopeKey]: dirty });
  }, []);

  const requestClose = async (): Promise<void> => {
    if (Object.values(dirtyScopes).some(Boolean)) {
      const accepted = await confirm({
        title: t("resources.discardTitle"),
        message: t("resources.discardMessage"),
        confirmLabel: t("resources.discardConfirm"),
        cancelLabel: t("common.cancel"),
      });
      if (!accepted) return;
    }
    setDirtyScopes({});
    onClose();
  };

  const focusScope = (index: number): void => {
    const nextIndex = (index + scopes.length) % scopes.length;
    const next = scopes[nextIndex];
    if (next === undefined) return;
    setSelectedScope(next.key);
    tabRefs.current[nextIndex]?.focus();
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        event.preventDefault();
        focusScope(index + 1);
        return;
      case "ArrowLeft":
      case "ArrowUp":
        event.preventDefault();
        focusScope(index - 1);
        return;
      case "Home":
        event.preventDefault();
        focusScope(0);
        return;
      case "End":
        event.preventDefault();
        focusScope(scopes.length - 1);
        return;
      default:
        return;
    }
  };

  const content = (
    <div className="th-resources">
      <header className={embedded ? "th-resources-header" : "th-resources-header th-dialog-header"}>
        {embedded ? null : <h2 id={titleId} className="th-dialog-title">{t("resources.title")}</h2>}
        <div className="th-resources-tabs" role="tablist" aria-label={t("resources.tabs.label")}>
              {scopes.map((scope, index) => (
                <button
                  key={scope.key}
                  ref={(element) => { tabRefs.current[index] = element; }}
                  id={scope.tabId}
                  className="th-resources-tab"
                  type="button"
                  role="tab"
                  aria-selected={selectedScope === scope.key}
                  aria-controls={scope.panelId}
                  tabIndex={selectedScope === scope.key ? 0 : -1}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                  onClick={() => setSelectedScope(scope.key)}
                >
                  <span>{scope.label}</span>
                  <span className="th-resources-role">{embedded && scope.key === "global" && !user.admin ? t("resources.role.readOnly") : scope.roleLabel}</span>
                </button>
              ))}
            </div>
          </header>
          <div className="th-resources-body th-dialog-scroll" aria-busy={teams.loading}>
            {teams.error !== null ? (
              <div className="th-alert th-alert--error" role="alert">
                <span>{teams.error}</span>
                <button className="th-btn th-btn--ghost" type="button" onClick={() => void teams.reload()}>
                  {t("teams.retry")}
                </button>
              </div>
            ) : null}
            {teams.loading && teams.teams.length === 0 ? (
              <LoadingStatus className="th-admin-status">{t("teams.loading")}</LoadingStatus>
            ) : null}
            {scopes.map((scope) => (
              <section
                key={scope.key}
                id={scope.panelId}
                role="tabpanel"
                aria-labelledby={scope.tabId}
                hidden={selectedScope !== scope.key}
                tabIndex={0}
              >
                <ResourceScopePanel
                  scope={scope.path}
                  scopeLabel={scope.label}
                  canManage={scope.canManage}
                  active={selectedScope === scope.key}
                  hideTools={embedded}
                  onDirtyChange={(dirty) => reportDirty(scope.key, dirty)}
                />
              </section>
            ))}
      </div>
    </div>
  );

  return (
    <>
      {embedded ? content : (
        <ModalDialog
          open={open}
          onClose={() => void requestClose()}
          labelledBy={titleId}
          id="th-resources-dialog"
          closeLabel={t("common.close")}
        >
          {content}
        </ModalDialog>
      )}
      {confirmDialog}
    </>
  );
}

import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { apiErrorCode } from "../../lib/api";
import { PresenceHero } from "../../components/PresenceHero";
import { LoadingStatus } from "../../components/LoadingStatus";
import { listLegacyWorkspaceSessions } from "../workspace/workspace";
import type { ChatMode, LegacyWorkspaceSession, Workspace, WorkspaceSession } from "../workspace/workspace";
import { PROJECT_PERMISSIONS } from "../workspace/projectPermissions";
import type { WorkspaceSessionPaging } from "../workspace/useWorkspaces";
import { sessionOpenAttemptKey, useSessionOpenAttempts } from "../workspace/useSessionOpenAttempts";

export interface SessionPickerProps {
  readonly workspaces: readonly Workspace[];
  readonly sessionLists: ReadonlyMap<string, readonly WorkspaceSession[]>;
  readonly sessionPages: ReadonlyMap<string, WorkspaceSessionPaging>;
  readonly onEnsureSessions: (wsId: string) => void;
  readonly onLoadMoreSessions: (wsId: string) => Promise<void>;
  readonly onOpenSession: (ws: Workspace, session: WorkspaceSession) => Promise<"opened" | "session-active">;
  readonly onContinueLegacy: (ws: Workspace, sessionId: string, name: string, mode: ChatMode) => Promise<void>;
  readonly onNewChat: (wsId: string) => void;
}

type LegacyError = "multiUserRequired" | "generic";

function legacyErrorKind(error: unknown): LegacyError {
  return apiErrorCode(error) === "requires_multi_user" ? "multiUserRequired" : "generic";
}

/** The sidebar's inventory and open pipeline, also used by narrow empty views. */
export function SessionPicker({ workspaces, sessionLists, sessionPages, onEnsureSessions, onLoadMoreSessions, onOpenSession, onContinueLegacy, onNewChat }: SessionPickerProps) {
  const { t } = useT();
  const [selectedWorkspace, setSelectedWorkspace] = useState("");
  const [legacySessions, setLegacySessions] = useState<readonly LegacyWorkspaceSession[]>([]);
  const [legacyVisible, setLegacyVisible] = useState(false);
  const [legacyLoading, setLegacyLoading] = useState(false);
  const [legacyError, setLegacyError] = useState<LegacyError | null>(null);
  const [continuing, setContinuing] = useState("");
  const [legacyRefresh, setLegacyRefresh] = useState(0);
  const workspace = workspaces.find(ws => ws.id === selectedWorkspace) ?? workspaces[0];
  const workspaceID = workspace?.id ?? "";
  const canForceOpen = workspace !== undefined && PROJECT_PERMISSIONS[workspace.role ?? "owner"].manageProject;
  const canCreateChat = workspace === undefined || PROJECT_PERMISSIONS[workspace.role ?? "owner"].createChat;
  const canContinueLegacy = workspace !== undefined && (workspace.role ?? "owner") === "owner";
  const paging = sessionPages.get(workspaceID);
  const rows = sessionLists.get(workspaceID) ?? [];
  const { attempts, open } = useSessionOpenAttempts(onOpenSession);
  useEffect(() => {
    if (workspaceID) onEnsureSessions(workspaceID);
  }, [workspaceID, onEnsureSessions]);
  useEffect(() => {
    if (!workspaceID || !canContinueLegacy || !legacyVisible) {
      setLegacySessions([]);
      setLegacyLoading(false);
      setLegacyError(null);
      return;
    }
    let current = true;
    setLegacySessions([]);
    setLegacyLoading(true);
    setLegacyError(null);
    void listLegacyWorkspaceSessions(workspaceID).then(items => {
      if (current) setLegacySessions(items);
    }).catch(error => {
      if (current) setLegacyError(legacyErrorKind(error));
    }).finally(() => {
      if (current) setLegacyLoading(false);
    });
    return () => { current = false; };
  }, [workspaceID, canContinueLegacy, legacyVisible, legacyRefresh]);

  const continueSession = async (sessionId: string, name: string, mode: ChatMode): Promise<void> => {
    if (!workspace) return;
    const key = `${sessionId}:${mode}`;
    setContinuing(key);
    setLegacyError(null);
    try {
      await onContinueLegacy(workspace, sessionId, name, mode);
    } catch (error) {
      setLegacyError(legacyErrorKind(error));
    } finally {
      setContinuing("");
    }
  };

  return (
    <div className="th-picker-pane">
      <PresenceHero greeting={t("empty.greeting")} hint={t(workspaces.length > 0 ? "empty.hintResume" : "empty.hintStart")} />
      <div className="th-picker-pane-title">{t("split.pickTitle")}</div>
      <select aria-label={t("split.pickWorkspace")} value={workspaceID} disabled={!workspace}
        onChange={event => setSelectedWorkspace(event.target.value)}>
        {workspaces.map(ws => <option key={ws.id} value={ws.id}>{ws.name}</option>)}
      </select>
      {paging?.loading && !paging.ready ? (
        <LoadingStatus className="th-picker-pane-empty">{t("split.pickLoading")}</LoadingStatus>
      ) : rows.length > 0 && workspace ? (
        <div className="th-picker-pane-list">
          {rows.map(entry => {
            const status = attempts.get(sessionOpenAttemptKey(workspaceID, entry.id));
            const label = `${workspace.name} / ${entry.name}`;
            const durableSessionID = entry.durableSessionID;
            return (
              <div key={entry.id}>
                <button type="button" className="th-picker-pane-item" title={label} aria-label={label}
                  disabled={entry.dangling || status === "opening" || status === "session-active"}
                  aria-busy={status === "opening" || undefined}
                  onClick={() => void open(workspace, entry)}>
                  <span className="th-picker-pane-name">{entry.name}</span>
                  {status === "opening" && <span>{t("sidebar.tm.opening")}</span>}
                  {entry.dangling && <span>{t("sidebar.tm.missingOriginal")}</span>}
                </button>
                {canContinueLegacy && entry.mode === undefined && durableSessionID && (
                  <div className="th-picker-legacy-actions">
                    <button type="button" className="th-btn th-btn--ghost"
                      disabled={continuing !== ""}
                      onClick={() => void continueSession(durableSessionID, entry.name, "isolated")}>
                      {t("split.continuePrivately")}
                    </button>
                    <button type="button" className="th-btn th-btn--ghost"
                      disabled={continuing !== ""}
                      onClick={() => void continueSession(durableSessionID, entry.name, "shared")}>
                      {t("split.continueShared")}
                    </button>
                  </div>
                )}
                {(status === "failed" || status === "session-active") && (
                  <div role="status">
                    {t(status === "failed" ? "sidebar.tm.openFailed" : "sidebar.tm.sessionActive")}
                    {status === "failed" || canForceOpen ? (
                      <button type="button" className={`th-btn th-btn--ghost ${status === "failed" ? "th-picker-retry-open" : "th-picker-force-open"}`}
                        onClick={() => void open(workspace, entry)}>
                        {t(status === "failed" ? "common.retry" : "sidebar.tm.forceOpen")}
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : <div className="th-picker-pane-empty">{t(workspace ? "split.pickEmptyFiltered" : "split.pickEmpty")}</div>}
      {canContinueLegacy && (
        <button type="button" className="th-btn th-btn--ghost th-picker-legacy-toggle"
          aria-expanded={legacyVisible} onClick={() => setLegacyVisible(value => !value)}>
          {t("split.legacySessions")}
        </button>
      )}
      {canContinueLegacy && legacyVisible && legacySessions.length > 0 && (
        <section className="th-picker-legacy-list">
          {legacySessions.map(entry => (
            <div className="th-picker-legacy-item" key={entry.id}>
              <span className="th-picker-pane-name">{entry.name}</span>
              <button type="button" className="th-btn th-btn--ghost"
                disabled={continuing !== ""}
                onClick={() => void continueSession(entry.id, entry.name, "isolated")}>
                {t("split.continuePrivately")}
              </button>
              <button type="button" className="th-btn th-btn--ghost"
                disabled={continuing !== ""}
                onClick={() => void continueSession(entry.id, entry.name, "shared")}>
                {t("split.continueShared")}
              </button>
            </div>
          ))}
        </section>
      )}
      {canContinueLegacy && legacyVisible && legacyLoading && <div role="status">{t("split.legacyLoading")}</div>}
      {legacyError !== null && (
        <div role="alert">
          {t(legacyError === "multiUserRequired" ? "split.legacyRequiresMultiUser" : "split.legacyError")}
          {legacyError === "generic" && canContinueLegacy && legacyVisible && (
            <button type="button" className="th-btn th-btn--ghost" onClick={() => setLegacyRefresh(value => value + 1)}>
              {t("common.retry")}
            </button>
          )}
        </div>
      )}
      {paging?.error && (
        <div role="alert">
          {t("split.pickError")}
          <button type="button" className="th-btn th-btn--ghost th-picker-page-retry"
            onClick={() => paging.ready ? void onLoadMoreSessions(workspaceID) : onEnsureSessions(workspaceID)}>{t("common.retry")}</button>
        </div>
      )}
      {paging?.hasMore && !paging.error && (
        <button type="button" className="th-btn th-btn--ghost th-picker-load-more" disabled={paging.loading}
          onClick={() => void onLoadMoreSessions(workspaceID)}>
          {t(paging.loading ? "sidebar.ws.moreLoading" : "sidebar.ws.more")}
        </button>
      )}
      {canCreateChat ? (
        <div className="th-picker-pane-create">
          <button type="button" className="th-btn th-btn--primary" disabled={!workspaceID}
            onClick={() => onNewChat(workspaceID)}>{t("split.pickNew")}</button>
        </div>
      ) : null}
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useT } from "../i18n";
import { SessionTree } from "./SessionTree";
import type { ToastKind } from "./SessionTree";
import { IconChevron, IconPlus } from "./icons";
import { SidebarAccessProvider, SidebarInviteButton } from "./SidebarAccess";
import { SidebarFooter } from "./SidebarFooter";
import { SidebarNavigation } from "./SidebarNavigation";
import { SidebarSessionFilter } from "./SidebarSessionFilter";
import type { AuthUser } from "../features/auth/auth";
import { LiveSessionList } from "../features/workspace/LiveSessionList";
import { useSessionOpenAttempts } from "../features/workspace/useSessionOpenAttempts";
import "../styles/sidebar-live.css";
import type { Terminal, Workspace, WorkspaceParticipant, WorkspaceSession } from "../features/workspace/workspace";
import type { WorkspaceSessionPaging } from "../features/workspace/useWorkspaces";
import { useMediaQuery } from "../lib/useMediaQuery";
import { useSidebarLiveState } from "../features/workspace/useSidebarLiveState";
import type { LiveRecencyShare } from "../features/workspace/useSidebarLiveState";
import { PROJECT_PERMISSIONS } from "../features/workspace/projectPermissions";
import { projectStatus } from "../features/workspace/workspace";
import {
  isSessionFilterActive,
  liveSummaryState,
  persistSessionFilter,
  readSessionFilter,
  sessionRowState,
  sessionVisible,
} from "../features/workspace/sessionFilter";
import type { SessionFilter } from "../features/workspace/sessionFilter";

export { MEMBERSHIP_MAX_RETRIES, MEMBERSHIP_RETRY_DELAY_MS } from "../features/workspace/useSidebarLiveState";
export type { LiveRecencyShare } from "../features/workspace/useSidebarLiveState";

export interface SidebarProps {
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
  readonly workspaces: readonly Workspace[];
  readonly activeTerminalId: string | null;
  readonly placedSessions: ReadonlySet<string>;
  readonly liveSessions: ReadonlySet<string>;
  readonly expanded: ReadonlySet<string>;
  readonly sessionLists: ReadonlyMap<string, readonly WorkspaceSession[]>;
  readonly sessionPages: ReadonlyMap<string, WorkspaceSessionPaging>;
  readonly onToggleExpanded: (wsId: string) => void;
  readonly onLoadMoreSessions: (wsId: string) => void;
  readonly onSelectTerminal: (ws: Workspace, tm: Terminal) => void;
  readonly onOpenSession: (ws: Workspace, session: WorkspaceSession) => Promise<"opened" | "session-active" | void>;
  readonly onAddWorkspace: () => void;
  readonly onAddTerminal: (ws: Workspace) => void;
  readonly onDeleteWorkspace: (ws: Workspace) => void;
  readonly onDeleteTerminal: (ws: Workspace, tm: Terminal) => void;
  readonly onTakeoverChat?: (ws: Workspace, tm: Terminal, owner: WorkspaceParticipant) => Promise<void>;
  readonly onRenameWorkspace: (ws: Workspace, name: string) => Promise<void>;
  readonly onRenameTerminal: (ws: Workspace, tm: Terminal, name: string) => Promise<void>;
  readonly onProjectAccessChange?: () => void;
  readonly onRetryProvisioning?: (ws: Workspace) => Promise<void>;
  readonly onOpenProjectFiles?: (ws: Workspace) => void;
  readonly authUser?: AuthUser | null;
  readonly onLogout: () => void;
  readonly notify: (msg: string, kind?: ToastKind) => void;
  /** Publishes the membership crawl's learned recency and live-owner
   * attribution to the shared owner (App), so every live surface orders from
   * the same source and the catalog scheduler refreshes the owning
   * workspaces. Fires whenever either map's content changes. */
  readonly onLiveRecencyChange?: (share: LiveRecencyShare) => void;
}

/** Viewport width below which the sidebar becomes a drawer. Keep in sync with the CSS @media queries. */
export const MOBILE_QUERY = "(max-width: 768px)";
export const SIDEBAR_DEFAULT_WIDTH = 264;
export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 480;
const SIDEBAR_KEY_STEP = 24;
const MAIN_MIN_WIDTH = 320;

function clampSidebarWidth(width: number): number {
  const viewportMax = Math.max(SIDEBAR_MIN_WIDTH, window.innerWidth - MAIN_MIN_WIDTH);
  return Math.min(SIDEBAR_MAX_WIDTH, viewportMax, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  workspaces,
  activeTerminalId,
  placedSessions,
  liveSessions,
  expanded,
  sessionLists,
  sessionPages,
  onToggleExpanded,
  onLoadMoreSessions,
  onSelectTerminal,
  onOpenSession,
  onAddWorkspace,
  onAddTerminal,
  onDeleteWorkspace,
  onDeleteTerminal,
  onTakeoverChat,
  onRenameWorkspace,
  onRenameTerminal,
  onProjectAccessChange,
  onRetryProvisioning,
  onOpenProjectFiles,
  authUser,
  onLogout,
  notify,
  onLiveRecencyChange,
}: SidebarProps) {
  const { t } = useT();
  const isMobile = useMediaQuery(MOBILE_QUERY);
  const showTreeActions = useMediaQuery("(hover: none)");
  const toolbarToggle = useRef<HTMLButtonElement>(null);
  const railToggle = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const transferToggleFocus = useRef(false);
  const [width, setWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const [search, setSearch] = useState("");
  const [sessionFilter, setSessionFilter] = useState(readSessionFilter);
  const changeSessionFilter = (filter: SessionFilter): void => {
    setSessionFilter(filter);
    persistSessionFilter(filter);
  };
  const searchRef = useRef<HTMLInputElement>(null);
  const newWorkspace = workspaces.find((workspace) => workspace.chats.some((chat) => chat.id === activeTerminalId))
    ?? workspaces.find((workspace) => !workspace.accessRemoved && projectStatus(workspace) === "ready" && PROJECT_PERMISSIONS[workspace.role ?? "owner"].createChat);
  const canCreate = newWorkspace !== undefined && !newWorkspace.accessRemoved && projectStatus(newWorkspace) === "ready" && PROJECT_PERMISSIONS[newWorkspace.role ?? "owner"].createChat;
  useEffect(() => {
    const onSearch = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !collapsed) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onSearch);
    return () => window.removeEventListener("keydown", onSearch);
  }, [collapsed]);
  useEffect(() => {
    const clampToViewport = (): void => {
      if (window.matchMedia(MOBILE_QUERY).matches) return;
      setWidth((current) => clampSidebarWidth(current));
    };
    window.addEventListener("resize", clampToViewport);
    return () => window.removeEventListener("resize", clampToViewport);
  }, []);
  const toggleCollapse = (event: React.MouseEvent<HTMLButtonElement>) => {
    transferToggleFocus.current = !isMobile && document.activeElement === event.currentTarget;
    onToggleCollapse();
  };
  useLayoutEffect(() => {
    if (!transferToggleFocus.current) return;
    (collapsed ? railToggle : toolbarToggle).current?.focus();
    transferToggleFocus.current = false;
  }, [collapsed]);
  const sessionOpen = useSessionOpenAttempts(onOpenSession);
  const {
    activeSessions,
    runningCounts,
    liveSummaries,
    totalRunningCount,
    aggregateSessionIds,
  } = useSidebarLiveState({
    workspaces,
    sessionLists,
    ...(onLiveRecencyChange ? { onLiveRecencyChange } : {}),
  });
  const visibleSummaries = liveSummaries.filter((summary) => sessionFilter[liveSummaryState(summary)]);
  const narrowing = search !== "" || isSessionFilterActive(sessionFilter);
  const query = search.toLocaleLowerCase();
  const visibleSessionLists = narrowing
    ? new Map([...sessionLists].map(([id, sessions]) => {
      const ws = workspaces.find((workspace) => workspace.id === id);
      return [id, sessions.filter((session) => session.name.toLocaleLowerCase().includes(query)
        && (ws === undefined || sessionVisible(
          sessionFilter,
          sessionRowState(ws, session, { liveSessions, runningCounts, activeSessions }),
          session.dangling === true,
        )))];
    }))
    : sessionLists;
  const unmatchedWorkspaces = new Set([...visibleSessionLists]
    .filter(([id, sessions]) => sessions.length === 0 && (sessionLists.get(id)?.length ?? 0) > 0)
    .map(([id]) => id));

  const hiddenMobileDrawer = isMobile && collapsed;
  const resize = (nextWidth: number): void => setWidth(clampSidebarWidth(nextWidth));
  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const sidebar = sidebarRef.current;
    if (sidebar === null) return;
    const left = sidebar.getBoundingClientRect().left;
    const move = (pointerEvent: PointerEvent): void => resize(pointerEvent.clientX - left);
    const stop = (): void => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", stop);
      document.removeEventListener("pointercancel", stop);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", stop);
    document.addEventListener("pointercancel", stop);
  };
  const onKeyResize = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      resize(width - SIDEBAR_KEY_STEP);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      resize(width + SIDEBAR_KEY_STEP);
    }
  };

  return (
    <SidebarAccessProvider
      user={authUser ?? null}
      {...(onProjectAccessChange ? { onProjectAccessChange } : {})}
    >
    <>
      {isMobile && !collapsed && (
        <button
          type="button"
          className="th-backdrop"
          aria-label={t("sidebar.collapse")}
          onClick={onToggleCollapse}
        />
      )}
      <aside
        ref={sidebarRef}
        id="th-sidebar-content"
        className={`th-sidebar${collapsed ? " th-sidebar--collapsed" : ""}`}
        style={isMobile ? undefined : ({ "--th-sidebar-w": `${width}px` } as CSSProperties)}
        aria-hidden={hiddenMobileDrawer || undefined}
        {...(hiddenMobileDrawer ? { inert: "" } : {})}
      >
        <div
          id="th-sidebar-inner"
          className="th-sidebar-inner"
          aria-hidden={collapsed || undefined}
          {...(collapsed ? { inert: "" } : {})}
        >
          <SidebarNavigation
            collapsed={collapsed}
            mobile={isMobile}
            toggleRef={toolbarToggle}
            onToggleCollapse={toggleCollapse}
          />

          <div className="th-sidebar-body">
            <div className="th-sidebar-start">
              <button type="button" className="th-btn th-sidebar-new" data-sidebar-new
                disabled={workspaces.length > 0 && !canCreate}
                onClick={() => { if (newWorkspace !== undefined && canCreate) onAddTerminal(newWorkspace); else if (workspaces.length === 0) onAddWorkspace(); }}>
                <IconPlus size={16} />{t("sidebar.newSession")}
              </button>
              <div className="th-sidebar-search-row">
                <input ref={searchRef} className="th-input th-sidebar-search" type="search" data-sidebar-search
                  aria-label={t("sidebar.searchSessions")} placeholder={t("sidebar.searchSessions")} value={search}
                  onChange={(event) => setSearch(event.target.value)} />
                <SidebarSessionFilter filter={sessionFilter} onChange={changeSessionFilter} />
              </div>
            </div>
            {visibleSummaries.length > 0 && (
              <div className="th-sidebar-live">
                <div className="th-sidebar-section-heading">
                  <h2 className="th-sidebar-section-label th-sidebar-live-label">{t("sidebar.sessions")}</h2>
                  {totalRunningCount > 0 && (
                    <span className="th-sidebar-live-count th-overview-card-running" aria-label={t("overview.runningAria", { n: totalRunningCount })}>
                      <span className="th-overview-card-running-dot" aria-hidden="true" />
                      {totalRunningCount}
                    </span>
                  )}
                </div>
                <LiveSessionList
                  summaries={visibleSummaries}
                  workspaces={workspaces}
                  sessionLists={sessionLists}
                  onSelect={onSelectTerminal}
                  onOpen={sessionOpen.open}
                  openAttempts={sessionOpen.attempts}
                  showLastLine={false}
                  listClassName="th-sidebar-live-list"
                />
              </div>
            )}
            <div className="th-sidebar-section-heading">
              <h2 className="th-sidebar-section-label">{t("sidebar.title")}</h2>
              <button
                type="button"
                className="th-btn-icon"
                title={t("sidebar.addWorkspace")}
                aria-label={t("sidebar.addWorkspace")}
                onClick={onAddWorkspace}
              >
                <IconPlus size={14} />
              </button>
            </div>
            {workspaces.length === 0 ? (
              <div className="th-sidebar-empty">
                <span className="th-sidebar-empty-title">{t("sidebar.empty")}</span>
                <span className="th-sidebar-empty-hint">{t("sidebar.emptyHint")}</span>
              </div>
            ) : (
              <SessionTree
                workspaces={workspaces}
                touchActions={showTreeActions}
                activeTerminalId={activeTerminalId}
                placedSessions={placedSessions}
                liveSessions={liveSessions}
                runningCounts={runningCounts}
                activeSessions={activeSessions}
                aggregateSessionIds={aggregateSessionIds}
                expanded={expanded}
                sessionLists={visibleSessionLists}
                unmatchedWorkspaces={unmatchedWorkspaces}
                liveSummaries={liveSummaries}
                sessionPages={sessionPages}
                onToggle={onToggleExpanded}
                onLoadMoreSessions={onLoadMoreSessions}
                onSelect={onSelectTerminal}
                onAddTerminal={onAddTerminal}
                onDeleteWorkspace={onDeleteWorkspace}
                onDeleteTerminal={onDeleteTerminal}
                {...(onTakeoverChat ? { onTakeoverChat } : {})}
                onRenameWorkspace={onRenameWorkspace}
                onRenameTerminal={onRenameTerminal}
                {...(onProjectAccessChange ? { onProjectAccessChange } : {})}
                {...(onRetryProvisioning ? { onRetryProvisioning } : {})}
                {...(onOpenProjectFiles ? { onOpenProjectFiles } : {})}
                {...(authUser !== undefined ? { authUser } : {})}
                notify={notify}
              />
            )}
          </div>

          <SidebarFooter user={authUser ?? null} onLogout={onLogout} runningChats={runningCounts.size} />
        </div>

        {collapsed && (
          <div className="th-sidebar-rail">
            <SidebarInviteButton />
            <button
              type="button"
              className="th-sidebar-toggle"
              ref={railToggle}
              title={t("sidebar.expand")}
              aria-label={t("sidebar.expand")}
              aria-expanded={!collapsed}
              aria-controls="th-sidebar-inner"
              onClick={toggleCollapse}
            >
              <IconChevron size={13} />
            </button>
          </div>
        )}
        {!isMobile && !collapsed && (
          <div
            className="th-sidebar-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label={t("sidebar.resize")}
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={width}
            tabIndex={0}
            onPointerDown={startResize}
            onKeyDown={onKeyResize}
            onDoubleClick={() => resize(SIDEBAR_DEFAULT_WIDTH)}
          />
        )}
      </aside>
    </>
    </SidebarAccessProvider>
  );
}

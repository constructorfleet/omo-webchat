// allow: SIZE_OK — App is the root coordinator for auth, workspace, and pane lifecycles.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { I18nContext } from "./i18n";
import { useAppConfig } from "./app-config";
import { useMediaQuery } from "./lib/useMediaQuery";
import { checkAuth, logout } from "./features/auth/auth";
import type { AuthUser } from "./features/auth/auth";
import { apiErrorCode, setUnauthorizedHandler } from "./lib/api";
import { LoginPage } from "./features/auth/LoginPage";
import { InviteRoute } from "./features/invites/InviteRoute";
import { MOBILE_QUERY, Sidebar } from "./components/Sidebar";
import type { LiveRecencyShare } from "./components/Sidebar";
import type { ToastKind } from "./components/SessionTree";
import { WorkspaceWizard } from "./features/workspace/WorkspaceWizard";
import { ProjectFilesDialog } from "./features/projectFiles/ProjectFilesDialog";
import { terminalAccess } from "./features/shell/shell";
import { ChatPane } from "./features/split/ChatPane";
import { connectChat } from "./lib/chatWs";
import { SplitView } from "./features/split/SplitView";
import type { SplitActions } from "./features/split/SplitView";
import { useLayout } from "./features/split/useLayout";
import { findLeaf } from "./features/split/paneTree";
import { createTerminal } from "./features/terminal/terminal";
import type {
  ChatMode,
  Terminal,
  Workspace,
  WorkspaceSession,
} from "./features/workspace/workspace";
import { continueLegacyWorkspaceSession } from "./features/workspace/workspace";
import { useLiveSessions } from "./features/workspace/useLiveSessions";
import { useWorkspaces } from "./features/workspace/useWorkspaces";
import { PROJECT_PERMISSIONS } from "./features/workspace/projectPermissions";
import { sessionOpenAttemptKey, useSessionOpenAttempts } from "./features/workspace/useSessionOpenAttempts";
import { useProviderDiscovery } from "./features/workspace/useProviderDiscovery";
import { useConfirm } from "./components/ConfirmDialog";
import { NewChatDialog } from "./components/NewChatDialog";
import { SessionPicker } from "./features/split/SessionPicker";
import { ChatEmptyState } from "./components/ChatEmptyState";
import { WaitingInputToast } from "./components/WaitingInputToast";
import { usePageHidden } from "./lib/browserNotifications";
import { SessionDraftProvider } from "./features/split/sessionDraft";
import { CopyIncludeProvider } from "./features/split/TranscriptCopyMenu";
import { useTranscriptLinkTarget, type TranscriptLinkTarget } from "./features/split/transcriptLink";
import { LiveSessionList } from "./features/workspace/LiveSessionList";
import { useLiveSessionSummaries } from "./features/workspace/useLiveSessionSummaries";
import { useMergedLiveSummaries } from "./features/workspace/liveBadgeStore";
import { compareLiveSessions, isLiveSessionListed } from "./features/workspace/liveSessionOrder";
import { resolveLiveSummaryTarget } from "./features/workspace/liveSummaryTarget";
import "./styles/home-live.css";

const SPLIT_QUERY = "(min-width: 1024px)";

const TOAST_DISMISS_MS = 2600;
const EMPTY_SESSION_IDS: ReadonlySet<string> = new Set();

function sameRecencyMap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, ms] of a) if (b.get(id) !== ms) return false;
  return true;
}

function sameOwnerSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

interface Toast {
  readonly id: number;
  readonly msg: string;
  readonly kind: ToastKind;
}

interface NewChatTarget {
  readonly wsId: string;
  readonly paneId?: string;
  readonly generation?: number;
}

export function App() {
  const i18n = useAppConfig();
  const { t } = i18n;

  const [authed, setAuthed] = useState<boolean | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.matchMedia(MOBILE_QUERY).matches,
  );
  const [toast, setToast] = useState<Toast | null>(null);
  const [hookNotice, setHookNotice] = useState("");
  const splitEnabled = useMediaQuery(SPLIT_QUERY);
  const [newChatTarget, setNewChatTarget] = useState<NewChatTarget | null>(null);
  const [newChatCreateError, setNewChatCreateError] = useState<string | null>(null);
  const [creatingNewChat, setCreatingNewChat] = useState(false);
  const { discovery: providerDiscovery, retry: retryProviders } = useProviderDiscovery(authed === true);

  const layout = useLayout(authed === true);
  const pageHidden = usePageHidden();

  const intentGeneration = useRef(0);
  const paneIntents = useRef(new Map<string, number>());
  const sessionIntents = useRef(new Map<string, number>());
  const toastId = useRef(0);
  const createChatInFlightRef = useRef(false);
  const notify = useCallback((msg: string, kind: ToastKind = "info") => {
    setToast({ id: ++toastId.current, msg, kind });
  }, []);
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const {
    workspaces, setWorkspaces, expanded, setExpanded, sessions,
    sessionLists, sessionPages, load, addCreatedSession, loadMoreSessions,
    ensureSessionsLoaded, setRecencyTargets, markSessionUsed, toggleExpanded, handleDeleteWorkspace,
    handleDeleteTerminal, handleTakeoverChat, handleRenameWorkspace, handleRetryProvisioning, handleRenameTerminal,
    handleChatName, requestDiscovery,
  } = useWorkspaces({ notify, t, layout, confirm, discoveryEnabled: authed === true });

  useEffect(() => {
    if (!authed) setHookNotice("");
  }, [authed]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Any 401 REST response or a confirmed-expired websocket upgrade flips the
  // app to the login page without a reload. Registered before the boot
  // checkAuth so the very first probe already routes through the handler.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthUser(null);
      setAuthed(false);
    });
    return () => setUnauthorizedHandler(undefined);
  }, []);

  useEffect(() => {
    void checkAuth().then((user) => {
      setAuthUser(user);
      setAuthed(user !== null);
      if (user !== null) void load();
    });
  }, [load]);

  const liveSessions = useLiveSessions(authed === true);

  // Event-driven discovery trigger. A live id no loaded workspace owns is
  // proof the catalog holds a row this tab has not merged yet (the push and
  // the catalog use the same chat id), so it requests one merge instead of
  // waiting for a poll. The dependency is the derived, sorted string of those
  // ids - never Set or array identity - so live-tick churn cannot refire, and
  // an id already requested is not requested again. An id that becomes owned
  // (or leaves the live set) is forgotten, so a later re-appearance - a chat
  // deleted and re-enrolled - requests again.
  const discoveryRequestedIdsRef = useRef<Set<string>>(new Set());
  const unownedLiveKey = useMemo(() => {
    const owned = new Set<string>();
    for (const workspace of workspaces) for (const chat of workspace.chats) owned.add(chat.id);
    return [...liveSessions].filter((id) => !owned.has(id)).sort().join("\n");
  }, [liveSessions, workspaces]);
  useEffect(() => {
    if (authed !== true) {
      discoveryRequestedIdsRef.current.clear();
      return;
    }
    const unowned = unownedLiveKey === "" ? [] : unownedLiveKey.split("\n");
    const current = new Set(unowned);
    for (const id of [...discoveryRequestedIdsRef.current]) {
      if (!current.has(id)) discoveryRequestedIdsRef.current.delete(id);
    }
    const fresh = unowned.filter((id) => !discoveryRequestedIdsRef.current.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) discoveryRequestedIdsRef.current.add(id);
    requestDiscovery();
  }, [authed, requestDiscovery, unownedLiveKey]);

  const handleLogin = (user: AuthUser): void => {
    setAuthUser(user);
    setAuthed(true);
    void load();
  };

  const handleLogout = async (): Promise<void> => {
    let redirect: string | undefined;
    try {
      redirect = await logout();
    } finally {
      setAuthUser(null);
      setAuthed(false);
      setWorkspaces([]);
      setExpanded(new Set());
      setNewChatTarget(null);
    }
    if (redirect !== undefined) window.location.assign(redirect);
  };

  // The session shown in the focused pane (drives single mode + sidebar highlight).
  const focusedLeaf = findLeaf(layout.root, layout.focusedPaneId);
  const focusedSessionId =
    focusedLeaf && focusedLeaf.kind === "leaf" ? focusedLeaf.sessionId : null;
  const activeSession = focusedSessionId !== null ? sessions.get(focusedSessionId) : undefined;
  const activeSessionWorkspace = activeSession === undefined
    ? undefined
    : workspaces.find((workspace) => workspace.id === activeSession.wsId);
  const defaultWorkspace = workspaces.find((workspace) =>
    PROJECT_PERMISSIONS[workspace.role ?? "owner"].createChat,
  ) ?? null;

  const captureTarget = (paneId = layout.focusedPaneId) => {
    const generation = ++intentGeneration.current;
    paneIntents.current.set(paneId, generation);
    return { paneId, generation };
  };
  const targetCurrent = (target: { readonly paneId: string; readonly generation: number }) =>
    layout.hasPane(target.paneId) && paneIntents.current.get(target.paneId) === target.generation;

  const selectTerminal = (ws: Workspace, tm: Terminal): void => {
    const target = captureTarget();
    sessionIntents.current.set(sessionOpenAttemptKey(ws.id, tm.id), target.generation);
    setExpanded((prev) => new Set(prev).add(ws.id));
    markSessionUsed(ws.id, tm.id);
    if (window.matchMedia(MOBILE_QUERY).matches) setSidebarCollapsed(true);
    layout.assignSession(target.paneId, tm.id);
  };

  const openSession = async (
    ws: Workspace,
    session: WorkspaceSession,
    paneId = layout.focusedPaneId,
  ): Promise<"opened" | "session-active"> => {
    const target = captureTarget(paneId);
    const sourceKey = sessionOpenAttemptKey(ws.id, session.id);
    sessionIntents.current.set(sourceKey, target.generation);
    layout.focusPane(target.paneId);
    // Every catalog row is already a stored chat identity after
    // auto-enrollment, even before ws.chats contains it: opening is a local
    // placement, never an adopt-and-register request.
    const tm = ws.chats.find((chat) => chat.id === session.id)
      ?? { id: session.id, name: session.name, provider: "omo" as const };
    setWorkspaces((prev) => prev.map((workspace) => workspace.id === ws.id
      ? { ...workspace, chats: workspace.chats.some((chat) => chat.id === tm.id) ? workspace.chats : [...workspace.chats, tm] }
      : workspace));
    const chatKey = sessionOpenAttemptKey(ws.id, tm.id);
    // Source intent protects concurrent opens before the canonical chat id
    // is known. Canonical intent also protects newer stored placement in
    // another pane; per-pane generations alone cannot prevent that move.
    const latestSessionIntent = Math.max(sessionIntents.current.get(sourceKey) ?? 0, sessionIntents.current.get(chatKey) ?? 0);
    if (targetCurrent(target) && latestSessionIntent <= target.generation) {
      sessionIntents.current.set(chatKey, target.generation);
      setExpanded((prev) => new Set(prev).add(ws.id));
      markSessionUsed(ws.id, tm.id);
      layout.assignSession(target.paneId, tm.id, false);
      if (window.matchMedia(MOBILE_QUERY).matches) setSidebarCollapsed(true);
    }
    return "opened";
  };

  // The home empty state lists every live session - idle ones included, so
  // main-only work (active flag) appears here exactly as in the sidebar -
  // derived from the same shared poller and WS-override store, so this
  // consumer adds no network traffic. Cards activate through the same
  // select/open path the picker uses.
  const homePollSummaries = useLiveSessionSummaries(authed === true);
  const homeLiveSummaries = useMergedLiveSummaries(homePollSummaries);
  // Recency comes from the already-loaded catalog rows, raised by whatever
  // the sidebar's membership crawl learned and published; no extra fetch.
  // The sidebar's membership crawl publishes what it learned beyond the
  // loaded pages (recency, live-owner workspaces) through this callback; the
  // recency-target effect below feeds it to the catalog scheduler in
  // useWorkspaces, which owns the single periodic cadence.
  const [liveShare, setLiveShare] = useState<LiveRecencyShare | null>(null);
  const liveShareRef = useRef<LiveRecencyShare | null>(null);
  const handleLiveRecencyChange = useCallback((share: LiveRecencyShare): void => {
    const previous = liveShareRef.current;
    if (previous !== null
      && sameRecencyMap(previous.recencyMs, share.recencyMs)
      && sameOwnerSet(previous.ownerWsIds, share.ownerWsIds)) return;
    liveShareRef.current = share;
    setLiveShare(share);
  }, []);
  const homeRecencyMs = useMemo(() => {
    const recency = new Map<string, number>();
    for (const listed of sessionLists.values()) {
      for (const session of listed) {
        recency.set(session.id, Math.max(recency.get(session.id) ?? 0, session.recencyMs));
      }
    }
    for (const [id, recencyMs] of liveShare?.recencyMs ?? []) {
      recency.set(id, Math.max(recency.get(id) ?? 0, recencyMs));
    }
    return recency;
  }, [sessionLists, liveShare]);
  // Cards render only for summaries with an open target: a stored chat, or a
  // loaded session row. UUID-keyed rows no stored chat or loaded row owns
  // would render a button that cannot open anything, so they are dropped.
  const homeListedSummaries = useMemo(
    () => homeLiveSummaries.filter((summary) => isLiveSessionListed(summary)
      && resolveLiveSummaryTarget(summary, workspaces, sessionLists) !== null),
    [homeLiveSummaries, workspaces, sessionLists],
  );
  const homeOrderedSummaries = useMemo(
    () => [...homeListedSummaries].sort((a, b) => compareLiveSessions(a, b, homeRecencyMs)),
    [homeListedSummaries, homeRecencyMs],
  );
  const homeRunningCount = useMemo(
    () => homeOrderedSummaries.reduce((total, summary) => total + summary.runningCount, 0),
    [homeOrderedSummaries],
  );
  const homeSessionOpen = useSessionOpenAttempts(openSession);
  const waitingSummaries = useMemo(
    () => homeOrderedSummaries.filter((summary) => summary.waitingForInput === true),
    [homeOrderedSummaries],
  );
  // A session counts as being looked at when a visible pane shows it. A
  // hidden tab looks at nothing, so the background notification can fire.
  const viewedSessions = useMemo(() => {
    if (pageHidden) return EMPTY_SESSION_IDS;
    const ids = new Set(layout.placed);
    if (focusedSessionId !== null) ids.add(focusedSessionId);
    return ids;
  }, [focusedSessionId, layout.placed, pageHidden]);
  const answerWaitingSession = (sessionId: string): void => {
    const summary = homeOrderedSummaries.find((candidate) => candidate.id === sessionId);
    if (summary === undefined) return;
    const target = resolveLiveSummaryTarget(summary, workspaces, sessionLists);
    if (target === null) return;
    if (target.kind === "chat") selectTerminal(target.workspace, target.terminal);
    else void openSession(target.workspace, target.session);
  };

  // A transcript link names its chat: once the persisted layout is back and
  // the chat's project is known, focus the pane showing it or open it.
  const linkTarget = useTranscriptLinkTarget();
  const openedLinkRef = useRef<TranscriptLinkTarget | null>(null);
  useEffect(() => {
    const linked = linkTarget?.thread;
    if (authed !== true || !layout.restored || linked === undefined || openedLinkRef.current === linkTarget) return;
    if (layout.focusSession(linked.chatId)) {
      openedLinkRef.current = linkTarget;
      return;
    }
    const ws = workspaces.find((workspace) => workspace.id === linked.wsId);
    if (ws === undefined) return;
    openedLinkRef.current = linkTarget;
    const name = ws.chats.find((chat) => chat.id === linked.chatId)?.name ?? linked.chatId;
    void openSession(ws, { id: linked.chatId, name, source: "stored", recencyMs: 0 });
  });

  // Recency freshness: neither surface owns a timer. The sidebar publishes
  // the workspaces that own live sessions (resolved through its membership
  // crawl, catalog rows and chat lists), and the catalog scheduler in
  // useWorkspaces owns the single periodic cadence for exactly those
  // workspaces. Until the first publication arrives there is nothing to arm.
  // Tracks whether this effect has registered recency targets, so the
  // authentication-ended branch below clears exactly what it registered.
  const recencyRegisteredRef = useRef(false);
  useEffect(() => {
    if (authed !== true) {
      // Authentication ended (logout or the unauthorized handler): the hook
      // stays mounted on the login page, so explicitly clear the registered
      // targets - an empty list disarms the scheduler's cadence.
      if (recencyRegisteredRef.current) {
        recencyRegisteredRef.current = false;
        setRecencyTargets([]);
      }
      return;
    }
    if (liveShare === null) return;
    recencyRegisteredRef.current = true;
    setRecencyTargets([...liveShare.ownerWsIds]);
  }, [authed, liveShare, setRecencyTargets]);

  // The same live-session block the mobile empty state shows, offered to
  // SplitView so wide-layout empty panes render it above their session
  // picker instead of dropping the cards. Nothing renders when no session
  // is live.
  const homeRunningSessions = homeOrderedSummaries.length > 0 ? (
    <div className="th-home-live">
      <div className="th-home-live-label">
        {t("sidebar.sessions")}
        {homeRunningCount > 0 && (
          <span className="th-home-live-count" aria-label={t("overview.runningAria", { n: homeRunningCount })}>{homeRunningCount}</span>
        )}
      </div>
      <LiveSessionList
        summaries={homeOrderedSummaries}
        workspaces={workspaces}
        sessionLists={sessionLists}
        onSelect={selectTerminal}
        onOpen={homeSessionOpen.open}
        openAttempts={homeSessionOpen.attempts}
        showLastLine
        listClassName="th-home-live-list"
      />
    </div>
  ) : undefined;

  const createOmoChat = useCallback(async (target: NewChatTarget, mode: "isolated" | "shared"): Promise<void> => {
    if (createChatInFlightRef.current) return;
    createChatInFlightRef.current = true;
    setCreatingNewChat(true);
    setNewChatCreateError(null);
    try {
      const { hookMessages, failedHooks, ...tm } = await createTerminal(target.wsId, "", "omo", mode);
      setNewChatTarget(null);
      setWorkspaces((prev) =>
        prev.map((workspace) =>
          workspace.id === target.wsId
            ? { ...workspace, chats: [...workspace.chats, tm] }
            : workspace,
        ),
      );
      addCreatedSession(target.wsId, tm);
      setExpanded((prev) => new Set(prev).add(target.wsId));
      if (target.paneId) {
        // A pane may close while the request is pending; the chat remains in the sidebar.
        if (layout.hasPane(target.paneId) && paneIntents.current.get(target.paneId) === target.generation) {
          layout.assignSession(target.paneId, tm.id, false);
          markSessionUsed(target.wsId, tm.id);
        }
      } else {
        layout.assignSession(layout.focusedPaneId, tm.id);
        markSessionUsed(target.wsId, tm.id);
      }
      if (failedHooks?.length || hookMessages?.length) {
        const title = failedHooks?.length
          ? t("toast.sessionHookFailed", { hooks: failedHooks.map(id => t(`projects.hooks.${id}`)).join(", ") })
          : t("toast.terminalAdded");
        const details = hookMessages?.map(({ id, message }) => `${t(`projects.hooks.${id}`)}\n${message}`) ?? [];
        setToast(null);
        setHookNotice([title, ...details].join("\n\n"));
      } else {
        setHookNotice("");
        notify(t("toast.terminalAdded"), "success");
      }
    } catch (error) {
      if (error instanceof Error) {
        const code = apiErrorCode(error);
        if (code === "requires_multi_user" || code === "shared_actor_required") {
          setNewChatCreateError("newChat.requiresMultiUser");
          return;
        }
        const provisioning = code === "project_provisioning";
        setNewChatCreateError("newChat.createFailed");
        notify(t(provisioning ? "toast.projectProvisioning" : "toast.error"), "error");
        if (provisioning) requestDiscovery();
        return;
      }
      throw error;
    } finally {
      createChatInFlightRef.current = false;
      setCreatingNewChat(false);
    }
  }, [addCreatedSession, layout, markSessionUsed, notify, requestDiscovery, setExpanded, setWorkspaces, t]);

  const [projectFilesId, setProjectFilesId] = useState<string | null>(null);
  const openProjectFiles = useCallback((workspace: Workspace): void => setProjectFilesId(workspace.id), []);
  const openProjectFilesById = useCallback((wsId: string): void => setProjectFilesId(wsId), []);
  const projectFilesWorkspace = projectFilesId === null
    ? undefined
    : workspaces.find((workspace) => workspace.id === projectFilesId);

  const requestNewChat = useCallback((target: NewChatTarget): void => {
    if (createChatInFlightRef.current) return;
    const captured = { ...target, ...captureTarget(target.paneId) };
    setNewChatCreateError(null);
    setNewChatTarget(captured);
  }, [layout.focusedPaneId]);

  const createTerminalInPane = useCallback((paneId: string, wsId: string) => {
    requestNewChat({ paneId, wsId });
  }, [requestNewChat]);

  const continueLegacyInPane = async (
    paneId: string,
    ws: Workspace,
    sessionId: string,
    name: string,
    mode: ChatMode,
  ): Promise<void> => {
    const target = captureTarget(paneId);
    layout.focusPane(paneId);
    const tm = await continueLegacyWorkspaceSession(ws.id, sessionId, name, mode);
    setWorkspaces(prev => prev.map(workspace => {
      if (workspace.id !== ws.id) return workspace;
      const chats = workspace.chats.some(chat => chat.id === tm.id)
        ? workspace.chats.map(chat => chat.id === tm.id ? { ...chat, ...tm } : chat)
        : [...workspace.chats, tm];
      return { ...workspace, chats };
    }));
    addCreatedSession(ws.id, tm);
    setExpanded(prev => new Set(prev).add(ws.id));
    if (targetCurrent(target)) {
      layout.assignSession(paneId, tm.id, false);
      markSessionUsed(ws.id, tm.id);
    }
    notify(t("toast.terminalAdded"), "success");
  };

  const openNewChat = useCallback(() => {
    if (defaultWorkspace) requestNewChat({ wsId: defaultWorkspace.id });
  }, [defaultWorkspace, requestNewChat]);

  const splitActions: SplitActions = {
    onFocusPane: layout.focusPane,
    onOpenSession: (paneId, ws, session) => openSession(ws, session, paneId),
    onContinueLegacy: continueLegacyInPane,
    onLoadMoreSessions: loadMoreSessions,
    onCreateTerminal: createTerminalInPane,
    onSplit: layout.split,
    onClosePane: layout.closePane,
    onRatioChange: layout.changeRatio,
    onOpenSidebar: () => setSidebarCollapsed(false),
    notify,
  };
  const invitePath = /^\/invite\/([^/]+)$/.exec(window.location.pathname);
  const inviteToken = invitePath === null ? null : decodeURIComponent(invitePath[1] ?? "");

  return (
    <I18nContext.Provider value={i18n}>
      {inviteToken !== null ? (
        <InviteRoute
          token={inviteToken}
          authReady={authed !== null}
          user={authed === true ? authUser : null}
          onLogin={handleLogin}
        />
      ) : null}
      {inviteToken === null && authed === false && (
        <LoginPage onLogin={handleLogin} />
      )}
      {inviteToken === null && authed === true && (
        <SessionDraftProvider sessions={sessions}>
        <CopyIncludeProvider>
        <div className="th-app">
          <Sidebar
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
            workspaces={workspaces}
            activeTerminalId={focusedSessionId}
            liveSessions={liveSessions}
            expanded={expanded}
            sessionLists={sessionLists}
            sessionPages={sessionPages}
            onToggleExpanded={toggleExpanded}
            onLoadMoreSessions={loadMoreSessions}
            onSelectTerminal={selectTerminal}
            onOpenSession={openSession}
            onAddWorkspace={() => setWizardOpen(true)}
            onAddTerminal={(ws) => requestNewChat({ wsId: ws.id })}
            onDeleteWorkspace={(ws) => void handleDeleteWorkspace(ws)}
            onDeleteTerminal={(ws, tm) => void handleDeleteTerminal(ws, tm)}
            onTakeoverChat={handleTakeoverChat}
            onRenameWorkspace={handleRenameWorkspace}
            onRenameTerminal={handleRenameTerminal}
            onRetryProvisioning={handleRetryProvisioning}
            onOpenProjectFiles={openProjectFiles}
            onProjectAccessChange={() => void load()}
            authUser={authUser}
            onLogout={() => void handleLogout()}
            notify={notify}
            onLiveRecencyChange={handleLiveRecencyChange}
          />
          <main className="th-main">
            <WaitingInputToast
              waiting={waitingSummaries}
              viewing={viewedSessions}
              onAnswer={answerWaitingSession}
            />
            {!toast && hookNotice && (
              <div className="th-toast th-hook-notice">
                <div role="status" tabIndex={0}>{hookNotice}</div>
                <button type="button" className="th-btn" onClick={() => setHookNotice("")}>{t("common.close")}</button>
              </div>
            )}
            {toast && (
              <div key={toast.id} className={`th-toast th-toast--${toast.kind}`} role="status">
                {toast.msg}
              </div>
            )}
            {splitEnabled ? (
              <SplitView
                node={layout.root}
                authUser={authUser}
                workspaces={workspaces}
                placed={layout.placed}
                sessions={sessions}
                sessionLists={sessionLists}
                sessionPages={sessionPages}
                onEnsureSessions={ensureSessionsLoaded}
                focusedPaneId={layout.focusedPaneId}
                splitEnabled={splitEnabled}
                actions={splitActions}
                onChatName={handleChatName}
                runningSessions={homeRunningSessions}
                onOpenProjectFiles={openProjectFilesById}
              />
            ) : activeSession ? (
              <ChatPane
                key={activeSession.id}
                chatSession={activeSession}
                {...(activeSessionWorkspace?.participants !== undefined
                  ? { participants: activeSessionWorkspace.participants }
                  : {})}
                authUser={authUser}
                focused
                splitEnabled={false}
                onFocus={() => undefined}
                onSplit={() => undefined}
                onClose={() => activeSession && layout.unplaceSession(activeSession.id)}
                onOpenSidebar={() => setSidebarCollapsed(false)}
                sidebarExpanded={!sidebarCollapsed}
                onNewChat={() => requestNewChat({ paneId: layout.focusedPaneId, wsId: activeSession.wsId })}
                connect={connectChat}
                notify={notify}
                onOpenProjectFiles={openProjectFilesById}
                onChatName={(name) => handleChatName(activeSession.wsId, activeSession.id, name)}
              />
            ) : (
              <ChatEmptyState
                mobile={window.matchMedia(MOBILE_QUERY).matches}
                sidebarExpanded={!sidebarCollapsed}
                workspaces={workspaces}
                onOpenSidebar={() => setSidebarCollapsed(false)}
                onNewWorkspace={() => setWizardOpen(true)}
                onNewChat={openNewChat}
                runningSessions={homeRunningSessions}
                sessionPicker={workspaces.length > 0 ? (
                  <SessionPicker workspaces={workspaces} sessionLists={sessionLists} sessionPages={sessionPages}
                    onEnsureSessions={ensureSessionsLoaded} onLoadMoreSessions={loadMoreSessions}
                    onOpenSession={openSession}
                    onContinueLegacy={(ws, sessionId, name, mode) => continueLegacyInPane(layout.focusedPaneId, ws, sessionId, name, mode)}
                    onNewChat={wsId => requestNewChat({ wsId })} />
                ) : undefined}
              />
            )}
          </main>
          <NewChatDialog
            open={newChatTarget !== null}
            providerDiscovery={providerDiscovery}
            authMode={authUser?.mode ?? "password"}
            creating={creatingNewChat}
            createErrorKey={newChatCreateError}
            onRetryProviders={retryProviders}
            onClose={() => {
              if (creatingNewChat) return;
              setNewChatTarget(null);
              setNewChatCreateError(null);
            }}
            onCreate={mode => {
              if (newChatTarget !== null) void createOmoChat(newChatTarget, mode);
            }}
          />
          {projectFilesWorkspace ? (
            <ProjectFilesDialog
              workspace={projectFilesWorkspace}
              readOnly={!PROJECT_PERMISSIONS[projectFilesWorkspace.role ?? "owner"].writeFiles}
              terminal={terminalAccess(authUser, PROJECT_PERMISSIONS[projectFilesWorkspace.role ?? "owner"].writeFiles)}
              onClose={() => setProjectFilesId(null)}
              notify={notify}
            />
          ) : null}
          <WorkspaceWizard
            open={wizardOpen}
            canClone={authUser?.mode === "multi-user"}
            onClose={() => setWizardOpen(false)}
            onCreated={(ws) => {
              setWorkspaces((prev) => [...prev, ws]);
              setExpanded((prev) => new Set(prev).add(ws.id));
              notify(t("toast.workspaceAdded"), "success");
            }}
          />
        </div>
        </CopyIncludeProvider>
        </SessionDraftProvider>
      )}
      {confirmDialog}
    </I18nContext.Provider>
  );
}

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useT } from "../i18n";
import {
  IconAlert,
  IconArrowUp,
  IconChatPlus,
  IconEdit,
  IconFileTree,
  IconFolder,
  IconFolderOpen,
  IconMore,
  IconRefresh,
  IconSettings,
  IconShare,
  IconTerminal,
  IconTrash,
  IconWrench,
} from "./icons";
import { projectStatus } from "../features/workspace/workspace";
import type { Terminal, Workspace, WorkspaceParticipant, WorkspaceSession } from "../features/workspace/workspace";
import { canDeleteChat, PROJECT_PERMISSIONS } from "../features/workspace/projectPermissions";
import type { WorkspaceSessionPaging } from "../features/workspace/useWorkspaces";
import { WorkspaceStorage } from "../features/workspace/WorkspaceStorage";
import type { AuthUser } from "../features/auth/auth";
import { ModalDialog } from "./ModalDialog";
import { ProjectShareDialog } from "./ProjectShareDialog";
import { OmoConfigDialog } from "../features/omoConfig/OmoConfigDialog";
import { ProjectToolingDialog } from "../features/nativeConfig/ProjectToolingDialog";
import type { LiveSessionSummary } from "../features/workspace/useLiveSessionSummaries";
import { parseTaskUpdated } from "../features/split/activityParseTask";
import { agoText, agentTimeMs } from "../features/split/activityShelfModel";
import { SESSION_FILTER_LABEL, sessionRowState } from "../features/workspace/sessionFilter";

export type ToastKind = "info" | "success" | "error";

export interface SessionTreeProps {
  readonly liveSummaries?: readonly LiveSessionSummary[];
  readonly workspaces: readonly Workspace[];
  readonly touchActions?: boolean;
  readonly activeTerminalId: string | null;
  readonly liveSessions: ReadonlySet<string>;
  /** Exact child-agent counts, never including main-session work. */
  readonly runningCounts?: ReadonlyMap<string, number> | undefined;
  readonly activeSessions?: ReadonlySet<string> | undefined;
  readonly aggregateSessionIds?: ReadonlyMap<string, ReadonlySet<string>> | undefined;
  readonly expanded: ReadonlySet<string>;
  readonly sessionLists: ReadonlyMap<string, readonly WorkspaceSession[]>;
  /** Workspaces whose sessions the sidebar search or filter hid entirely. */
  readonly unmatchedWorkspaces?: ReadonlySet<string>;
  readonly sessionPages: ReadonlyMap<string, WorkspaceSessionPaging>;
  readonly onToggle: (wsId: string) => void;
  readonly onLoadMoreSessions: (wsId: string) => void;
  readonly onSelect: (ws: Workspace, tm: Terminal) => void;
  readonly onAddTerminal: (ws: Workspace) => void;
  readonly onDeleteWorkspace: (ws: Workspace) => void;
  readonly onDeleteTerminal: (ws: Workspace, tm: Terminal) => void;
  readonly onTakeoverChat?: (ws: Workspace, tm: Terminal, owner: WorkspaceParticipant) => Promise<void>;
  readonly onRenameWorkspace: (ws: Workspace, name: string) => Promise<void>;
  readonly onRenameTerminal: (ws: Workspace, tm: Terminal, name: string) => Promise<void>;
  readonly onProjectAccessChange?: () => void;
  /** Restarts failed project setup; owner only. */
  readonly onRetryProvisioning?: (ws: Workspace) => Promise<void>;
  /** Hides the Files action when absent. */
  readonly onOpenProjectFiles?: (ws: Workspace) => void;
  readonly authUser?: AuthUser | null;
  readonly notify: (msg: string, kind?: ToastKind) => void;
}

interface RenameTarget {
  readonly kind: "workspace" | "terminal";
  readonly wsId: string;
  readonly tmId: string;
}

interface SelectionIndicatorState {
  /** Session the indicator last tracked, placed or hidden. */
  key: string | null;
  /** Last applied geometry; null while hidden so the next placement jumps. */
  box: string | null;
}

const INDICATOR_VISIBLE = "th-tree-indicator--visible";
const INDICATOR_INSTANT = "th-tree-indicator--instant";

const roundPx = (value: number): number => Math.round(value * 100) / 100;

/** Moves the tree's single selection indicator onto the active row. Only a
 * selection change between two visible rows travels (CSS transform
 * transition, retargeted mid-flight); first placement and layout-only moves
 * jump, and a hidden or collapsed active row hides the indicator. */
function placeSelectionIndicator(
  tree: HTMLElement,
  indicator: HTMLElement,
  key: string | null,
  state: SelectionIndicatorState,
): void {
  const row = tree.querySelector<HTMLElement>(".th-tree-node--active");
  if (row === null || row.closest(".th-tree-children--closed") !== null) {
    indicator.classList.remove(INDICATOR_VISIBLE);
    state.key = key;
    state.box = null;
    return;
  }
  const origin = tree.getBoundingClientRect();
  const bounds = row.getBoundingClientRect();
  const left = roundPx(bounds.left - origin.left);
  const top = roundPx(bounds.top - origin.top);
  const width = roundPx(bounds.width);
  const height = roundPx(bounds.height);
  const box = `${left},${top},${width},${height}`;
  if (state.key === key && state.box === box) return;
  const travel = state.box !== null && state.key !== key;
  if (!travel) indicator.classList.add(INDICATOR_INSTANT);
  indicator.style.left = `${left}px`;
  indicator.style.width = `${width}px`;
  indicator.style.height = `${height}px`;
  indicator.style.transform = `translateY(${top}px)`;
  indicator.classList.add(INDICATOR_VISIBLE);
  if (!travel) {
    // Flush the jump while transitions are off, then restore them.
    void indicator.offsetHeight;
    indicator.classList.remove(INDICATOR_INSTANT);
  }
  state.key = key;
  state.box = box;
}

export function SessionTree({
  liveSummaries = [],
  workspaces,
  touchActions = false,
  activeTerminalId,
  liveSessions,
  runningCounts,
  activeSessions,
  aggregateSessionIds,
  expanded,
  sessionLists,
  unmatchedWorkspaces,
  sessionPages,
  onToggle,
  onLoadMoreSessions,
  onSelect,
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
  notify,
}: SessionTreeProps) {
  const { t } = useT();
  const takeoverOwner = authUser?.mode === "multi-user"
    ? { id: authUser.userId, name: authUser.displayName }
    : null;
  const [rename, setRename] = useState<RenameTarget | null>(null);
  const [shareWorkspaceId, setShareWorkspaceId] = useState<string | null>(null);
  const shareWorkspace = workspaces.find((workspace) => workspace.id === shareWorkspaceId) ?? null;
  const [storageWorkspaceId, setStorageWorkspaceId] = useState<string | null>(null);
  const storageWorkspace = workspaces.find((workspace) => workspace.id === storageWorkspaceId) ?? null;
  const [omoConfigWorkspaceId, setOmoConfigWorkspaceId] = useState<string | null>(null);
  const [toolingWorkspaceId, setToolingWorkspaceId] = useState<string | null>(null);
  const omoConfigWorkspace = workspaces.find((workspace) => workspace.id === omoConfigWorkspaceId) ?? null;
  const toolingWorkspace = workspaces.find((workspace) => workspace.id === toolingWorkspaceId) ?? null;
  // Keep project actions in one keyboard-operable menu while the chat action
  // remains visible in the workspace row.
  const [overflowFor, setOverflowFor] = useState<string | null>(null);
  const overflowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const renameTriggerRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (overflowFor === null) return;
    const popup = document.getElementById(`th-tree-overflow-${overflowFor}`);
    popup?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (event: PointerEvent) => {
      // Outside press closes without touching focus: the press lands where
      // the user aimed it, never on the trigger.
      if (event.target instanceof Element && event.target.closest(".th-tree-actions--overflow, .th-tree-overflow-sheet")) return;
      setOverflowFor(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
        const items = Array.from(popup?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
        if (items.length === 0) return;
        event.preventDefault();
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0
          : event.key === "End" ? items.length - 1
            : (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
        items[next]?.focus();
        return;
      }
      if (event.key !== "Escape") return;
      // Dismissed from inside the popup, the focused action button is about
      // to unmount; move focus to the surviving trigger first so Escape
      // never leaves focus on the body. Escape on the trigger itself keeps
      // focus there without help.
      const active = document.activeElement;
      const focusInPopup = active instanceof Element && active.closest(".th-tree-overflow") !== null;
      setOverflowFor(null);
      if (focusInPopup) overflowTriggerRef.current?.focus();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [overflowFor]);
  const treeRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const indicatorState = useRef<SelectionIndicatorState>({ key: null, box: null });
  const activeKeyRef = useRef(activeTerminalId);

  // Any render can move, reveal, or hide the active row.
  useLayoutEffect(() => {
    activeKeyRef.current = activeTerminalId;
    const tree = treeRef.current;
    const indicator = indicatorRef.current;
    if (tree && indicator) placeSelectionIndicator(tree, indicator, activeTerminalId, indicatorState.current);
  });

  // Type-size changes and font swaps resize rows without a render.
  useEffect(() => {
    const tree = treeRef.current;
    const indicator = indicatorRef.current;
    if (!tree || !indicator || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      placeSelectionIndicator(tree, indicator, activeKeyRef.current, indicatorState.current);
    });
    observer.observe(tree);
    return () => observer.disconnect();
  }, []);

  const commitRename = (target: RenameTarget, value: string): void => {
    const name = value.trim();
    const trigger = renameTriggerRef.current;
    renameTriggerRef.current = null;
    if (name.length === 0 && trigger) {
      // Rename is inline, not a modal: follow modalStack's trigger ->
      // focused composer -> main focus-return policy before removing input.
      const canFocus = (element: HTMLElement | null): element is HTMLElement => {
        if (!element?.isConnected || element.matches(":disabled") || element.closest("[inert]")) return false;
        for (let node: HTMLElement | null = element; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (node.hidden || style.display === "none" || style.visibility !== "visible") return false;
        }
        return true;
      };
      if (canFocus(trigger)) trigger.focus();
      if (document.activeElement !== trigger) {
        const composer = document.querySelector<HTMLTextAreaElement>(".th-pane--focused .th-chat-input textarea");
        if (canFocus(composer)) composer.focus();
        if (document.activeElement !== composer) {
          const main = document.querySelector<HTMLElement>("main.th-main");
          if (canFocus(main)) {
            if (!main.hasAttribute("tabindex")) main.tabIndex = -1;
            main.focus();
          }
        }
      }
    }
    setRename(null);
    if (name.length === 0) return;
    const ws = workspaces.find((w) => w.id === target.wsId);
    if (!ws) return;
    if (target.kind === "workspace") {
      if (name === ws.name) return;
      onRenameWorkspace(ws, name).catch(() => notify(t("toast.error"), "error"));
    } else {
      const item = (sessionLists.get(ws.id) ?? []).find(
        (session) => session.id === target.tmId && session.dangling !== true,
      );
      const tm = ws.chats.find((x) => x.id === target.tmId) ?? (item
        ? { id: item.id, name: item.name, provider: "omo" as const }
        : undefined);
      if (!tm || name === tm.name) return;
      onRenameTerminal(ws, tm, name).catch(() => notify(t("toast.error"), "error"));
    }
  };

  return (
    <div
      ref={treeRef}
      className={`th-tree${touchActions ? " th-tree--touch" : ""}`}
      role="navigation"
      aria-label={t("sidebar.title")}
    >
      <span ref={indicatorRef} className="th-tree-indicator" aria-hidden="true" />
      {workspaces.map((ws) => {
        const role = ws.role ?? "owner";
        const permissions = ws.accessRemoved ? PROJECT_PERMISSIONS.follower : PROJECT_PERMISSIONS[role];
        const compactActions = window.innerWidth <= 768;
        const isOpen = expanded.has(ws.id);
        const paging = sessionPages.get(ws.id);
        const mergedSessionIds = new Set(ws.chats.map((chat) => chat.id));
        for (const session of sessionLists.get(ws.id) ?? []) mergedSessionIds.add(session.id);
        for (const id of aggregateSessionIds?.get(ws.id) ?? []) mergedSessionIds.add(id);
        const workspaceRunning = Array.from(mergedSessionIds).reduce((total, id) => total + (runningCounts?.get(id) ?? 0), 0);
        const workspaceMainRunning = Array.from(mergedSessionIds).some((id) => activeSessions?.has(id));
        const renamingWs =
          permissions.manageProject && rename && rename.kind === "workspace" && rename.wsId === ws.id ? rename : null;
        const nameTail = ws.name.match(/\s\S{1,4}$/u)?.[0] ?? Array.from(ws.name).slice(-5).join("");
        const nameHead = ws.name.slice(0, ws.name.length - nameTail.length);
        const status = projectStatus(ws);
        const statusId = status === "ready" ? undefined : `th-project-status-${ws.id}`;
        const failureText = ws.provisioningError?.trim()
          ? t("sidebar.ws.provisioningFailed", { error: ws.provisioningError.trim() })
          : t("sidebar.ws.provisioningFailedBlocked");
        const newSessionBlocked = status === "provisioning"
          ? t("sidebar.ws.provisioningBlocked")
          : status === "failed" ? t("sidebar.ws.provisioningFailedBlocked") : null;
        const canOpenFiles = onOpenProjectFiles !== undefined && !ws.accessRemoved
          && (permissions.readFiles || ws.followersCanReadFiles === true);
        const canRetrySetup = status === "failed" && permissions.manageProject && onRetryProvisioning !== undefined;
        const hasMenuActions = canOpenFiles || permissions.manageProject || permissions.writeFiles || canRetrySetup;
        const hasRowActions = permissions.createChat || canOpenFiles || hasMenuActions;
        const closeOverflow = (): void => {
          overflowTriggerRef.current?.focus();
          setOverflowFor(null);
        };
        const startNewSession = (): void => {
          if (newSessionBlocked === null) onAddTerminal(ws);
        };
        // Secondary project actions share the overflow menu on every pointer.
        const primaryOverflowActions = (
          <>
            {canOpenFiles ? (
              <button
                type="button"
                className="th-tree-overflow-item"
                role="menuitem"
                onClick={() => {
                  closeOverflow();
                  onOpenProjectFiles?.(ws);
                }}
              >
                <IconFileTree size={13} />
                {t("sidebar.ws.files")}
              </button>
            ) : null}
            {permissions.manageProject ? (
              <button
                type="button"
                className="th-tree-overflow-item"
                role="menuitem"
                onClick={() => {
                  setOverflowFor(null);
                  setShareWorkspaceId(ws.id);
                }}
              >
                <IconShare size={13} />
                {t("sidebar.ws.share")}
              </button>
            ) : null}
            {permissions.manageProject ? (
              <button
                type="button"
                className="th-tree-overflow-item"
                role="menuitem"
                aria-haspopup="dialog"
                aria-controls="th-workspace-storage-dialog"
                onClick={() => {
                  closeOverflow();
                  setStorageWorkspaceId(ws.id);
                }}
              >
                <IconFolder size={13} />
                {t("sidebar.ws.storage")}
              </button>
            ) : null}
          </>
        );
        const overflowActions = (
          <>
            {canRetrySetup ? (
              <button
                type="button"
                className="th-tree-overflow-item"
                role="menuitem"
                onClick={() => {
                  closeOverflow();
                  void onRetryProvisioning?.(ws);
                }}
              >
                <IconRefresh size={13} />
                {t("sidebar.ws.retrySetup")}
              </button>
            ) : null}
            {permissions.manageProject ? (
              <button
                type="button"
                className="th-tree-overflow-item"
                role="menuitem"
                onClick={() => {
                  renameTriggerRef.current = overflowTriggerRef.current;
                  setOverflowFor(null);
                  setRename({ kind: "workspace", wsId: ws.id, tmId: "" });
                }}
              >
                <IconEdit size={13} />
                {t("sidebar.ws.rename")}
              </button>
            ) : null}
            {permissions.writeFiles ? (
              <button
                type="button"
                className="th-tree-overflow-item"
                role="menuitem"
                aria-haspopup="dialog"
                aria-controls="th-omo-config-dialog"
                onClick={() => {
                  setOverflowFor(null);
                  setOmoConfigWorkspaceId(ws.id);
                }}
              >
                <IconSettings size={13} />
                {t("omoConfig.projectMenu")}
              </button>
            ) : null}
            {permissions.writeFiles ? (
              <button
                type="button"
                className="th-tree-overflow-item"
                role="menuitem"
                aria-haspopup="dialog"
                aria-controls="th-project-tooling-dialog"
                onClick={() => {
                  setOverflowFor(null);
                  setToolingWorkspaceId(ws.id);
                }}
              >
                <IconWrench size={13} />
                {t("sidebar.ws.tooling")}
              </button>
            ) : null}
            {permissions.manageProject ? (
              <button
                type="button"
                className="th-tree-overflow-item th-tree-overflow-item--danger"
                role="menuitem"
                onClick={() => {
                  closeOverflow();
                  onDeleteWorkspace(ws);
                }}
              >
                <IconTrash size={13} />
                {t("sidebar.ws.delete")}
              </button>
            ) : null}
          </>
        );
        const overflowTrigger = (
          <button
            type="button"
            className="th-btn-icon"
            title={t("sidebar.ws.moreActions")}
            aria-label={t("sidebar.ws.moreActions")}
            aria-haspopup="menu"
            aria-expanded={overflowFor === ws.id}
            aria-controls={`th-tree-overflow-${ws.id}`}
            onClick={(event) => {
              overflowTriggerRef.current = event.currentTarget;
              setOverflowFor((open) => (open === ws.id ? null : ws.id));
            }}
          >
            <IconMore size={14} />
          </button>
        );
        const overflowPopup = (actions: ReactNode) => (overflowFor !== ws.id ? null : compactActions && touchActions ? (
          <ModalDialog
            open
            id={`th-tree-overflow-${ws.id}`}
            onClose={() => setOverflowFor(null)}
            labelledBy={`th-tree-overflow-title-${ws.id}`}
            closeLabel={t("common.close")}
            initialFocusSelector=".th-tree-overflow-item"
            variant="sheet"
          >
            <h2 id={`th-tree-overflow-title-${ws.id}`} className="th-dialog-title th-dialog-header">
              {t("sidebar.ws.moreActions")}
            </h2>
            <div
              role="menu"
              aria-label={t("sidebar.ws.moreActions")}
              className="th-tree-overflow th-tree-overflow-sheet th-dialog-scroll"
            >
              {actions}
            </div>
          </ModalDialog>
        ) : (
          <span
            id={`th-tree-overflow-${ws.id}`}
            role="menu"
            aria-label={t("sidebar.ws.moreActions")}
            className="th-tree-overflow"
          >
            {actions}
          </span>
        ));
        return (
          <div key={ws.id} className="th-tree-workspace">
            <div className="th-tree-node">
              {renamingWs ? (
                <>
                  <button
                    type="button"
                    className="th-tree-chevron th-tree-icon"
                    aria-label={isOpen ? t("sidebar.collapse") : t("sidebar.expand")}
                    aria-expanded={isOpen}
                    onClick={() => onToggle(ws.id)}
                  >
                    {isOpen ? <IconFolderOpen size={14} /> : <IconFolder size={14} />}
                  </button>
                  <RenameInput initial={ws.name} onCommit={(v) => commitRename(renamingWs, v)} />
                </>
              ) : (
                <button
                  type="button"
                  className="th-tree-label th-tree-chevron th-tree-activation th-tree-workspace-activation"
                  style={{ textAlign: "start" }}
                  title={ws.path}
                  aria-label={ws.name}
                  aria-describedby={statusId === undefined ? `th-project-role-${ws.id}` : `th-project-role-${ws.id} ${statusId}`}
                  aria-expanded={isOpen}
                  onClick={() => onToggle(ws.id)}
                >
                  <span className="th-tree-icon" aria-hidden="true">
                    {isOpen ? <IconFolderOpen size={14} /> : <IconFolder size={14} />}
                  </span>
                  <span className="th-tree-label-text" aria-hidden="true">
                    <span className="th-tree-label-head">{nameHead}</span>
                    <span className="th-tree-label-tail">{nameTail}</span>
                  </span>
                  <span id={`th-project-role-${ws.id}`} className="th-project-role">
                    {t(ws.accessRemoved ? "projects.role.removed" : `projects.role.${role}`)}
                  </span>
                </button>
              )}
              {status === "provisioning" ? (
                <span
                  id={statusId}
                  className="th-project-status th-project-status--provisioning"
                  role="img"
                  aria-label={t("sidebar.ws.provisioning")}
                  title={t("sidebar.ws.provisioning")}
                >
                  <span className="th-project-status-spinner" aria-hidden="true" />
                </span>
              ) : status === "failed" ? (
                <span
                  id={statusId}
                  className="th-project-status th-project-status--failed"
                  role="img"
                  aria-label={failureText}
                  title={failureText}
                >
                  <IconAlert size={13} />
                </span>
              ) : null}
              {hasRowActions && (touchActions ? (
                <span className="th-tree-actions th-tree-actions--overflow">
                  {permissions.createChat ? (
                    <button
                      type="button"
                      className="th-btn-icon"
                      title={newSessionBlocked ?? t("sidebar.ws.addTerminal")}
                      aria-label={t("sidebar.ws.addTerminal")}
                      aria-disabled={newSessionBlocked !== null || undefined}
                      {...(statusId !== undefined ? { "aria-describedby": statusId } : {})}
                      onClick={startNewSession}
                    >
                      <IconChatPlus size={13} />
                    </button>
                  ) : null}
                  {hasMenuActions ? overflowTrigger : null}
                  {hasMenuActions ? overflowPopup(<>{primaryOverflowActions}{overflowActions}</>) : null}
                </span>
              ) : (
                <span className="th-tree-actions th-tree-actions--overflow">
                  {permissions.createChat ? (
                    <button
                      type="button"
                      className="th-btn-icon"
                      title={newSessionBlocked ?? t("sidebar.ws.addTerminal")}
                      aria-label={t("sidebar.ws.addTerminal")}
                      aria-disabled={newSessionBlocked !== null || undefined}
                      {...(statusId !== undefined ? { "aria-describedby": statusId } : {})}
                      onClick={startNewSession}
                    >
                      <IconChatPlus size={13} />
                    </button>
                  ) : null}
                  {hasMenuActions ? overflowTrigger : null}
                  {hasMenuActions ? overflowPopup(<>{primaryOverflowActions}{overflowActions}</>) : null}
                </span>
              ))}
              <span className="th-tree-count-slot">
                <span className={`th-tree-count${workspaceRunning > 0 || workspaceMainRunning ? " th-tree-count--running" : ""}`}>
                  {mergedSessionIds.size}
                </span>
                {workspaceRunning > 0 || workspaceMainRunning ? (
                  <RunningChip
                    className="th-tree-running th-tree-running--workspace"
                    count={workspaceRunning}
                    countLabelKey="sidebar.ws.runningAgents"
                    mainRunning={workspaceMainRunning}
                  />
                ) : null}
              </span>
            </div>

            <fieldset className={`th-tree-children${isOpen ? "" : " th-tree-children--closed"}`}>
              {(sessionLists.get(ws.id) ?? []).map((item) => {
                const listed = ws.chats.find((chat) => chat.id === item.id);
                // v2 union: the sessions REST also lists cursorstore-only chats
                // the legacy workspace chat list does not carry. They are real
                // chats — activate them through the same select flow instead of
                // rendering a dead row. Dangling identities stay inert.
                const tm = listed ?? (item.dangling !== true
                  ? { id: item.id, name: item.name, provider: "omo" as const }
                  : undefined);
                const rowDisabled = tm === undefined;
                const canRenameChat = permissions.renameChat;
                const canDeleteThisChat = tm !== undefined && canDeleteChat(role, tm.canDelete === true);
                const canTakeOverChat = takeoverOwner !== null && ws.role === "owner" && !ws.accessRemoved
                  && tm !== undefined && tm.engineOwner !== takeoverOwner.id && onTakeoverChat !== undefined;
                const active = tm !== undefined && item.id === activeTerminalId;
                // Live comes from both feeds: the webchat live-sessions
                // subscription and the server's rpc-watch flag on the row
                // itself, which also covers daemon sessions webchat never
                // attached to.
                const live = tm !== undefined && (liveSessions.has(item.id) || item.live === true);
                const renamingTm = permissions.renameChat && tm !== undefined && rename?.kind === "terminal" && rename.tmId === item.id
                  ? rename
                  : null;
                const runningInfo = runningCounts?.get(item.id);
                const running = runningInfo ?? 0;
                const mainRunning = activeSessions?.has(item.id) === true;
                const state = sessionRowState(ws, item, { liveSessions, runningCounts, activeSessions });
                const displayName = item.name.trim() !== "" ? item.name : t("sidebar.tm.untitled", { id: item.id.slice(0, 8) });
                const dangling = item.dangling === true;
                const danglingHint = dangling
                  ? t("sidebar.tm.missingOriginalHint", { name: displayName })
                  : undefined;
                const title = danglingHint ?? (live ? t("sidebar.tm.liveProcess") : undefined);
                const summary = liveSummaries.find((candidate) => candidate.id === item.id);
                const waiting = summary?.waitingForInput === true;
                const agentRows = parseTaskUpdated(summary?.task)?.tasks.filter((task) => task.status === "running") ?? [];
                return (
                  <Fragment key={`${item.source}:${item.id}`}>
                  <div
                    className={`th-tree-node th-tree-session${active ? " th-tree-node--active" : ""}${waiting ? " th-tree-node--waiting" : ""}${rowDisabled ? " th-tree-node--disabled" : ""}`}
                  >
                    <span className="th-tree-icon">
                      <IconTerminal size={13} />
                      {live && <span className="th-tree-live" aria-hidden="true" />}
                    </span>
                    {renamingTm && tm ? (
                      <RenameInput initial={tm.name} onCommit={(v) => commitRename(renamingTm, v)} />
                    ) : (
                      <button
                        type="button"
                        className="th-tree-activation"
                        title={title}
                        aria-current={active ? "true" : undefined}
                        disabled={rowDisabled}
                        onClick={() => {
                          if (tm !== undefined) onSelect(ws, tm);
                        }}
                      >
                        <span className="th-tree-label">{displayName}</span>
                        <span className={`th-tree-session-meta${running > 0 || mainRunning ? " th-tree-session-meta--running" : ""}`}>
                          <IconTerminal size={12} />
                          {t(SESSION_FILTER_LABEL[state])}
                          {item.recencyMs > 0 && <time dateTime={new Date(item.recencyMs).toISOString()}>{agoText(Date.now() - item.recencyMs)}</time>}
                        </span>
                        {dangling ? (
                          <span className="th-tree-source" aria-hidden="true">{t("sidebar.tm.missingOriginal")}</span>
                        ) : null}
                      </button>
                    )}
                    {tm && (canRenameChat || canDeleteThisChat || canTakeOverChat) ? (
                      <details className="th-tree-actions th-tree-session-actions" open={!touchActions}>
                        <summary className="th-btn-icon" aria-label={t("sidebar.sessionActions")}><IconMore size={14} /></summary>
                        {canTakeOverChat ? (
                          <button
                            type="button"
                            className="th-btn-icon"
                            title={t("sidebar.tm.takeover")}
                            aria-label={t("sidebar.tm.takeover")}
                            onClick={() => {
                              if (takeoverOwner !== null) void onTakeoverChat(ws, tm, takeoverOwner);
                            }}
                          >
                            <IconArrowUp size={12} />
                          </button>
                        ) : null}
                        {canRenameChat ? (
                          <button
                            type="button"
                            className="th-btn-icon"
                            title={t("sidebar.tm.rename")}
                            onClick={() => setRename({ kind: "terminal", wsId: ws.id, tmId: tm.id })}
                          >
                            <IconEdit size={12} />
                          </button>
                        ) : null}
                        {canDeleteThisChat ? (
                          <button
                            type="button"
                            className="th-btn-icon th-btn-icon--danger"
                            title={t("sidebar.tm.delete")}
                            onClick={() => onDeleteTerminal(ws, tm)}
                          >
                            <IconTrash size={12} />
                          </button>
                        ) : null}
                      </details>
                    ) : null}
                    {waiting && (
                      <span
                        className="th-tree-waiting"
                        role="img"
                        aria-label={t("sidebar.tm.waitingForInput")}
                        title={t("sidebar.tm.waitingForInput")}
                      >
                        <IconAlert size={12} />
                      </span>
                    )}
                    {/* Same trailing-edge rule as the workspace row: actions
                        left of the running chip. */}
                    {(running > 0 || mainRunning) && (
                      <RunningChip
                        className="th-tree-running"
                        count={running}
                        countLabelKey="sidebar.tm.runningAgents"
                        mainRunning={mainRunning}
                      />
                    )}
                  </div>
                  {agentRows.map((task) => <div key={task.taskId} className="th-tree-agent" data-sidebar-agent={task.taskId}>
                    <span className="th-tree-running-dot" aria-hidden="true" />
                    <span className="th-tree-agent-name">{task.agentType ?? task.category ?? task.name}</span>
                    <span className="th-tree-agent-task">{task.taskSummary ?? task.name}</span>
                    {agentTimeMs(task) !== null && <span>{agoText(Date.now() - (agentTimeMs(task) ?? Date.now()))}</span>}
                  </div>)}
                  </Fragment>
                );
              })}
              {unmatchedWorkspaces?.has(ws.id) ? (
                <p className="th-tree-empty">{t("sidebar.filter.noMatch")}</p>
              ) : null}
              {paging?.hasMore ? (
                <button
                  type="button"
                  className="th-tree-more"
                  disabled={paging.loading}
                  aria-busy={paging.loading || undefined}
                  onClick={() => onLoadMoreSessions(ws.id)}
                >
                  {paging.loading ? t("sidebar.ws.moreLoading") : t("sidebar.ws.more")}
                </button>
              ) : null}
            </fieldset>
          </div>
        );
      })}
      <ProjectShareDialog
        workspace={shareWorkspace}
        onClose={() => setShareWorkspaceId(null)}
        {...(onProjectAccessChange ? { onAccessChange: onProjectAccessChange } : {})}
      />
      <OmoConfigDialog
        scope={omoConfigWorkspace === null
          ? null
          : { kind: "project", workspaceId: omoConfigWorkspace.id, name: omoConfigWorkspace.name }}
        onClose={() => setOmoConfigWorkspaceId(null)}
      />
      <ProjectToolingDialog
        workspace={toolingWorkspace}
        onClose={() => setToolingWorkspaceId(null)}
      />
      <WorkspaceStorage
        workspace={storageWorkspace}
        onClose={() => setStorageWorkspaceId(null)}
      />
    </div>
  );
}

interface RunningChipProps {
  readonly className: string;
  /** Exact child-agent count; the chip falls back to the main-running label at 0. */
  readonly count: number;
  readonly countLabelKey: string;
  readonly mainRunning: boolean;
}

function RunningChip({ className, count, countLabelKey, mainRunning }: RunningChipProps) {
  const { t } = useT();
  return (
    <span
      className={`${className}${count > 0 ? " th-tree-running--count" : ""}`}
      role="img"
      aria-label={count > 0 ? t(countLabelKey, { n: count }) : t("sidebar.tm.mainRunning")}
      title={mainRunning ? t("sidebar.tm.mainRunning") : undefined}
    >
      <span className="th-tree-running-dot" aria-hidden="true" />
      {count > 0 ? count : null}
    </span>
  );
}

interface RenameInputProps {
  readonly initial: string;
  readonly onCommit: (value: string) => void;
}

function RenameInput({ initial, onCommit }: RenameInputProps) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => inputRef.current?.focus(), []);

  const commit = (v: string): void => {
    if (done.current) return;
    done.current = true;
    onCommit(v);
  };

  return (
    <input
      ref={inputRef}
      className="th-input th-tree-rename"
      value={value}
      onClick={(ev) => ev.stopPropagation()}
      onChange={(ev) => setValue(ev.target.value)}
      onKeyDown={(ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") commit(value);
        else if (ev.key === "Escape") commit("");
      }}
      onBlur={() => commit(value)}
    />
  );
}

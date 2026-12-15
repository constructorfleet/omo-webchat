import type { LiveSessionSummary } from "./useLiveSessionSummaries";
import type { Workspace, WorkspaceSession } from "./workspace";

/** The session states the sidebar can determine. Running: main-session work
 * or child agents. Idle: a live session with no running work. Offline: a
 * stored session with no live process. There is no "completed" state: no
 * field distinguishes a finished session from an idle one. */
export type SessionState = "running" | "idle" | "offline";

/** Which sessions the sidebar shows. `missingOriginal` hides dangling rows
 * (the original chat is gone) on top of their state. */
export interface SessionFilter {
  readonly running: boolean;
  readonly idle: boolean;
  readonly offline: boolean;
  readonly missingOriginal: boolean;
}

export type SessionFilterKey = keyof SessionFilter;

export const SESSION_FILTER_KEYS: readonly SessionFilterKey[] = ["running", "idle", "offline", "missingOriginal"];

export const SHOW_ALL_SESSIONS: SessionFilter = { running: true, idle: true, offline: true, missingOriginal: true };

export const SESSION_FILTER_LABEL: Readonly<Record<SessionFilterKey, string>> = {
  running: "sidebar.stateRunning",
  idle: "sidebar.stateIdle",
  offline: "sidebar.stateOffline",
  missingOriginal: "sidebar.tm.missingOriginal",
};

export interface SessionStateSources {
  readonly liveSessions: ReadonlySet<string>;
  readonly runningCounts?: ReadonlyMap<string, number> | undefined;
  readonly activeSessions?: ReadonlySet<string> | undefined;
}

/** A tree row's state. A dangling row that the workspace does not list has
 * nothing to attach to, so it is never live. */
export function sessionRowState(ws: Workspace, item: WorkspaceSession, sources: SessionStateSources): SessionState {
  if ((sources.runningCounts?.get(item.id) ?? 0) > 0 || sources.activeSessions?.has(item.id) === true) return "running";
  const openable = item.dangling !== true || ws.chats.some((chat) => chat.id === item.id);
  return openable && (sources.liveSessions.has(item.id) || item.live === true) ? "idle" : "offline";
}

export function liveSummaryState(summary: LiveSessionSummary): SessionState {
  return summary.runningCount > 0 || summary.active === true ? "running" : "idle";
}

export function sessionVisible(filter: SessionFilter, state: SessionState, dangling: boolean): boolean {
  return filter[state] && (!dangling || filter.missingOriginal);
}

export function isSessionFilterActive(filter: SessionFilter): boolean {
  return SESSION_FILTER_KEYS.some((key) => !filter[key]);
}

const SESSION_FILTER_STORAGE_KEY = "th-session-filter";

export function readSessionFilter(): SessionFilter {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(SESSION_FILTER_STORAGE_KEY) ?? "null");
    if (typeof stored !== "object" || stored === null) return SHOW_ALL_SESSIONS;
    const record = stored as Readonly<Record<string, unknown>>;
    const read = (key: SessionFilterKey): boolean => record[key] !== false;
    return { running: read("running"), idle: read("idle"), offline: read("offline"), missingOriginal: read("missingOriginal") };
  } catch (error) {
    if (error instanceof Error) return SHOW_ALL_SESSIONS;
    throw error;
  }
}

export function persistSessionFilter(filter: SessionFilter): void {
  try {
    window.localStorage.setItem(SESSION_FILTER_STORAGE_KEY, JSON.stringify(filter));
  } catch (error) {
    if (error instanceof Error) {
      // Private modes may throw; the choice simply will not persist.
      return;
    }
    throw error;
  }
}

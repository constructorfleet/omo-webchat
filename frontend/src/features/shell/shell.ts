import type { AuthUser } from "../auth/auth";

export const HOME_TERMINAL_PATH = "/api/me/terminal";

export type TerminalAccess = "none" | "user" | "root";

export function projectTerminalPath(workspaceId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/terminal`;
}

/**
 * Mirrors the server, which enforces it: the launch context picks the
 * account. Settings > General and a project shell run as the authenticated
 * user's own OS account, even for admins; the break-glass local admin has no
 * account, so it gets no user-facing shell and root belongs to the admin
 * console only. Outside multi-user mode every shell runs as the server
 * account, so only admins get one. A project shell also needs write access
 * to the project.
 */
export function terminalAccess(user: AuthUser | null, canWrite = true): TerminalAccess {
  if (!user || !canWrite) return "none";
  if (user.mode === "multi-user") return user.userId === "local" ? "none" : "user";
  return user.admin ? "user" : "none";
}

import type { AuthUser } from "../auth/auth";

export const HOME_TERMINAL_PATH = "/api/me/terminal";

export type TerminalAccess = "none" | "user" | "root";

export function projectTerminalPath(workspaceId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/terminal`;
}

/**
 * Mirrors the server, which enforces it: in multi-user mode admins get a root
 * shell and other accounts a shell as themselves; outside it every shell runs
 * as the server account, so only admins get one. A project shell also needs
 * write access to the project.
 */
export function terminalAccess(user: AuthUser | null, canWrite = true): TerminalAccess {
  if (!user || !canWrite) return "none";
  if (user.mode === "multi-user") {
    if (user.admin) return "root";
    return user.userId === "local" ? "none" : "user";
  }
  return user.admin ? "user" : "none";
}

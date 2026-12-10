import { qs } from "../../lib/api";

/** Builds the streaming URL; admins pass the same project policy as owners. */
export function rawFileUrl(wsId: string, path: string): string {
  return `/api/workspaces/${encodeURIComponent(wsId)}/fs/raw${qs({ path })}`;
}

import { apiJson, apiRaw, apiVoid, qs } from "../../lib/api";
import { currentUserIsAdmin, isAdmin } from "../auth/auth";
import type { ChatMode, ChatProvider, Terminal } from "../workspace/workspace";

type FsRoute = "browse" | "list" | "download" | "read" | "search" | "write" | "mkdir";

export interface FileScope {
  readonly wsId: string;
  readonly chatId: string;
  readonly agentId?: string;
  readonly rootLabel?: string;
}

export interface FsLocation {
  readonly wsId?: string;
  readonly admin?: boolean;
  readonly scope?: FileScope;
}

function fsUrl(route: FsRoute, path: string, { wsId, admin = currentUserIsAdmin(), scope }: FsLocation = {}): string {
  if (scope) {
    return `/api/workspaces/${encodeURIComponent(scope.wsId)}/chats/${encodeURIComponent(scope.chatId)}/files/${route}${qs({ path, agentId: scope.agentId })}`;
  }
  const prefix = wsId && !admin
    ? `/api/workspaces/${encodeURIComponent(wsId)}/fs`
    : "/api/fs";
  return `${prefix}/${route}${route === "mkdir" ? "" : qs({ path })}`;
}

async function projectFsUrl(route: FsRoute, path: string, wsId?: string): Promise<string> {
  const admin = wsId === undefined ? true : await isAdmin();
  return fsUrl(route, path, { ...(wsId !== undefined ? { wsId } : {}), admin });
}

export async function createTerminal(
  wsId: string,
  name: string,
  provider: ChatProvider,
  mode: ChatMode = "isolated",
): Promise<Terminal & {
  readonly failedHooks?: readonly string[];
  readonly hookMessages?: readonly { readonly id: string; readonly message: string }[];
}> {
  return apiJson<Terminal & {
    readonly failedHooks?: readonly string[];
    readonly hookMessages?: readonly { readonly id: string; readonly message: string }[];
  }>(`/api/workspaces/${encodeURIComponent(wsId)}/chats`, {
    method: "POST",
    body: { name, provider, mode },
  });
}

export async function deleteTerminal(wsId: string, tmId: string): Promise<void> {
  await apiVoid(
    `/api/workspaces/${encodeURIComponent(wsId)}/chats/${encodeURIComponent(tmId)}`,
    { method: "DELETE" },
  );
}

export async function renameTerminal(wsId: string, tmId: string, name: string): Promise<Terminal> {
  return apiJson<Terminal>(
    `/api/workspaces/${encodeURIComponent(wsId)}/chats/${encodeURIComponent(tmId)}`,
    { method: "PATCH", body: { name } },
  );
}

export async function uploadFiles(wsId: string, tmId: string, files: readonly File[]): Promise<void> {
  const form = new FormData();
  for (const file of files) form.append("files", file, file.name);
  await apiRaw(
    `/api/workspaces/${encodeURIComponent(wsId)}/chats/${encodeURIComponent(tmId)}/upload`,
    { method: "POST", body: form },
  );
}

export interface FsEntry {
  readonly name: string;
  readonly isDir: boolean;
  readonly size: number;
  readonly modTime: string;
}

export interface FsList {
  readonly path: string;
  readonly parent: string | null;
  readonly entries: readonly FsEntry[];
}

export async function fsList(path: string, wsId?: string, scope?: FileScope): Promise<FsList> {
  return apiJson<FsList>(scope ? fsUrl("list", path, { scope }) : await projectFsUrl("list", path, wsId));
}

export interface FsBrowse {
  readonly path: string;
  readonly parent: string | null;
  readonly dirs: readonly string[];
}

export async function fsBrowse(path: string, wsId?: string): Promise<FsBrowse> {
  return apiJson<FsBrowse>(await projectFsUrl("browse", path, wsId));
}

export interface FsCreatedFolder {
  readonly path: string;
}

export async function fsCreateFolder(parent: string, name: string, wsId?: string): Promise<FsCreatedFolder> {
  return apiJson<FsCreatedFolder>(await projectFsUrl("mkdir", parent, wsId), {
    method: "POST",
    body: { path: parent, name },
  });
}

export function downloadUrl(path: string, wsId?: string, scope?: FileScope): string {
  return fsUrl("download", path, {
    ...(wsId !== undefined ? { wsId } : {}),
    ...(scope !== undefined ? { scope } : {}),
  });
}

export interface FsFile {
  readonly content: string;
  readonly size: number;
}

export async function fsRead(path: string, wsId?: string, scope?: FileScope): Promise<FsFile> {
  return apiJson<FsFile>(scope ? fsUrl("read", path, { scope }) : await projectFsUrl("read", path, wsId));
}

export async function fsWrite(path: string, content: string, location?: FsLocation): Promise<void> {
  await apiVoid(location?.scope
    ? fsUrl("write", path, { scope: location.scope })
    : await projectFsUrl("write", path, location?.wsId), {
    method: "POST",
    body: { content },
  });
}

export interface FsDiff {
  readonly diff: string;
  readonly isGitRepository: boolean;
}

export async function fsDiff(scope: FileScope): Promise<FsDiff> {
  const query = new URLSearchParams();
  if (scope.agentId) query.set("agentId", scope.agentId);
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return apiJson<FsDiff>(`/api/workspaces/${encodeURIComponent(scope.wsId)}/chats/${encodeURIComponent(scope.chatId)}/files/diff${suffix}`);
}

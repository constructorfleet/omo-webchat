import { qs } from "../../lib/api";
import { downloadUrl, fsList, fsRead, fsWrite } from "../terminal/terminal";
import type { FsCreatedFolder, FsFile, FsList } from "../terminal/terminal";

/**
 * One browsable file surface for FileExplorer. The server authorizes every
 * surface on its own routes; a source only names those routes and which
 * actions the surface offers (an absent action is not offered).
 */
export interface FileSource {
  /** Namespaces editor models so two surfaces never share a buffer. */
  readonly modelPrefix: string;
  readonly list: (path: string) => Promise<FsList>;
  readonly read: (path: string) => Promise<FsFile>;
  readonly rawUrl: (path: string) => string;
  readonly downloadUrl: (path: string) => string;
  readonly write?: (path: string, content: string) => Promise<void>;
  readonly mkdir?: (parent: string, name: string) => Promise<FsCreatedFolder>;
  readonly remove?: (path: string) => Promise<void>;
  /** Ask before every write and folder creation, not only before deletes. */
  readonly confirmChanges: boolean;
}

/** Builds the streaming URL; admins pass the same project policy as owners. */
export function rawFileUrl(wsId: string, path: string): string {
  return `/api/workspaces/${encodeURIComponent(wsId)}/fs/raw${qs({ path })}`;
}

export function projectFileSource(wsId: string, readOnly: boolean): FileSource {
  return {
    modelPrefix: `project-files/${wsId}`,
    list: (path) => fsList(path, wsId),
    read: (path) => fsRead(path, wsId),
    rawUrl: (path) => rawFileUrl(wsId, path),
    downloadUrl: (path) => downloadUrl(path, wsId),
    ...(readOnly ? {} : { write: (path: string, content: string) => fsWrite(path, content, { wsId }) }),
    confirmChanges: false,
  };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

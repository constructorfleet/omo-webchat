import { apiJson, apiVoid, qs } from "../../lib/api";
import type { FileSource } from "../projectFiles/projectFiles";
import type { FsFile, FsList } from "../terminal/terminal";

const HOME_FS = "/api/me/home/fs";

export interface HomeLargeFile {
  readonly path: string;
  readonly size: number;
}

/** totalBytes counts hidden files too; truncated marks a partial walk. */
export interface HomeUsage {
  readonly home: string;
  readonly totalBytes: number;
  readonly files: number;
  readonly largest: readonly HomeLargeFile[];
  readonly truncated: boolean;
}

function revealQuery(reveal: boolean): string | undefined {
  return reveal ? "1" : undefined;
}

/**
 * The signed-in user's own home. The server takes the user from the session,
 * so no request names one; credential files stay hidden unless revealed.
 */
export function homeFileSource(reveal: boolean): FileSource {
  return {
    modelPrefix: "home-files",
    list: (path) => apiJson<FsList>(`${HOME_FS}/list${qs({ path, reveal: revealQuery(reveal) })}`),
    read: (path) => apiJson<FsFile>(`${HOME_FS}/read${qs({ path })}`),
    rawUrl: (path) => `${HOME_FS}/raw${qs({ path })}`,
    downloadUrl: (path) => `${HOME_FS}/download${qs({ path })}`,
    remove: (path) => apiVoid(`${HOME_FS}/entry${qs({ path })}`, { method: "DELETE" }),
    confirmChanges: false,
  };
}

export async function fetchHomeUsage(reveal: boolean): Promise<HomeUsage> {
  return apiJson<HomeUsage>(`${HOME_FS}/usage${qs({ reveal: revealQuery(reveal) })}`);
}

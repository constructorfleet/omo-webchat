import { apiJson, apiVoid, qs } from "../../lib/api";
import type { FileSource } from "../projectFiles/projectFiles";
import type { FsCreatedFolder, FsFile, FsList } from "../terminal/terminal";

const SYSTEM_FS = "/api/admin/fs";

/**
 * The admin console's system-wide browser, rooted at the server's
 * --system-files-root (default "/"). It shares the explorer with project and
 * home files but uses its own admin-only routes, and every change asks first.
 */
export const systemFileSource: FileSource = {
  modelPrefix: "system-files",
  list: (path) => apiJson<FsList>(`${SYSTEM_FS}/list${qs({ path })}`),
  read: (path) => apiJson<FsFile>(`${SYSTEM_FS}/read${qs({ path })}`),
  rawUrl: (path) => `${SYSTEM_FS}/raw${qs({ path })}`,
  downloadUrl: (path) => `${SYSTEM_FS}/download${qs({ path })}`,
  write: (path, content) => apiVoid(`${SYSTEM_FS}/write${qs({ path })}`, { method: "POST", body: { content } }),
  mkdir: (parent, name) => apiJson<FsCreatedFolder>(`${SYSTEM_FS}/mkdir`, { method: "POST", body: { path: parent, name } }),
  remove: (path) => apiVoid(`${SYSTEM_FS}/entry${qs({ path })}`, { method: "DELETE" }),
  confirmChanges: true,
};

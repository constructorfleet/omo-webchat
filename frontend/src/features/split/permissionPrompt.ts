import type { PermissionRequest } from "../../lib/contract/types_gen";
import type { ApprovalRequest } from "./QuestionWindow";

export const EXTERNAL_DIRECTORY_PERMISSION = "external_directory";

export interface ExternalDirectoryPermissionDetails {
  /** Resolved directories the engine is asking to access. */
  readonly paths: readonly string[];
  /** Engine-reported original paths when they differ from the resolved ones. */
  readonly requestedPaths: readonly string[];
  readonly access: "read" | "write" | "command" | "generic";
  readonly toolName?: string;
  readonly description?: string;
  readonly command?: string;
}

function uniqueStrings(values: readonly (string | undefined)[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (value === undefined || value === "" || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** The engine's permission-system select prompt carries its structured
 *  request beside a human title. Older peers send only the title. */
export function isExternalDirectoryPermission(request: ApprovalRequest): boolean {
  if (request.method !== "select") return false;
  const permission = request.permissionRequest?.permission;
  if (permission !== undefined) return permission === EXTERNAL_DIRECTORY_PERMISSION;
  return request.title?.startsWith(`Permission required: ${EXTERNAL_DIRECTORY_PERMISSION}`) ?? false;
}

function pathsFromTitle(title: string | undefined): readonly string[] {
  if (title === undefined) return [];
  const out: string[] = [];
  for (const line of title.split("\n")) {
    const match = /^\s*(?:Directory|File|Path|Pattern):\s*(.+?)\s*$/.exec(line);
    if (match?.[1]) out.push(match[1]);
  }
  return out;
}

function resolveDirectoryPaths(permission: PermissionRequest | undefined, title: string | undefined): readonly string[] {
  const target = permission?.target;
  if (target?.kind === "directory" && target.values && target.values.length > 0) return uniqueStrings(target.values);
  if (permission?.patterns && permission.patterns.length > 0) return uniqueStrings(permission.patterns);
  return uniqueStrings(pathsFromTitle(title));
}

function permissionAccess(toolName: string | undefined): ExternalDirectoryPermissionDetails["access"] {
  switch (toolName) {
    case "read":
      return "read";
    case "edit":
    case "write":
      return "write";
    case "bash":
      return "command";
    default:
      return "generic";
  }
}

function commandOf(args: unknown): string | undefined {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return undefined;
  const command = Reflect.get(args, "command");
  return typeof command === "string" && command.length > 0 ? command : undefined;
}

export function externalDirectoryPermissionDetails(
  request: ApprovalRequest,
): ExternalDirectoryPermissionDetails | null {
  if (!isExternalDirectoryPermission(request)) return null;
  const resolved = resolveDirectoryPaths(request.permissionRequest, request.title);
  const requested = uniqueStrings(request.permissionRequest?.requestedPaths ?? []);
  const paths = resolved.length > 0 ? resolved : requested;
  const command = commandOf(request.toolCall?.args);
  return {
    paths,
    requestedPaths: requested.filter((path) => !paths.includes(path)),
    access: permissionAccess(request.toolCall?.toolName),
    ...(request.toolCall?.toolName ? { toolName: request.toolCall.toolName } : {}),
    ...(request.permissionRequest?.description ? { description: request.permissionRequest.description } : {}),
    ...(command === undefined ? {} : { command }),
  };
}

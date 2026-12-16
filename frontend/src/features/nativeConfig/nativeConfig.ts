import { ApiError, apiErrorCode, apiJson } from "../../lib/api";
import { isRecord, reqBoolean, reqString } from "../../lib/chatWsParseFields";

/** The two native agent configuration kinds the server stores as JSON files. */
export type NativeConfigKind = "mcp" | "lsp";

/** Where a native config file lives; mirrors the Go route families in internal/api. */
export type NativeConfigScope =
  | { readonly kind: "personal" }
  | { readonly kind: "project"; readonly wsId: string }
  | { readonly kind: "global" };

/** The typed GET/PUT response body: path, existence, and raw JSON content. */
export interface NativeConfig {
  readonly path: string;
  readonly exists: boolean;
  readonly content: string;
}

/** Route for one scope and kind; {kind} is "mcp" or "lsp". */
export function nativeConfigPath(scope: NativeConfigScope, configKind: NativeConfigKind): string {
  switch (scope.kind) {
    case "personal":
      return `/api/me/native-config/${configKind}`;
    case "project":
      return `/api/workspaces/${encodeURIComponent(scope.wsId)}/native-config/${configKind}`;
    case "global":
      return `/api/admin/native-config/${configKind}`;
  }
}

function parseNativeConfig(value: unknown): NativeConfig {
  if (!isRecord(value)) throw new TypeError("Invalid native config response");
  const path = reqString(value, "path");
  const exists = reqBoolean(value, "exists");
  const content = reqString(value, "content");
  if (path === null || exists === null || content === null) {
    throw new TypeError("Invalid native config response");
  }
  return { path, exists, content };
}

export async function readNativeConfig(
  scope: NativeConfigScope,
  configKind: NativeConfigKind,
  signal?: AbortSignal,
): Promise<NativeConfig> {
  const response = await apiJson<unknown>(
    nativeConfigPath(scope, configKind),
    signal === undefined ? {} : { signal },
  );
  return parseNativeConfig(response);
}

export async function writeNativeConfig(
  scope: NativeConfigScope,
  configKind: NativeConfigKind,
  content: string,
): Promise<NativeConfig> {
  const response = await apiJson<unknown>(
    nativeConfigPath(scope, configKind),
    { method: "PUT", body: { content } },
  );
  return parseNativeConfig(response);
}

/** i18n key for a failed native config call; the caller passes it through `t`. */
export function nativeConfigErrorKey(error: unknown): string {
  switch (apiErrorCode(error)) {
    case "invalid_config":
      return "nativeConfig.error.invalid";
    case "config_too_large":
      return "nativeConfig.error.tooLarge";
    case "config_not_a_file":
      return "nativeConfig.error.notAFile";
    default:
      break;
  }
  if (error instanceof ApiError) {
    // A proxy may cap the body before the server answers.
    if (error.status === 413) return "nativeConfig.error.tooLarge";
    if (error.status === 403) return "nativeConfig.error.forbidden";
  }
  return "nativeConfig.error.generic";
}

/** Starter document offered when a scope has no file yet. */
export const NATIVE_CONFIG_TEMPLATE: Readonly<Record<NativeConfigKind, string>> = {
  mcp: '{\n  "mcpServers": {}\n}\n',
  lsp: '{\n  "lsp": {}\n}\n',
};

/** File each scope stores a kind in, relative to the scope's home or project: where omo reads it. */
export function nativeConfigFileName(configKind: NativeConfigKind): string {
  return configKind === "mcp" ? ".omo/agent/mcp.json" : ".omo/lsp-client.json";
}

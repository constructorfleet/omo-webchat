import { apiJson } from "../../lib/api";
import { isRecord } from "../../lib/chatWsParseFields";

export interface OmoConfig {
  readonly path: string;
  readonly exists: boolean;
  readonly content: string;
  readonly revision: string;
}

export type OmoConfigScope =
  | { readonly kind: "user" }
  | { readonly kind: "project"; readonly workspaceId: string; readonly name: string };

export const OMO_SCHEMA_URL = "/api/omo-config/schema";

// Upstream schema id; files that link it resolve to the bundled copy.
export const OMO_SCHEMA_ID = "https://raw.githubusercontent.com/code-yeongyu/oh-my-openagent/dev/assets/omo.schema.json";

export const OMO_CONFIG_TEMPLATE = `{
  "$schema": "${OMO_SCHEMA_ID}"
}
`;

function scopePath(scope: OmoConfigScope): string {
  return scope.kind === "user"
    ? "/api/me/omo-config"
    : `/api/workspaces/${encodeURIComponent(scope.workspaceId)}/omo-config`;
}

function parseOmoConfig(value: unknown): OmoConfig {
  if (
    !isRecord(value) ||
    typeof value["path"] !== "string" ||
    typeof value["exists"] !== "boolean" ||
    typeof value["content"] !== "string" ||
    typeof value["revision"] !== "string"
  ) {
    throw new TypeError("Invalid omo config response");
  }
  return { path: value["path"], exists: value["exists"], content: value["content"], revision: value["revision"] };
}

export async function loadOmoConfig(scope: OmoConfigScope, signal?: AbortSignal): Promise<OmoConfig> {
  return parseOmoConfig(await apiJson<unknown>(scopePath(scope), signal === undefined ? {} : { signal }));
}

export async function saveOmoConfig(scope: OmoConfigScope, content: string, revision: string): Promise<OmoConfig> {
  return parseOmoConfig(await apiJson<unknown>(scopePath(scope), { method: "PUT", body: { content, revision } }));
}

export async function loadOmoSchema(signal?: AbortSignal): Promise<unknown> {
  return apiJson<unknown>(OMO_SCHEMA_URL, signal === undefined ? {} : { signal });
}

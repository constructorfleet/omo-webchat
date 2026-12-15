import type { Translate } from "../../i18n";
import { apiErrorCode, apiJson } from "../../lib/api";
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

/** Maps an omo config load or save failure to its user-facing message. */
export function omoConfigErrorMessage(error: unknown, t: Translate): string {
  switch (apiErrorCode(error)) {
    case "invalid_config":
      return t("omoConfig.error.invalid");
    case "config_too_large":
      return t("omoConfig.error.tooLarge");
    case "config_changed":
      return t("omoConfig.error.changed");
    case "config_not_a_file":
      return t("omoConfig.error.notAFile");
    case "no_account":
      return t("omoConfig.error.noAccount");
    case "account_not_ready":
      return t("omoConfig.error.accountNotReady");
    default:
      return t("omoConfig.error.generic");
  }
}

export async function loadOmoSchema(signal?: AbortSignal): Promise<unknown> {
  return apiJson<unknown>(OMO_SCHEMA_URL, signal === undefined ? {} : { signal });
}

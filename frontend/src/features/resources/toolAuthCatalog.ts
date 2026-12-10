import { apiJson, apiVoid } from "../../lib/api";
import {
  parseToolAuthCatalog,
  parseToolAuthFlow,
  parseToolAuthState,
  parseToolAuthStep,
} from "./toolAuthCatalogParse";

export type ToolAuthFieldKind =
  | "text"
  | "url"
  | "secret"
  | "secret-multiline"
  | "select"
  | "ssh-key";

export interface ToolAuthField {
  readonly name: string;
  readonly kind: ToolAuthFieldKind;
  readonly required: boolean;
  readonly maxBytes: number;
  readonly pattern?: string;
  readonly options: readonly string[];
  readonly defaultValue?: string;
}

export interface ToolAuthMethod {
  readonly id: string;
  readonly interaction: "one-shot" | "interactive";
  readonly fields: readonly ToolAuthField[];
  readonly multi: boolean;
}

export interface ToolAuthIdentity {
  readonly key: string;
  readonly method: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly expiresAt?: string;
}

export interface ToolAuthState {
  readonly tool: string;
  readonly identities: readonly ToolAuthIdentity[];
}

export interface ToolAuthTool {
  readonly descriptor: {
    readonly id: string;
    readonly available: boolean;
    readonly methods: readonly ToolAuthMethod[];
  };
  readonly state: ToolAuthState;
}

export type ToolAuthStepKind = "redirect" | "device" | "prompt" | "done" | "failed";

export interface ToolAuthStep {
  readonly kind: ToolAuthStepKind;
  readonly url?: string;
  readonly userCode?: string;
  readonly fields: readonly ToolAuthField[];
  readonly error?: string;
  readonly pollAfterMs: number;
  readonly expiresAt: string;
}

export interface ToolAuthFlow {
  readonly flowId: string;
  readonly step: ToolAuthStep;
}

export async function listToolAuth(signal?: AbortSignal): Promise<readonly ToolAuthTool[]> {
  const value = await apiJson<unknown>(
    "/api/me/tool-auth", signal === undefined ? {} : { signal },
  );
  return parseToolAuthCatalog(value);
}

export async function getToolAuthState(tool: string): Promise<ToolAuthState> {
  return parseToolAuthState(await apiJson<unknown>(
    `/api/me/tool-auth/${encodeURIComponent(tool)}/state`,
  ));
}

export async function submitToolAuth(
  tool: string,
  method: string,
  fields: Readonly<Record<string, string>>,
): Promise<ToolAuthState> {
  return parseToolAuthState(await apiJson<unknown>(
    `/api/me/tool-auth/${encodeURIComponent(tool)}/methods/${encodeURIComponent(method)}`,
    { method: "PUT", body: { fields } },
  ));
}

export async function removeToolAuth(tool: string, identity: string): Promise<ToolAuthState> {
  return parseToolAuthState(await apiJson<unknown>(
    `/api/me/tool-auth/${encodeURIComponent(tool)}/identities`,
    { method: "DELETE", body: { identity } },
  ));
}

export async function beginToolAuth(
  tool: string,
  method: string,
  fields: Readonly<Record<string, string>>,
): Promise<ToolAuthFlow> {
  return parseToolAuthFlow(await apiJson<unknown>(
    `/api/me/tool-auth/${encodeURIComponent(tool)}/flows`,
    { method: "POST", body: { method, fields } },
  ));
}

export async function getToolAuthFlow(tool: string, flowId: string): Promise<ToolAuthStep> {
  return parseToolAuthStep(await apiJson<unknown>(
    `/api/me/tool-auth/${encodeURIComponent(tool)}/flows/${encodeURIComponent(flowId)}`,
  ));
}

export async function resumeToolAuth(
  tool: string,
  flowId: string,
  fields: Readonly<Record<string, string>>,
): Promise<ToolAuthStep> {
  return parseToolAuthStep(await apiJson<unknown>(
    `/api/me/tool-auth/${encodeURIComponent(tool)}/flows/${encodeURIComponent(flowId)}`,
    { method: "POST", body: { fields } },
  ));
}

export async function cancelToolAuth(tool: string, flowId: string): Promise<void> {
  await apiVoid(
    `/api/me/tool-auth/${encodeURIComponent(tool)}/flows/${encodeURIComponent(flowId)}`,
    { method: "DELETE" },
  );
}

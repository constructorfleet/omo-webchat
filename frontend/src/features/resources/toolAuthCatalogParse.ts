import {
  isRecord,
  optString,
  reqBoolean,
  reqNumber,
  reqString,
} from "../../lib/chatWsParseFields";
import type {
  ToolAuthField,
  ToolAuthFieldKind,
  ToolAuthFlow,
  ToolAuthIdentity,
  ToolAuthMethod,
  ToolAuthState,
  ToolAuthStep,
  ToolAuthStepKind,
  ToolAuthTool,
} from "./toolAuthCatalog";

const fieldKinds: ReadonlySet<string> = new Set([
  "text", "url", "secret", "secret-multiline", "select", "ssh-key",
]);
const stepKinds: ReadonlySet<string> = new Set([
  "redirect", "device", "prompt", "done", "failed",
]);

function parseStringMap(value: unknown): Readonly<Record<string, string>> {
  if (!isRecord(value)) throw new TypeError("Invalid tool authentication attributes");
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string") throw new TypeError("Invalid tool authentication attribute");
    result[key] = item;
  }
  return result;
}

function parseField(value: unknown): ToolAuthField {
  if (!isRecord(value)) throw new TypeError("Invalid tool authentication field");
  const name = reqString(value, "name");
  const kind = reqString(value, "kind");
  const required = reqBoolean(value, "required");
  const maxBytes = reqNumber(value, "maxBytes");
  const pattern = optString(value, "pattern");
  const defaultValue = optString(value, "default");
  const rawOptions = value["options"];
  const options = rawOptions === undefined || rawOptions === null
    ? []
    : Array.isArray(rawOptions) && rawOptions.every((item) => typeof item === "string")
      ? rawOptions
      : null;
  if (name === null || kind === null || !fieldKinds.has(kind) ||
    required === null || maxBytes === null || pattern === null ||
    defaultValue === null || options === null) {
    throw new TypeError("Invalid tool authentication field");
  }
  return {
    name,
    kind: kind as ToolAuthFieldKind,
    required,
    maxBytes,
    options,
    ...(pattern === undefined ? {} : { pattern }),
    ...(defaultValue === undefined ? {} : { defaultValue }),
  };
}

function parseMethod(value: unknown): ToolAuthMethod {
  if (!isRecord(value) || !Array.isArray(value["fields"])) {
    throw new TypeError("Invalid tool authentication method");
  }
  const id = reqString(value, "id");
  const interaction = reqString(value, "interaction");
  const multi = reqBoolean(value, "multi");
  if (id === null || (interaction !== "one-shot" && interaction !== "interactive") ||
    multi === null) {
    throw new TypeError("Invalid tool authentication method");
  }
  return { id, interaction, multi, fields: value["fields"].map(parseField) };
}

function parseIdentity(value: unknown): ToolAuthIdentity {
  if (!isRecord(value)) throw new TypeError("Invalid tool authentication identity");
  const key = reqString(value, "key");
  const method = reqString(value, "method");
  const expiresAt = optString(value, "expiresAt");
  if (key === null || method === null || expiresAt === null) {
    throw new TypeError("Invalid tool authentication identity");
  }
  return {
    key,
    method,
    attributes: parseStringMap(value["attributes"]),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}

export function parseToolAuthState(value: unknown): ToolAuthState {
  if (!isRecord(value) || !Array.isArray(value["identities"])) {
    throw new TypeError("Invalid tool authentication state");
  }
  const tool = reqString(value, "tool");
  if (tool === null) throw new TypeError("Invalid tool authentication state");
  return { tool, identities: value["identities"].map(parseIdentity) };
}

function parseTool(value: unknown): ToolAuthTool {
  if (!isRecord(value) || !isRecord(value["descriptor"])) {
    throw new TypeError("Invalid tool authentication catalog");
  }
  const descriptor = value["descriptor"];
  const id = reqString(descriptor, "id");
  const available = reqBoolean(descriptor, "available");
  if (id === null || available === null || !Array.isArray(descriptor["methods"])) {
    throw new TypeError("Invalid tool authentication catalog");
  }
  const state = parseToolAuthState(value["state"]);
  if (state.tool !== id) throw new TypeError("Mismatched tool authentication state");
  return {
    descriptor: { id, available, methods: descriptor["methods"].map(parseMethod) },
    state,
  };
}

export function parseToolAuthCatalog(value: unknown): readonly ToolAuthTool[] {
  if (!isRecord(value) || !Array.isArray(value["tools"])) {
    throw new TypeError("Invalid tool authentication catalog");
  }
  return value["tools"].map(parseTool);
}

export function parseToolAuthStep(value: unknown): ToolAuthStep {
  if (!isRecord(value)) throw new TypeError("Invalid tool authentication step");
  const kind = reqString(value, "kind");
  const url = optString(value, "url");
  const userCode = optString(value, "userCode");
  const error = optString(value, "error");
  const pollAfterMs = reqNumber(value, "pollAfterMs");
  const expiresAt = reqString(value, "expiresAt");
  const rawFields = value["fields"];
  const fields = rawFields === undefined || rawFields === null
    ? []
    : Array.isArray(rawFields) ? rawFields.map(parseField) : null;
  if (kind === null || !stepKinds.has(kind) || url === null || userCode === null ||
    error === null || pollAfterMs === null || expiresAt === null || fields === null) {
    throw new TypeError("Invalid tool authentication step");
  }
  return {
    kind: kind as ToolAuthStepKind,
    fields,
    pollAfterMs,
    expiresAt,
    ...(url === undefined ? {} : { url }),
    ...(userCode === undefined ? {} : { userCode }),
    ...(error === undefined ? {} : { error }),
  };
}

export function parseToolAuthFlow(value: unknown): ToolAuthFlow {
  if (!isRecord(value)) throw new TypeError("Invalid tool authentication flow");
  const flowId = reqString(value, "flowId");
  if (flowId === null) throw new TypeError("Invalid tool authentication flow");
  return { flowId, step: parseToolAuthStep(value["step"]) };
}

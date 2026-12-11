import { apiJson } from "../../lib/api";
import { isRecord } from "../../lib/chatWsParseFields";

export interface AgentSettings {
  readonly path: string;
  readonly exists: boolean;
  readonly content: string;
  readonly revision: string;
}

function parseAgentSettings(value: unknown): AgentSettings {
  if (
    !isRecord(value) ||
    typeof value["path"] !== "string" ||
    typeof value["exists"] !== "boolean" ||
    typeof value["content"] !== "string" ||
    typeof value["revision"] !== "string"
  ) {
    throw new TypeError("Invalid agent settings response");
  }
  return {
    path: value["path"],
    exists: value["exists"],
    content: value["content"],
    revision: value["revision"],
  };
}

export async function loadAgentSettings(signal?: AbortSignal): Promise<AgentSettings> {
  return parseAgentSettings(await apiJson<unknown>(
    "/api/me/agent-settings",
    signal === undefined ? {} : { signal },
  ));
}

export async function saveAgentSettings(content: string, revision: string): Promise<AgentSettings> {
  return parseAgentSettings(await apiJson<unknown>("/api/me/agent-settings", {
    method: "PUT",
    body: { content, revision },
  }));
}

import { apiJson, apiVoid } from "../../lib/api";
import { isRecord, reqBoolean, reqString } from "../../lib/chatWsParseFields";

export interface ToolAuthStatus {
  readonly tool: "github";
  readonly configured: boolean;
}

function parseToolAuthStatus(value: unknown): ToolAuthStatus {
  if (!isRecord(value)) throw new TypeError("Invalid tool authentication response");
  const tool = reqString(value, "tool");
  const configured = reqBoolean(value, "configured");
  if (tool !== "github" || configured === null) {
    throw new TypeError("Invalid tool authentication response");
  }
  return { tool, configured };
}

export async function getGitHubAuth(signal?: AbortSignal): Promise<ToolAuthStatus> {
  return parseToolAuthStatus(await apiJson<unknown>(
    "/api/me/tool-auth/github",
    signal === undefined ? {} : { signal },
  ));
}

export async function setGitHubAuth(credential: string): Promise<ToolAuthStatus> {
  return parseToolAuthStatus(await apiJson<unknown>("/api/me/tool-auth/github", {
    method: "PUT",
    body: { credential },
  }));
}

export async function deleteGitHubAuth(): Promise<void> {
  await apiVoid("/api/me/tool-auth/github", { method: "DELETE" });
}

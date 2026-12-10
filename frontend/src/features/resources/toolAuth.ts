import { apiJson, apiVoid } from "../../lib/api";
import { isRecord, reqBoolean, reqString } from "../../lib/chatWsParseFields";

export interface ToolAuthStatus {
  readonly tool: "github";
  readonly configured: boolean;
}

export interface GiteaAuthAccount {
  readonly host: string;
  readonly user: string;
  readonly active: boolean;
  readonly method: "ssh" | "httpsign";
  readonly credentialAvailable: boolean;
}

export interface GiteaAuthView {
  readonly tool: "gitea";
  readonly accounts: readonly GiteaAuthAccount[];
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

function parseGiteaAuthAccount(value: unknown): GiteaAuthAccount {
  if (!isRecord(value)) throw new TypeError("Invalid Gitea authentication response");
  const host = reqString(value, "host");
  const user = reqString(value, "user");
  const active = reqBoolean(value, "active");
  const method = reqString(value, "method");
  const credentialAvailable = reqBoolean(value, "credentialAvailable");
  if (host === null || user === null || active === null ||
    (method !== "ssh" && method !== "httpsign") || credentialAvailable === null) {
    throw new TypeError("Invalid Gitea authentication response");
  }
  return { host, user, active, method, credentialAvailable };
}

function parseGiteaAuthView(value: unknown): GiteaAuthView {
  if (!isRecord(value) || value["tool"] !== "gitea" || !Array.isArray(value["accounts"])) {
    throw new TypeError("Invalid Gitea authentication response");
  }
  return { tool: "gitea", accounts: value["accounts"].map(parseGiteaAuthAccount) };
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

export async function listGiteaAuth(signal?: AbortSignal): Promise<GiteaAuthView> {
  return parseGiteaAuthView(await apiJson<unknown>(
    "/api/me/tool-auth/gitea",
    signal === undefined ? {} : { signal },
  ));
}

export async function setGiteaSSHAuth(host: string, keyName: string): Promise<GiteaAuthView> {
  return parseGiteaAuthView(await apiJson<unknown>("/api/me/tool-auth/gitea", {
    method: "PUT",
    body: { host, keyName },
  }));
}

export async function deleteGiteaAuth(host: string, user: string): Promise<GiteaAuthView> {
  return parseGiteaAuthView(await apiJson<unknown>("/api/me/tool-auth/gitea", {
    method: "DELETE",
    body: { host, user },
  }));
}

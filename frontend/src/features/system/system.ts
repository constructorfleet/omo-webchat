import { ApiError, apiJson, apiResponse } from "../../lib/api";
import { isRecord } from "../../lib/chatWsParseFields";

export interface OmoVersion {
  readonly version: string;
  readonly canUpdate: boolean;
  readonly managedByImage: boolean;
  readonly updatePolicy: OmoUpdatePolicy;
}

export type OmoUpdatePolicy =
  | "supervisor"
  | "update_via_image"
  | "update_via_webchat_release"
  | "unsupported";

export interface OmoUpdateResult {
  readonly restartRequired: boolean;
  readonly version: string;
}

export async function getOmoVersion(signal?: AbortSignal): Promise<OmoVersion> {
  const result: unknown = await apiJson<unknown>("/api/system/version", signal === undefined ? {} : { signal });
  if (!isRecord(result) || typeof result["version"] !== "string"
    || typeof result["canUpdate"] !== "boolean" || typeof result["managedByImage"] !== "boolean"
    || (result["updatePolicy"] !== "supervisor"
      && result["updatePolicy"] !== "update_via_image"
      && result["updatePolicy"] !== "update_via_webchat_release"
      && result["updatePolicy"] !== "unsupported")
    || result["canUpdate"] !== (result["updatePolicy"] === "supervisor")) {
    throw new TypeError("Invalid system version response");
  }
  return {
    version: result["version"],
    canUpdate: result["canUpdate"],
    managedByImage: result["managedByImage"],
    updatePolicy: result["updatePolicy"],
  };
}

export async function updateOmo(): Promise<OmoUpdateResult> {
  const result: unknown = await apiJson<unknown>("/api/system/update", { method: "POST", body: {} });
  if (!isRecord(result) || typeof result["restartRequired"] !== "boolean" || typeof result["version"] !== "string") {
    throw new TypeError("Invalid system update response");
  }
  return { restartRequired: result["restartRequired"], version: result["version"] };
}

export interface SystemStats {
  readonly cpuPercent: number;
  readonly memTotalBytes: number;
  readonly memUsedBytes: number;
  readonly memPercent: number;
  readonly numGoroutine: number;
  readonly goHeapAllocBytes: number;
  readonly uptimeSeconds: number;
  readonly os: string;
  readonly arch: string;
  readonly numCpu: number;
}

export type StorageBytes = {
  readonly state: string;
  readonly logicalBytes: number | null;
};

export type StorageCapacity = {
  readonly kind: string;
  readonly state: string;
  readonly totalBytes: number | null;
  readonly availableBytes: number | null;
  readonly utilization: number | null;
  readonly warning: boolean;
};

export type StorageUsage = {
  readonly measuredAt: string;
  readonly enforcement: string;
  readonly shared: StorageBytes;
  readonly runtime: StorageBytes;
  readonly home: StorageBytes;
  readonly skippedSymlinks: number;
  readonly filesystems: readonly StorageCapacity[];
};

export async function getUserStorage(signal?: AbortSignal): Promise<StorageUsage> {
  return apiJson<StorageUsage>("/api/me/storage", signal === undefined ? {} : { signal });
}

export async function getWorkspaceStorage(workspaceId: string, signal?: AbortSignal): Promise<StorageUsage> {
  return apiJson<StorageUsage>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/storage`,
    signal === undefined ? {} : { signal },
  );
}

export async function getSystemStats(): Promise<SystemStats> {
  return apiJson<SystemStats>("/api/system/stats");
}

export interface EngineRestartResult {
  readonly restarted: boolean;
  readonly engineVersionBefore: string;
  readonly engineVersionAfter: string;
  readonly activeChats: number;
}

function parseEngineRestartResult(value: unknown): EngineRestartResult {
  if (!isRecord(value) || value["restarted"] !== true
    || typeof value["engineVersionBefore"] !== "string"
    || typeof value["engineVersionAfter"] !== "string"
    || typeof value["activeChats"] !== "number") {
    throw new TypeError("Invalid engine restart response");
  }
  return {
    restarted: true,
    engineVersionBefore: value["engineVersionBefore"],
    engineVersionAfter: value["engineVersionAfter"],
    activeChats: value["activeChats"],
  };
}

function parseRestartJobId(value: unknown): string {
  if (!isRecord(value) || typeof value["jobId"] !== "string" || value["jobId"] === "") {
    throw new TypeError("Invalid engine restart job response");
  }
  return value["jobId"];
}

export type RestartJobStatus = "running" | "completed" | "completed_with_errors";
export type RestartEngineStatus = "pending" | "running" | "succeeded" | "failed";

export interface RestartJobEngine {
  readonly userId: string;
  readonly status: RestartEngineStatus;
  readonly before?: string;
  readonly after?: string;
  readonly error?: string;
}

export interface MultiUserRestartJob {
  readonly jobId: string;
  readonly status: RestartJobStatus;
  readonly engines: readonly RestartJobEngine[];
}

/** Replace the running engine with a fresh process. The endpoint accepts
 * only an empty JSON object; there is deliberately no parameter surface. */
export async function restartEngine(): Promise<EngineRestartResult> {
  return parseEngineRestartResult(await apiJson<unknown>("/api/system/engine/restart", { method: "POST", body: {} }));
}

export async function startMultiUserRestart(): Promise<string> {
  const response = await apiResponse("/api/system/engine/restart", { method: "POST", body: {} });
  if (response.status !== 202) {
    throw new ApiError(response.status, "Invalid multi-user restart response");
  }
  return parseRestartJobId(await response.json());
}

export async function getMultiUserRestartJob(
  jobId: string,
  signal?: AbortSignal,
): Promise<MultiUserRestartJob> {
  const response = await apiJson<unknown>(
    `/api/system/engine/restart/${encodeURIComponent(jobId)}`,
    signal === undefined ? {} : { signal },
  );
  if (!isRecord(response) || response["jobId"] !== jobId
    || (response["status"] !== "running"
      && response["status"] !== "completed"
      && response["status"] !== "completed_with_errors")
    || !Array.isArray(response["engines"])) {
    throw new TypeError("Invalid engine restart job status");
  }
  const engines: RestartJobEngine[] = [];
  for (const item of response["engines"]) {
    if (!isRecord(item)
      || typeof item["userId"] !== "string"
      || (item["status"] !== "pending" && item["status"] !== "running"
        && item["status"] !== "succeeded" && item["status"] !== "failed")
      || (item["before"] !== undefined && typeof item["before"] !== "string")
      || (item["after"] !== undefined && typeof item["after"] !== "string")
      || (item["error"] !== undefined && typeof item["error"] !== "string")) {
      throw new TypeError("Invalid engine restart result");
    }
    engines.push({
      userId: item["userId"],
      status: item["status"],
      ...(typeof item["before"] === "string" ? { before: item["before"] } : {}),
      ...(typeof item["after"] === "string" ? { after: item["after"] } : {}),
      ...(typeof item["error"] === "string" ? { error: item["error"] } : {}),
    });
  }
  return { jobId, status: response["status"], engines };
}

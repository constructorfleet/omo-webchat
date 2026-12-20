import { apiJson, apiVoid } from "../../lib/api";
import { isRecord } from "../../lib/chatWsParseFields";

export type RetainedWorkReason =
  | "childWork"
  | "uncommitted"
  | "unmerged"
  | "clean"
  | "manifest"
  | "reconcile"
  | "notReady"
  | "shared"
  | "identity"
  | "livenessUnknown"
  | "activeNeedsDiscard"
  | "expiryVerification"
  | "artifactsChanged"
  | "retainedUntilExpiry"
  | "awaitingExpiry"
  | "retirementReconcile"
  | "expiryReconcile"
  | "unknownLifecycle"
  | "unknown";

export interface RetainedWorkItem {
  readonly chatId: string;
  readonly generation: string;
  readonly status: string;
  readonly revision: string;
  readonly eligible: boolean;
  readonly cleanupSafe: boolean;
  readonly active: boolean;
  readonly livenessKnown: boolean;
  readonly reason: RetainedWorkReason;
  readonly reviewEligible: boolean;
  readonly retainUntil: string | null;
  readonly reviewAfter: string | null;
  readonly retired: boolean;
  readonly bytes: number | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

function text(value: unknown): value is string {
  return typeof value === "string";
}

function timestamp(value: unknown): string | null {
  if (!text(value) || value === "") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() === 1 ? null : value;
}

function reasonCode(reason: string): RetainedWorkReason {
  switch (reason) {
    case "registered child work requires separate review":
      return "childWork";
    case "worktree contains uncommitted or untracked work":
      return "uncommitted";
    case "worktree contains commits beyond the baseline":
      return "unmerged";
    case "clean terminal generation at baseline":
      return "clean";
    case "runtime lifecycle manifest could not be verified":
      return "manifest";
    case "runtime lifecycle operation requires reconciliation":
      return "reconcile";
    case "runtime generation is not ready":
      return "notReady";
    case "shared workspace state is not disposable through isolated cleanup":
      return "shared";
    case "runtime identity or filesystem inspection failed":
      return "identity";
    case "session liveness could not be verified":
      return "livenessUnknown";
    case "active session requires explicit discard":
      return "activeNeedsDiscard";
    case "retained evidence and scripts require expiry verification":
      return "expiryVerification";
    case "retained artifacts changed or could not be verified":
      return "artifactsChanged";
    case "evidence and scripts are retained until expiry":
      return "retainedUntilExpiry";
    case "retained evidence and scripts are awaiting expiry":
      return "awaitingExpiry";
    case "generation retirement requires reconciliation":
      return "retirementReconcile";
    case "artifact expiry requires reconciliation":
      return "expiryReconcile";
    case "retained generation has an unknown lifecycle state":
      return "unknownLifecycle";
    default:
      return "unknown";
  }
}

function requiredBoolean(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") throw new TypeError(`Invalid retained work ${key}`);
  return value;
}

function parseRetainedWorkItem(value: unknown): RetainedWorkItem {
  if (!isRecord(value) || !isRecord(value["record"]) || !isRecord(value["record"]["profile"])) {
    throw new TypeError("Invalid retained work item");
  }
  const profile = value["record"]["profile"];
  const record = value["record"];
  const chatId = profile["chatId"];
  const generation = profile["generation"];
  const status = record["status"];
  const revision = value["revision"];
  const reason = value["reason"];
  const bytes = value["bytes"];
  if (!text(chatId) || !text(generation) || !text(status) || !text(revision) || revision === "" || !text(reason)) {
    throw new TypeError("Invalid retained work identity");
  }
  return {
    chatId,
    generation,
    status,
    revision,
    eligible: requiredBoolean(value, "eligible"),
    cleanupSafe: requiredBoolean(value, "cleanupSafe"),
    active: requiredBoolean(value, "active"),
    livenessKnown: requiredBoolean(value, "livenessKnown"),
    reason: reasonCode(reason),
    reviewEligible: requiredBoolean(value, "reviewEligible"),
    retainUntil: timestamp(value["retainUntil"]),
    reviewAfter: timestamp(value["reviewAfter"]),
    retired: requiredBoolean(value, "retired"),
    bytes: typeof bytes === "number" && Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null,
    createdAt: timestamp(record["createdAt"]),
    updatedAt: timestamp(record["updatedAt"]),
  };
}

export async function getRetainedWork(signal?: AbortSignal): Promise<readonly RetainedWorkItem[]> {
  const result: unknown = await apiJson<unknown>(
    "/api/runtime/retained",
    signal === undefined ? {} : { signal },
  );
  if (!isRecord(result) || !Array.isArray(result["items"])) {
    throw new TypeError("Invalid retained work inventory");
  }
  return result["items"].map(parseRetainedWorkItem);
}

export async function cleanupRetainedWork(
  chatId: string,
  revision: string,
  discard: boolean,
): Promise<void> {
  await apiVoid(`/api/runtime/retained/${encodeURIComponent(chatId)}/cleanup`, {
    method: "POST",
    body: { revision, discard },
  });
}

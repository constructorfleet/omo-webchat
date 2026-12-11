import { isRecord, optNumber, optString, reqBoolean, reqString, sanitizeJson } from "../../lib/chatWsParseFields";

export interface SubagentTask {
  readonly taskId: string;
  readonly name: string;
  readonly status: string;
  readonly taskSummary?: string;
  readonly agentType?: string;
  readonly category?: string;
  readonly model?: string;
  readonly createdAt?: string;
  readonly startedAt?: string;
  readonly updatedAt?: string;
  readonly errorMessage?: string;
}

export interface SubagentLineageItem {
  readonly taskId: string;
  readonly name: string;
  readonly taskSummary?: string;
}

export type SubagentTranscriptMode = "tail" | "delta" | "before";

export interface SubagentTranscriptPage {
  readonly task: SubagentTask;
  readonly lineage: readonly SubagentLineageItem[];
  readonly sessionId: string;
  readonly mode: SubagentTranscriptMode;
  readonly entries: readonly unknown[];
  readonly historyComplete: boolean;
}

const OPTIONAL_TASK_FIELDS = [
  ["taskSummary", "task_summary"],
  ["agentType", "agent_type"],
  ["category", "category"],
  ["model", "model"],
  ["createdAt", "created_at"],
  ["startedAt", "started_at"],
  ["updatedAt", "updated_at"],
  ["errorMessage", "error_message"],
] as const;

function parseTask(value: unknown): SubagentTask | null {
  if (!isRecord(value)) return null;
  const taskId = reqString(value, "task_id");
  const name = reqString(value, "name");
  const status = reqString(value, "status");
  if (taskId === null || name === null || status === null || optNumber(value, "depth") === null) return null;
  const optional: Partial<Record<(typeof OPTIONAL_TASK_FIELDS)[number][0], string>> = {};
  for (const [field, key] of OPTIONAL_TASK_FIELDS) {
    const text = optString(value, key);
    if (text === null) return null;
    if (text !== undefined && text !== "") optional[field] = text;
  }
  return { taskId, name, status, ...optional };
}

function parseLineageItem(value: unknown): SubagentLineageItem | null {
  if (!isRecord(value)) return null;
  const taskId = reqString(value, "task_id");
  const name = reqString(value, "name");
  const taskSummary = optString(value, "task_summary");
  if (taskId === null || name === null || taskSummary === null) return null;
  return { taskId, name, ...(taskSummary ? { taskSummary } : {}) };
}

/** Validates a transcript read; any malformed member rejects the whole page. */
export function parseSubagentTranscript(body: unknown): SubagentTranscriptPage | null {
  if (!isRecord(body)) return null;
  const task = parseTask(body["task"]);
  const sessionId = reqString(body, "sessionId");
  const mode = reqString(body, "mode");
  const historyComplete = reqBoolean(body, "historyComplete");
  const rawLineage = body["lineage"];
  const rawEntries = body["entries"];
  if (task === null || sessionId === null || historyComplete === null || !Array.isArray(rawLineage) || !Array.isArray(rawEntries)) return null;
  if (mode !== "tail" && mode !== "delta" && mode !== "before") return null;
  const lineage: SubagentLineageItem[] = [];
  for (const item of rawLineage) {
    const parsed = parseLineageItem(item);
    if (parsed === null) return null;
    lineage.push(parsed);
  }
  const entries = sanitizeJson(rawEntries);
  if (!Array.isArray(entries)) return null;
  return { task, lineage, sessionId, mode, entries, historyComplete };
}

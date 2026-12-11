import { isRecord } from "../../lib/chatWsParseFields";
import { mapDrop } from "./activityParseShared";

export const PROCESS_EVENT_NAME = "omo-webchat.processes";

export type ProcessKind = "shell" | "terminal" | "monitor";
export type ProcessStatus = "running" | "terminating" | "exited" | "terminated";

export interface ChatProcess {
  readonly id: string;
  readonly kind: ProcessKind;
  readonly status: ProcessStatus;
  readonly command: string;
  readonly description?: string;
  readonly startedAtMs?: number;
  readonly endedAtMs?: number;
  readonly exitCode?: number;
  readonly paused: boolean;
  readonly persistent: boolean;
}

export interface ProcessOwner {
  readonly sessionId: string;
  readonly parentSessionId?: string;
  readonly taskId?: string;
  readonly depth: number;
  readonly processes: readonly ChatProcess[];
}

export interface ProcessSnapshot {
  readonly at: number;
  readonly owners: readonly ProcessOwner[];
}

export interface ProcessListing extends ProcessSnapshot {
  readonly live: boolean;
  readonly available: boolean;
}

export interface ProcessOutput {
  readonly id: string;
  readonly running: boolean;
  readonly output: string;
}

const KINDS: ReadonlySet<string> = new Set(["shell", "terminal", "monitor"]);
const STATUSES: ReadonlySet<string> = new Set(["running", "terminating", "exited", "terminated"]);

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseProcess(record: Record<string, unknown>): ChatProcess | null {
  const id = text(record["id"]);
  const kind = record["kind"];
  const status = record["status"];
  if (id === undefined || typeof kind !== "string" || !KINDS.has(kind) || typeof status !== "string" || !STATUSES.has(status)) return null;
  const description = text(record["description"]);
  const startedAtMs = finite(record["startedAtMs"]);
  const endedAtMs = finite(record["endedAtMs"]);
  const exitCode = finite(record["exitCode"]);
  return {
    id,
    kind: kind as ProcessKind,
    status: status as ProcessStatus,
    command: text(record["command"]) ?? description ?? id,
    ...(description === undefined ? {} : { description }),
    ...(startedAtMs === undefined ? {} : { startedAtMs }),
    ...(endedAtMs === undefined ? {} : { endedAtMs }),
    ...(exitCode === undefined ? {} : { exitCode }),
    paused: record["paused"] === true,
    persistent: record["persistent"] === true,
  };
}

function parseOwner(record: Record<string, unknown>): ProcessOwner | null {
  const sessionId = text(record["sessionId"]);
  if (sessionId === undefined) return null;
  const parentSessionId = text(record["parentSessionId"]);
  const taskId = text(record["taskId"]);
  return {
    sessionId,
    ...(parentSessionId === undefined ? {} : { parentSessionId }),
    ...(taskId === undefined ? {} : { taskId }),
    depth: Math.max(0, Math.trunc(finite(record["depth"]) ?? 0)),
    processes: mapDrop(record["processes"], parseProcess) ?? [],
  };
}

export function parseProcessSnapshot(value: unknown): ProcessSnapshot | null {
  if (!isRecord(value)) return null;
  const at = finite(value["at"]);
  const owners = mapDrop(value["owners"], parseOwner);
  if (at === undefined || owners === null) return null;
  return { at, owners };
}

export function parseProcessListing(value: unknown): ProcessListing | null {
  const snapshot = parseProcessSnapshot(value);
  if (snapshot === null || !isRecord(value) || typeof value["live"] !== "boolean" || typeof value["available"] !== "boolean") return null;
  return { ...snapshot, live: value["live"], available: value["available"] };
}

export function parseProcessOutput(value: unknown): ProcessOutput | null {
  if (!isRecord(value)) return null;
  const id = text(value["id"]);
  if (id === undefined || typeof value["running"] !== "boolean" || typeof value["output"] !== "string") return null;
  return { id, running: value["running"], output: value["output"] };
}

export function isProcessActive(process: ChatProcess): boolean {
  return process.status === "running" || process.status === "terminating";
}

export function runningProcessCount(snapshot: ProcessSnapshot | null): number {
  if (snapshot === null) return 0;
  return snapshot.owners.reduce((sum, owner) => sum + owner.processes.filter(isProcessActive).length, 0);
}

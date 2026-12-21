import { randomUUID } from "node:crypto";
import { lstat, open, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const RETROSPECTIVE_DIRECTORY_SEGMENTS = [".omo", "webchat", "retrospectives"];
const MAX_SOURCE_RECORDS = 256;
const MAX_SOURCE_BYTES = 64 * 1024;
const MAX_FAILURES = 128;
const MAX_TASKS = 128;
const FAILURE_CATEGORIES = new Set(["environmental", "implementation", "planning", "transient"]);

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function isAbsolute(path) {
  return path.startsWith(sep);
}

function safeId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value);
}

function cleanText(value, limit = 512) {
  return typeof value === "string" ? redactContext(value.trim()).slice(0, limit) : "";
}

async function readSessionRecords(projectRoot, directoryName, maxRecords = MAX_SOURCE_RECORDS) {
  const root = await realpath(projectRoot);
  let directory = root;
  for (const segment of [".omo", "webchat", directoryName]) {
    const path = join(directory, segment);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) return [];
      throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) return [];
    directory = await realpath(path);
    if (!within(root, directory)) return [];
  }
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES" || error.code === "ENOTDIR")) return [];
    throw error;
  }
  const records = [];
  for (const entry of entries.slice(0, maxRecords)) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(directory, entry.name);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_SOURCE_BYTES) continue;
    const file = await open(path, "r");
    try {
      const buffer = Buffer.alloc(MAX_SOURCE_BYTES + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead > MAX_SOURCE_BYTES) continue;
      try {
        const record = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
        if (isRecord(record)) records.push(record);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    } finally {
      await file.close();
    }
  }
  return records;
}

function failureKey(category, reason) {
  return `${category}\u0000${reason}`;
}

function addFailure(failures, category, reason, source) {
  if (typeof category !== "string" || !["environmental", "implementation", "planning", "transient"].includes(category)
    || typeof reason !== "string" || reason.length === 0) return;
  const key = failureKey(category, reason);
  const failure = failures.get(key) ?? { category, reason: cleanText(reason, 160), count: 0, sources: [] };
  failure.count++;
  if (typeof source === "string" && !failure.sources.includes(source) && failure.sources.length < 16) {
    failure.sources.push(cleanText(source, 128));
  }
  failures.set(key, failure);
}

function sessionFailureRows(record, failures, sessionId, current = false) {
  if (!Array.isArray(record.failures)) return;
  for (const failure of record.failures.slice(0, MAX_FAILURES)) {
    if (!isRecord(failure)) continue;
    const category = failure.category;
    const reason = failure.reason;
    if (!FAILURE_CATEGORIES.has(category) || typeof reason !== "string") continue;
    const key = failureKey(category, reason);
    const sessions = failures.get(key) ?? { category, reason: cleanText(reason, 160), sessions: new Set() };
    if (sessionId !== undefined) sessions.sessions.add(sessionId);
    if (current) sessions.currentCount = (sessions.currentCount ?? 0) + (
      Number.isSafeInteger(failure.count) && failure.count > 0 ? Math.min(failure.count, MAX_TASKS) : 1
    );
    failures.set(key, sessions);
  }
}

function recommendationsFor(failures) {
  const byCategory = new Map();
  for (const failure of failures) {
    if (failure.sessions < 2) continue;
    const code = {
      environmental: "improve_environment_preflight",
      implementation: "move_quality_gates_earlier",
      planning: "strengthen_task_contract_and_context",
      transient: "review_provider_health_and_deadlines",
    }[failure.category];
    const list = byCategory.get(code) ?? [];
    list.push(failure.reason);
    byCategory.set(code, list);
  }
  return [...byCategory.entries()].map(([code, evidence]) => ({
    code,
    evidence: evidence.slice(0, 8).join(", "),
  }));
}

async function saveRetrospective(projectRoot, sessionId, report) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: RETROSPECTIVE_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${sessionId}.json`);
  const temporary = join(state.directory, `.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
    await rename(temporary, destination);
    return { status: "recorded", path: relative(state.root, destination).replaceAll("\\", "/") };
  } finally {
    try {
      await unlink(temporary);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") throw error;
    }
  }
}

export async function retrospectiveBeforeShutdown(owner) {
  if (owner.retrospectiveOptions === undefined || owner.parentSessionId !== undefined
    || typeof owner.sessionId !== "string" || typeof owner.cwd !== "string") return undefined;
  const projectRoot = projectRootForTaskSession(owner.cwd);
  const rootSessionId = owner.rootSessionId ?? owner.sessionId;
  const handoffs = (await readSessionRecords(projectRoot, "handoffs"))
    .filter((record) => record.rootSessionId === rootSessionId && safeId(record.taskId))
    .slice(0, MAX_TASKS);
  const checkpoints = (await readSessionRecords(projectRoot, "checkpoints"))
    .filter((record) => record.rootSessionId === rootSessionId && safeId(record.taskId))
    .slice(0, MAX_TASKS);
  const failures = new Map();
  let retryRequests = 0;
  let unresolvedTasks = 0;
  let failedChecks = 0;
  for (const handoff of handoffs) {
    if (isRecord(handoff.failure)) {
      addFailure(failures, handoff.failure.category, handoff.failure.reason, "subagent-handoff");
    }
    if (isRecord(handoff.retryRequest)) retryRequests++;
    if (Array.isArray(handoff.unresolved) && handoff.unresolved.length > 0) unresolvedTasks++;
    for (const check of handoff.checks ?? []) {
      if (isRecord(check) && check.status !== "passed") failedChecks++;
    }
  }
  const handoffTaskIds = new Set(handoffs.map((record) => record.taskId));
  for (const checkpoint of checkpoints) {
    if (!handoffTaskIds.has(checkpoint.taskId)) unresolvedTasks++;
    if (isRecord(checkpoint.failure)) {
      addFailure(failures, checkpoint.failure.category, checkpoint.failure.reason, "subagent-checkpoint");
    }
  }
  for (const command of owner.finalQualityGate?.commands ?? []) {
    if (isRecord(command) && command.status !== "passed") {
      failedChecks++;
      const category = command.status === "timeout" ? "transient" : command.status === "unavailable" ? "environmental" : "implementation";
      addFailure(failures, category, "final_quality_command_failed", "final-quality-gate");
    }
  }
  if (owner.finalQualityGate?.status === "failed" && (owner.finalQualityGate.commands?.length ?? 0) === 0) {
    addFailure(failures, "implementation", "final_quality_gate_failed", "final-quality-gate");
  }
  const currentFailures = [...failures.values()].map((failure) => ({
    ...failure,
    currentCount: failure.count,
  }));

  const previousReports = (await readSessionRecords(projectRoot, "retrospectives"))
    .filter((record) => typeof record.sessionId === "string" && record.sessionId !== owner.sessionId)
    .sort((left, right) => Date.parse(right.recordedAt ?? "") - Date.parse(left.recordedAt ?? ""))
    .slice(0, 64);
  const sessionFailures = new Map();
  for (const report of previousReports) sessionFailureRows(report, sessionFailures, report.sessionId);
  const currentRows = currentFailures.map((failure) => ({
    failures: [{ category: failure.category, reason: failure.reason, count: failure.currentCount }],
  }));
  for (const row of currentRows) sessionFailureRows(row, sessionFailures, owner.sessionId, true);
  const recurringFailures = [...sessionFailures.values()]
    .filter((failure) => failure.sessions.size >= 2)
    .map((failure) => ({
      category: failure.category,
      reason: failure.reason,
      sessions: failure.sessions.size,
    }))
    .sort((left, right) => left.category.localeCompare(right.category) || left.reason.localeCompare(right.reason))
    .slice(0, MAX_FAILURES);
  const report = {
    version: 1,
    sessionId: owner.sessionId,
    rootSessionId,
    status: "recorded",
    failures: currentFailures.map(({ currentCount, ...failure }) => ({
      ...failure,
      count: currentCount,
    })).sort((left, right) => left.category.localeCompare(right.category) || left.reason.localeCompare(right.reason)),
    recurringFailures,
    wastedEffort: { retryRequests, unresolvedTasks, failedChecks },
    recommendations: recommendationsFor(recurringFailures),
    reviewedSessions: previousReports.length,
    recordedAt: new Date().toISOString(),
  };
  let saved;
  try {
    saved = await saveRetrospective(projectRoot, owner.sessionId, report);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  owner.retrospective = {
    status: saved.status,
    ...(saved.path === undefined ? {} : { path: saved.path }),
    failureCount: report.failures.length,
    recurringFailureCount: recurringFailures.length,
    retryRequests,
    unresolvedTasks,
    failedChecks,
  };
  return owner.retrospective;
}

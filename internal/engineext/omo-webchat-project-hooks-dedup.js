import { createHash, randomUUID } from "node:crypto";
import { link, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ensureProjectStateDirectory, isRecord } from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const ASSIGNMENT_DIRECTORY = [".omo", "webchat", "assignments"];
const DEFAULT_COMPLETED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING_RETENTION_MS = 15 * 60 * 1000;
const MAX_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function retentionMs(options) {
  const value = options.completedRetentionMs;
  return Number.isSafeInteger(value) && value >= 60_000 && value <= MAX_RETENTION_MS
    ? value
    : DEFAULT_COMPLETED_RETENTION_MS;
}

function assignmentText(item) {
  if (!isRecord(item)) return "";
  return typeof item.prompt === "string" ? item.prompt.slice(0, 8 * 1024) : "";
}

function fingerprint(value) {
  const normalized = value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
  return normalized.length === 0 ? undefined : createHash("sha256").update(normalized).digest("hex");
}

function assignmentsFromInput(input) {
  if (!isRecord(input)) return [];
  const items = Array.isArray(input.tasks) ? input.tasks : [input];
  return items.flatMap((item) => {
    const text = assignmentText(item);
    const hash = fingerprint(text);
    return hash === undefined ? [] : [{ text, hash }];
  });
}

function assignmentPath(directory, hash) {
  return join(directory, `${hash}.json`);
}

async function readAssignment(path) {
  try {
    const record = JSON.parse(await readFile(path, "utf8"));
    return isRecord(record) && record.version === 1 ? record : { status: "invalid" };
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return undefined;
    if (error instanceof SyntaxError) return { status: "invalid" };
    throw error;
  }
}

async function removeAssignment(path) {
  try {
    await unlink(path);
  } catch (error) {
    if (!isRecord(error) || error.code !== "ENOENT") throw error;
  }
}

async function createAssignment(directory, record) {
  const path = assignmentPath(directory, record.fingerprint);
  const temporary = join(directory, `.${record.fingerprint}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(record), { flag: "wx", mode: 0o600 });
    try {
      await link(temporary, path);
      return { path, created: true };
    } catch (error) {
      if (isRecord(error) && error.code === "EEXIST") return { path, created: false };
      throw error;
    }
  } finally {
    await removeAssignment(temporary);
  }
}

async function replaceAssignment(path, record) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(record), { flag: "wx", mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await removeAssignment(temporary);
  }
}

async function assignmentDirectory(cwd) {
  return ensureProjectStateDirectory({
    projectRoot: projectRootForTaskSession(cwd),
    segments: ASSIGNMENT_DIRECTORY,
    modes: [0o755, 0o755, 0o770, 0o700],
  });
}

function assignmentRecord({ assignment, owner, status, toolCallId }) {
  const now = Date.now();
  return {
    version: 1,
    fingerprint: assignment.hash,
    status,
    parentSessionId: owner.parentSessionId ?? owner.sessionId,
    sessionId: owner.sessionId,
    taskId: owner.taskId,
    processId: process.pid,
    toolCallId,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

function expired(record, now, options) {
  if (record.status === "pending") {
    return typeof record.createdAtMs !== "number" || now - record.createdAtMs > PENDING_RETENTION_MS;
  }
  if (record.status === "completed") {
    return typeof record.completedAtMs !== "number" || now - record.completedAtMs > retentionMs(options);
  }
  if (record.status === "active" && Number.isSafeInteger(record.processId)) {
    try {
      process.kill(record.processId, 0);
      return false;
    } catch (error) {
      if (isRecord(error) && error.code === "ESRCH") return true;
    }
  }
  return false;
}

function duplicateBlock(record) {
  const status = record.status === "completed" ? "completed" : "active";
  const task = typeof record.taskId === "string" ? ` task ${record.taskId}` : "";
  return {
    block: true,
    reason: `agent-deduplication found an equivalent ${status} assignment${task}`,
  };
}

export async function agentDeduplicationTaskCall(owner, event) {
  if (event.toolName !== "task" || !owner.projectHookConfig?.enabledHooks.has("agent-deduplication")) return undefined;
  const assignments = assignmentsFromInput(event.input);
  if (assignments.length === 0) return undefined;
  if (new Set(assignments.map((assignment) => assignment.hash)).size !== assignments.length) {
    return { block: true, reason: "agent-deduplication found equivalent assignments in this task batch" };
  }
  const state = await assignmentDirectory(owner.cwd);
  if (state === undefined) return { block: true, reason: "agent-deduplication assignment store is unavailable" };
  const options = owner.projectHookConfig.options["agent-deduplication"] ?? {};
  const created = [];
  for (const assignment of assignments) {
    const path = assignmentPath(state.directory, assignment.hash);
    let existing = await readAssignment(path);
    if (existing !== undefined && expired(existing, Date.now(), options)) {
      await removeAssignment(path);
      existing = undefined;
    }
    if (existing?.status === "completed" && options.allowCompletedDuplicates === true) {
      await removeAssignment(path);
      existing = undefined;
    }
    if (existing !== undefined) {
      for (const createdPath of created) await removeAssignment(createdPath);
      return duplicateBlock(existing);
    }
    const result = await createAssignment(state.directory, assignmentRecord({
      assignment,
      owner,
      status: "pending",
      toolCallId: event.toolCallId,
    }));
    if (!result.created) {
      const raced = await readAssignment(path);
      for (const createdPath of created) await removeAssignment(createdPath);
      return duplicateBlock(raced ?? { status: "active" });
    }
    created.push(result.path);
  }
  owner.pendingAssignmentCalls ??= new Map();
  owner.pendingAssignmentCalls.set(event.toolCallId, created);
  return undefined;
}

export async function claimAgentAssignment(owner, prompt, cwd, options) {
  const assignment = { hash: fingerprint(typeof prompt === "string" ? prompt.slice(0, 8 * 1024) : "") };
  if (assignment.hash === undefined) return { details: { hookId: "agent-deduplication", status: "skipped" }, content: "" };
  const state = await assignmentDirectory(cwd);
  if (state === undefined) {
    return {
      duplicate: true,
      details: { hookId: "agent-deduplication", status: "blocked", fingerprint: assignment.hash.slice(0, 12) },
      content: "Agent deduplication could not open its safe assignment store; this child will not start.",
    };
  }
  const path = assignmentPath(state.directory, assignment.hash);
  let existing = await readAssignment(path);
  if (existing !== undefined && expired(existing, Date.now(), options)) {
    await removeAssignment(path);
    existing = undefined;
  }
  if (existing?.status === "completed" && options.allowCompletedDuplicates === true) {
    await removeAssignment(path);
    existing = undefined;
  }
  if (existing?.status === "pending" && existing.parentSessionId === owner.parentSessionId) {
    const active = {
      ...existing,
      status: "active",
      sessionId: owner.sessionId,
      taskId: owner.taskId,
      processId: process.pid,
      updatedAtMs: Date.now(),
    };
    await replaceAssignment(path, active);
    owner.assignmentRecordPath = path;
    owner.assignmentFingerprint = assignment.hash;
    return {
      details: { hookId: "agent-deduplication", status: "active", fingerprint: assignment.hash.slice(0, 12), taskId: owner.taskId },
      content: `Assignment registered as active (${assignment.hash.slice(0, 12)}).`,
    };
  }
  if (existing?.status === "active" && existing.taskId === owner.taskId
    && existing.parentSessionId === owner.parentSessionId) {
    owner.assignmentRecordPath = path;
    owner.assignmentFingerprint = assignment.hash;
    return { details: { hookId: "agent-deduplication", status: "active", fingerprint: assignment.hash.slice(0, 12), taskId: owner.taskId }, content: "" };
  }
  if (existing !== undefined) {
    return {
      duplicate: true,
      details: {
        hookId: "agent-deduplication",
        status: `duplicate-${existing.status === "completed" ? "completed" : "active"}`,
        fingerprint: assignment.hash.slice(0, 12),
        taskId: existing.taskId,
      },
      content: `This assignment matches an ${existing.status === "completed" ? "completed" : "active"} task${existing.taskId ? ` (${existing.taskId})` : ""}; do not repeat the work.`,
    };
  }
  const result = await createAssignment(state.directory, assignmentRecord({
    assignment,
    owner,
    status: "active",
  }));
  if (!result.created) {
    const raced = await readAssignment(path);
    return {
      duplicate: true,
      details: { hookId: "agent-deduplication", status: "duplicate-active", fingerprint: assignment.hash.slice(0, 12), taskId: raced?.taskId },
      content: `This assignment matches an active task${raced?.taskId ? ` (${raced.taskId})` : ""}; do not repeat the work.`,
    };
  }
  owner.assignmentRecordPath = path;
  owner.assignmentFingerprint = assignment.hash;
  return {
    details: { hookId: "agent-deduplication", status: "active", fingerprint: assignment.hash.slice(0, 12), taskId: owner.taskId },
    content: `Assignment registered as active (${assignment.hash.slice(0, 12)}).`,
  };
}

export async function settleAgentDeduplicationTaskCall(owner, event) {
  if (event.toolName !== "task" || event.isError !== true) return;
  const paths = owner.pendingAssignmentCalls?.get(event.toolCallId) ?? [];
  for (const path of paths) {
    const record = await readAssignment(path);
    if (record?.status === "pending" && record.parentSessionId === owner.sessionId
      && record.toolCallId === event.toolCallId) {
      await removeAssignment(path);
    }
  }
  owner.pendingAssignmentCalls?.delete(event.toolCallId);
}

export async function finishAgentDeduplicationSession(owner) {
  for (const [toolCallId, paths] of owner.pendingAssignmentCalls ?? []) {
    for (const path of paths) {
      const record = await readAssignment(path);
      if (record?.status === "pending" && record.parentSessionId === owner.sessionId
        && record.toolCallId === toolCallId) {
        await removeAssignment(path);
      }
    }
  }
  owner.pendingAssignmentCalls?.clear();
  const path = owner.assignmentRecordPath;
  if (path === undefined) return;
  const record = await readAssignment(path);
  if (record?.status !== "active" || record.sessionId !== owner.sessionId || record.taskId !== owner.taskId) return;
  if (!owner.agentSettled) {
    await removeAssignment(path);
    return;
  }
  await replaceAssignment(path, {
    ...record,
    status: "completed",
    completedAtMs: Date.now(),
    updatedAtMs: Date.now(),
  });
}

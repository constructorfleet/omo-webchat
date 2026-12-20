import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const RECONCILIATION_DIRECTORY_SEGMENTS = [".omo", "webchat", "reconciliations"];
const SUCCESS_KINDS = new Set(["already-applied", "applied", "branch-merged", "no-changes"]);
const PRESERVED_KINDS = new Set(["branch-merge-failed", "not-applied", "retained"]);

function taskRecords(details) {
  if (!isRecord(details)) return [];
  if (typeof details.task_id === "string") return [details];
  for (const field of ["tasks", "results", "children"]) {
    if (Array.isArray(details[field])) {
      return details[field].filter((record) => isRecord(record) && typeof record.task_id === "string");
    }
  }
  return [];
}

function mergeStatus(kind) {
  if (SUCCESS_KINDS.has(kind)) return kind === "no-changes" ? "no-changes" : "reconciled";
  if (PRESERVED_KINDS.has(kind)) return "preserved";
  return "unavailable";
}

function mergeRecord(owner, task, merge) {
  const mergeResult = {
    kind: merge.kind,
    changesApplied: merge.changesApplied,
    ...(typeof merge.branchName === "string" ? { branchName: redactContext(merge.branchName).slice(0, 512) } : {}),
    ...(typeof merge.patchPath === "string" ? { patchPath: redactContext(merge.patchPath).slice(0, 1024) } : {}),
    ...(typeof merge.summaryPath === "string" ? { summaryPath: redactContext(merge.summaryPath).slice(0, 1024) } : {}),
    ...(typeof merge.conflict === "string" ? { conflict: redactContext(merge.conflict).slice(0, 2048) } : {}),
    ...(typeof merge.manualCommand === "string" ? { manualCommand: redactContext(merge.manualCommand).slice(0, 1024) } : {}),
    ...(Number.isSafeInteger(merge.filesChanged) ? { filesChanged: merge.filesChanged } : {}),
    ...(merge.partial === true ? { partial: true } : {}),
    ...(Array.isArray(merge.nestedPatchPaths)
      ? { nestedPatchPaths: merge.nestedPatchPaths.filter((path) => typeof path === "string").slice(0, 16).map((path) => redactContext(path).slice(0, 1024)) }
      : {}),
  };
  return {
    version: 1,
    taskId: task.task_id,
    parentSessionId: owner.sessionId,
    rootSessionId: owner.rootSessionId,
    status: mergeStatus(merge.kind),
    mergeKind: mergeResult.kind,
    changesApplied: mergeResult.changesApplied,
    mergeResult,
    ...(typeof task.status === "string" ? { taskStatus: task.status } : {}),
    ...(mergeResult.branchName === undefined ? {} : { branchName: mergeResult.branchName }),
    ...(mergeResult.patchPath === undefined ? {} : { patchPath: mergeResult.patchPath }),
    ...(mergeResult.summaryPath === undefined ? {} : { summaryPath: mergeResult.summaryPath }),
    ...(mergeResult.conflict === undefined ? {} : { conflict: mergeResult.conflict }),
    ...(mergeResult.manualCommand === undefined ? {} : { manualCommand: mergeResult.manualCommand }),
    ...(mergeResult.filesChanged === undefined ? {} : { filesChanged: mergeResult.filesChanged }),
    ...(mergeResult.partial === undefined ? {} : { partial: mergeResult.partial }),
    ...(mergeResult.nestedPatchPaths === undefined ? {} : { nestedPatchPaths: mergeResult.nestedPatchPaths }),
    recordedAt: new Date().toISOString(),
  };
}

async function saveReconciliation(projectRoot, record) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: RECONCILIATION_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${record.taskId}.json`);
  const temporary = join(state.directory, `.${record.taskId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(record, null, 2), { flag: "wx", mode: 0o600 });
    await rename(temporary, destination);
    return {
      status: "saved",
      path: relative(state.root, destination).replaceAll("\\", "/"),
    };
  } finally {
    try {
      await unlink(temporary);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") throw error;
    }
  }
}

export async function worktreeReconcileToolResult(owner, event) {
  if (event.toolName !== "task" || !owner.projectHookConfig?.enabledHooks.has("worktree-reconcile")) return undefined;
  const records = taskRecords(event.details);
  const reconciliations = [];
  const projectRoot = projectRootForTaskSession(owner.cwd);
  for (const task of records) {
    const merge = task.isolation?.merge_result;
    if (!isRecord(merge) || typeof merge.kind !== "string"
      || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(task.task_id)) continue;
    const record = mergeRecord(owner, task, merge);
    let saved;
    try {
      saved = await saveReconciliation(projectRoot, record);
    } catch (error) {
      if (!isRecord(error) || typeof error.code !== "string") throw error;
      saved = { status: "failed" };
    }
    reconciliations.push({
      taskId: task.task_id,
      status: record.status,
      mergeKind: record.mergeKind,
      changesApplied: record.changesApplied,
      ...(record.branchName === undefined ? {} : { branchName: record.branchName }),
      ...(record.patchPath === undefined ? {} : { patchPath: record.patchPath }),
      ...(record.summaryPath === undefined ? {} : { summaryPath: record.summaryPath }),
      ...(record.conflict === undefined ? {} : { conflict: record.conflict }),
      ...(record.filesChanged === undefined ? {} : { filesChanged: record.filesChanged }),
      recordStatus: saved.status,
      ...(saved.path === undefined ? {} : { recordPath: saved.path }),
    });
  }
  if (reconciliations.length === 0) return undefined;
  const content = reconciliations.map((record) => record.status === "preserved"
    ? `Task ${record.taskId} has an isolated-worktree conflict; OmO preserved its branch/patch for manual review${record.patchPath === undefined ? "" : ` at ${record.patchPath}`}.`
    : `Task ${record.taskId} isolation result: ${record.status} (${record.mergeKind}).`,
  );
  return {
    content: [
      ...(Array.isArray(event.content) ? event.content : []),
      ...content.map((text) => ({ type: "text", text })),
    ],
    details: {
      ...(!isRecord(event.details) ? {} : event.details),
      ...(reconciliations.length === 1
        ? { worktreeReconciliation: reconciliations[0] }
        : { worktreeReconciliations: reconciliations }),
    },
    ...(event.structuredContent === undefined ? {} : { structuredContent: event.structuredContent }),
  };
}

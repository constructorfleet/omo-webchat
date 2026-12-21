import { randomUUID } from "node:crypto";
import { lstat, open, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  parseProjectCommands,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";

const FINAL_QUALITY_DIRECTORY_SEGMENTS = [".omo", "webchat", "final-quality"];
const MAX_STATE_RECORD_BYTES = 64 * 1024;
const MAX_STATE_RECORDS = 128;
const MAX_CHILD_TASKS = 64;
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 300_000;
const DEFAULT_OUTPUT_BYTES = 4 * 1024;
const MAX_OUTPUT_BYTES = 16 * 1024;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function isAbsolute(path) {
  return path.startsWith(sep);
}

function cleanText(value, limit = 512) {
  return typeof value === "string" ? redactContext(value.trim()).slice(0, limit) : "";
}

async function readSessionRecords(projectRoot, directoryName, sessionId, issues) {
  const root = await realpath(projectRoot);
  let directory = root;
  for (const segment of [".omo", "webchat", directoryName]) {
    const path = join(directory, segment);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") return [];
      if (isRecord(error) && error.code === "EACCES") {
        issues.push({ code: "final_quality_state_unreadable", source: directoryName });
        return [];
      }
      throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) {
      issues.push({ code: "final_quality_state_rejected", source: directoryName });
      return [];
    }
    directory = await realpath(path);
    if (!within(root, directory)) {
      issues.push({ code: "final_quality_state_rejected", source: directoryName });
      return [];
    }
  }
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES" || error.code === "ENOTDIR")) {
      issues.push({ code: "final_quality_state_unreadable", source: directoryName });
      return [];
    }
    throw error;
  }
  if (entries.length > MAX_STATE_RECORDS) issues.push({ code: "final_quality_scan_limited", source: directoryName });
  const records = [];
  for (const entry of entries.slice(0, MAX_STATE_RECORDS)) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(directory, entry.name);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      if (isRecord(error) && error.code === "EACCES") continue;
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_STATE_RECORD_BYTES) continue;
    let file;
    try {
      file = await open(path, "r");
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) continue;
      throw error;
    }
    try {
      const current = await file.stat();
      if (!current.isFile() || current.size > MAX_STATE_RECORD_BYTES) continue;
      const buffer = Buffer.alloc(MAX_STATE_RECORD_BYTES + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead > MAX_STATE_RECORD_BYTES) continue;
      try {
        const record = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
        if (isRecord(record) && record.rootSessionId === sessionId) records.push(record);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    } finally {
      await file.close();
    }
  }
  return records;
}

async function integratedChildTasks(projectRoot, sessionId, issues) {
  const handoffs = await readSessionRecords(projectRoot, "handoffs", sessionId, issues);
  const checkpoints = await readSessionRecords(projectRoot, "checkpoints", sessionId, issues);
  const tasks = handoffs.map((record) => ({
    taskId: record.taskId,
    outcome: record.outcome ?? "unreported",
    summary: cleanText(record.summary),
    unresolved: Array.isArray(record.unresolved) ? record.unresolved.slice(0, 8).map((item) => cleanText(item, 256)) : [],
  }));
  for (const record of checkpoints) {
    if (tasks.some((task) => task.taskId === record.taskId)) continue;
    tasks.push({
      taskId: record.taskId,
      outcome: record.status,
      summary: cleanText(record.summary),
      unresolved: [],
    });
  }
  return tasks.slice(0, MAX_CHILD_TASKS);
}

async function saveReport(projectRoot, sessionId, report) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: FINAL_QUALITY_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${sessionId}.json`);
  const temporary = join(state.directory, `.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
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

export async function finalQualityGateBeforeShutdown(owner) {
  const options = owner.finalQualityGateOptions;
  if (options === undefined || owner.parentSessionId !== undefined || owner.cwd === undefined
    || typeof owner.sessionId !== "string") return undefined;
  const parsed = parseProjectCommands({
    cwd: owner.cwd,
    field: "qualityCommands",
    value: options.qualityCommands,
  });
  const issues = [...parsed.issues];
  const commands = [];
  const timeoutMs = Number.isInteger(options.timeoutMs)
    ? Math.max(1000, Math.min(options.timeoutMs, MAX_TIMEOUT_MS))
    : DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = Number.isInteger(options.maxOutputBytes)
    ? Math.max(1024, Math.min(options.maxOutputBytes, MAX_OUTPUT_BYTES))
    : DEFAULT_OUTPUT_BYTES;
  for (const command of parsed.commands ?? []) {
    const result = await runProjectCommand({ ...command, timeoutMs, maxOutputBytes, signal: owner.hookSignal });
    commands.push({
      command: command.command,
      status: result.status,
      ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
      output: result.output,
      truncated: result.truncated,
    });
  }
  if (commands.length === 0 && issues.length === 0) issues.push({ code: "quality_commands_missing" });
  const projectRoot = projectRootForTaskSession(owner.cwd);
  const childTasks = await integratedChildTasks(projectRoot, owner.sessionId, issues);
  const failedCommands = commands.some((command) => command.status !== "passed");
  const incompleteChildren = childTasks.some((task) =>
    task.outcome !== "complete" && task.outcome !== "completed" || task.unresolved.length > 0,
  );
  const status = issues.length > 0 || incompleteChildren
    ? failedCommands ? "failed" : "partial"
    : failedCommands ? "failed" : "passed";
  const report = {
    version: 1,
    sessionId: owner.sessionId,
    rootSessionId: owner.sessionId,
    status,
    commands,
    childTasks,
    issues,
    checkedAt: new Date().toISOString(),
  };
  let saved;
  try {
    saved = await saveReport(projectRoot, owner.sessionId, report);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  owner.finalQualityGate = {
    status: saved.status === "saved" ? status : "unavailable",
    ...(saved.path === undefined ? {} : { path: saved.path }),
    commandCount: commands.length,
    failedCommandCount: commands.filter((command) => command.status !== "passed").length,
    childTaskCount: childTasks.length,
    issues,
  };
  return owner.finalQualityGate;
}

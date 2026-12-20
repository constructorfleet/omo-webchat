import { randomUUID } from "node:crypto";
import { lstat, open, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const CHECKPOINT_DIRECTORY_SEGMENTS = [".omo", "webchat", "checkpoints"];
const MAX_RECORD_FILES = 128;
const MAX_RECORD_BYTES = 8 * 1024;
const MAX_UNFINISHED_ITEMS = 12;
const MAX_SUMMARY_LENGTH = 2048;
const INCOMPLETE_STATUSES = new Set(["pending", "running", "partial", "in_progress", "failed", "cancelled", "interrupted"]);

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

function responseOutcome(text) {
  return /(?:^|\n)\s*(?:Outcome|Contract status)\s*:\s*(complete|partial|blocked)\b/i.exec(text)?.[1]?.toLowerCase();
}

function responseSummary(text) {
  const summary = /^\s*summary\s*:\s*(.*)$/im.exec(text)?.[1];
  if (summary !== undefined) return cleanText(summary, 1024);
  return cleanText(text.split(/\r?\n/).find((line) =>
    line.trim().length > 0 && !/^\s*(?:outcome|contract status|acceptance criteria|changes|evidence|unresolved|decisions)\s*:/i.test(line),
  ) ?? "", 1024);
}

function responseUnresolved(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*unresolved\s*:/i.test(line));
  if (start < 0) return [];
  const header = /^\s*unresolved\s*:\s*(.*)$/i.exec(lines[start])?.[1]?.trim() ?? "";
  if (/^(?:none|n\/a|nothing)$/i.test(header)) return [];
  const items = header.length > 0 ? [header] : [];
  const nextSection = /^\s*(?:outcome|contract status|summary|changes|evidence|decisions|acceptance criteria|expected deliverables)\s*:/i;
  for (const line of lines.slice(start + 1)) {
    if (nextSection.test(line)) break;
    const item = line.trim().replace(/^[-*]\s+/, "");
    if (item.length > 0) items.push(item);
    if (items.length >= MAX_UNFINISHED_ITEMS) break;
  }
  return items.slice(0, MAX_UNFINISHED_ITEMS).map((item) => cleanText(item));
}

async function readSessionRecords(projectRoot, directoryName, sessionId) {
  const root = await realpath(projectRoot);
  let directory = root;
  for (const segment of [".omo", "webchat", directoryName]) {
    const path = join(directory, segment);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") return [];
      throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) return [];
    directory = await realpath(path);
    if (!within(root, directory)) return [];
  }
  const entries = await readdir(directory, { withFileTypes: true });
  const records = [];
  for (const entry of entries.slice(0, MAX_RECORD_FILES)) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(directory, entry.name);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_RECORD_BYTES) continue;
    const file = await open(path, "r");
    try {
      const content = Buffer.alloc(MAX_RECORD_BYTES + 1);
      const { bytesRead } = await file.read(content, 0, content.length, 0);
      if (bytesRead > MAX_RECORD_BYTES) continue;
      try {
        const record = JSON.parse(content.subarray(0, bytesRead).toString("utf8"));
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

function validationEntry(details, content) {
  return {
    type: "custom_message",
    customType: "omo-webchat.hook",
    content,
    display: false,
    details,
  };
}

async function saveCheckpoint(projectRoot, taskId, record) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: CHECKPOINT_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${taskId}.json`);
  const temporary = join(state.directory, `.${taskId}.${randomUUID()}.tmp`);
  try {
    const content = Buffer.from(JSON.stringify(record), "utf8");
    if (content.length > MAX_RECORD_BYTES) return { status: "too_large" };
    await writeFile(temporary, content, { flag: "wx", mode: 0o600 });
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

export async function unfinishedWorkBeforeShutdown(owner) {
  if (owner.unfinishedWorkOptions === undefined || owner.parentSessionId !== undefined
    || typeof owner.sessionId !== "string" || !/^chat-[a-f0-9]{32}$/.test(owner.sessionId)
    || typeof owner.cwd !== "string") return undefined;
  const projectRoot = projectRootForTaskSession(owner.cwd);
  const response = owner.lastAssistantResponse ?? "";
  const responseStatus = responseOutcome(response);
  const unresolved = responseUnresolved(response);
  const handoffs = await readSessionRecords(projectRoot, "handoffs", owner.sessionId);
  const priorCheckpoints = await readSessionRecords(projectRoot, "checkpoints", owner.sessionId);
  const tasks = [];
  for (const handoff of handoffs) {
    const taskUnresolved = Array.isArray(handoff.unresolved) ? handoff.unresolved.slice(0, MAX_UNFINISHED_ITEMS).map((item) => cleanText(item)) : [];
    if (handoff.outcome === "complete" && taskUnresolved.length === 0) continue;
    tasks.push({
      taskId: cleanText(handoff.taskId, 128),
      status: cleanText(handoff.outcome ?? "partial", 32),
      summary: cleanText(handoff.summary, 512),
      unresolved: taskUnresolved,
    });
  }
  for (const checkpoint of priorCheckpoints) {
    if (checkpoint.taskId === `session-${owner.sessionId}` || !INCOMPLETE_STATUSES.has(checkpoint.status)
      || tasks.some((task) => task.taskId === checkpoint.taskId)) continue;
    tasks.push({
      taskId: cleanText(checkpoint.taskId, 128),
      status: cleanText(checkpoint.status, 32),
      summary: cleanText(checkpoint.summary, 512),
      unresolved: [],
    });
  }
  const interrupted = owner.lastAgentEnd?.aborted === true;
  const status = responseStatus === "blocked" || tasks.some((task) => task.status === "failed" || task.status === "blocked")
    ? "failed"
    : responseStatus === "partial" || unresolved.length > 0 || tasks.length > 0 || interrupted
      ? interrupted && owner.lastAgentEnd?.abortSource === "user" ? "cancelled" : interrupted ? "interrupted" : "partial"
      : "completed";
  const sessionTaskId = `session-${owner.sessionId}`;
  const summary = cleanText([
    owner.sessionObjective ? `Objective: ${owner.sessionObjective}` : "",
    responseSummary(response) ? `Progress: ${responseSummary(response)}` : "",
    unresolved.length > 0 ? `Unresolved: ${unresolved.join("; ")}` : "",
    tasks.length > 0 ? `Incomplete child tasks: ${tasks.map((task) =>
      `${task.taskId} (${task.status})${task.summary ? `: ${task.summary}` : ""}${task.unresolved.length > 0 ? `; unresolved: ${task.unresolved.join(", ")}` : ""}`,
    ).join("; ")}` : "",
  ].filter(Boolean).join("\n"), MAX_SUMMARY_LENGTH);
  const existingRootCheckpoint = priorCheckpoints.some((checkpoint) => checkpoint.taskId === sessionTaskId);
  if (status === "completed" && !existingRootCheckpoint) {
    owner.unfinishedWork = { status: "none", taskCount: 0 };
    return owner.unfinishedWork;
  }
  const record = {
    version: 1,
    sessionId: owner.sessionId,
    rootSessionId: owner.sessionId,
    taskId: sessionTaskId,
    status,
    updatedAt: new Date().toISOString(),
    summary,
    objective: cleanText(owner.sessionObjective ?? "", 512),
    unresolved,
    tasks,
  };
  let saved;
  try {
    saved = await saveCheckpoint(projectRoot, sessionTaskId, record);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  owner.unfinishedWork = {
    status: saved.status,
    taskCount: tasks.length,
    ...(saved.path === undefined ? {} : { checkpointPath: saved.path }),
    issues: saved.status === "saved" ? [] : [{ code: `unfinished_work_${saved.status}` }],
  };
  return owner.unfinishedWork;
}

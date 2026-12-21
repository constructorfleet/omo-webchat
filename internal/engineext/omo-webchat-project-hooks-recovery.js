import { open, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { isRecord, redactContext } from "./omo-webchat-project-hooks-utils.js";

const CHECKPOINT_DIRECTORY = ".omo/webchat/checkpoints";
const CHECKPOINT_FILE_LIMIT = 8 * 1024;
const CHECKPOINT_SCAN_LIMIT = 256;
const CHECKPOINT_STATUSES = new Set(["pending", "running", "partial", "in_progress", "failed", "cancelled", "interrupted", "completed"]);

export async function sessionRecovery(projectRoot, options) {
  const issues = [];
  let root;
  try {
    root = await realpath(projectRoot);
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) {
      return { details: { hookId: "session-recovery", status: "empty", checkpoints: [], issues: [] }, content: "" };
    }
    throw error;
  }
  const checkpointPath = join(root, CHECKPOINT_DIRECTORY);
  let directory;
  try {
    directory = await realpath(checkpointPath);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      return { details: { hookId: "session-recovery", status: "empty", checkpoints: [], issues: [] }, content: "" };
    }
    if (isRecord(error) && error.code === "EACCES") {
      return { details: { hookId: "session-recovery", status: "partial", checkpoints: [], issues: [{ code: "checkpoint_store_unreadable" }] }, content: "" };
    }
    throw error;
  }
  const directoryRelative = relative(root, directory);
  if (directoryRelative === ".." || directoryRelative.startsWith(`..${sep}`) || isAbsolute(directoryRelative)) {
    return { details: { hookId: "session-recovery", status: "partial", checkpoints: [], issues: [{ code: "checkpoint_store_path_rejected" }] }, content: "" };
  }

  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES" || error.code === "ENOTDIR")) {
      return { details: { hookId: "session-recovery", status: "partial", checkpoints: [], issues: [{ code: "checkpoint_store_unreadable" }] }, content: "" };
    }
    throw error;
  }
  const maxCheckpoints = Number.isInteger(options.maxCheckpoints)
    ? Math.max(1, Math.min(options.maxCheckpoints, 20))
    : 8;
  const files = entries
    .filter((entry) => entry.isFile() && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.json$/.test(entry.name))
    .slice(0, CHECKPOINT_SCAN_LIMIT);
  if (entries.length > files.length && entries.length > CHECKPOINT_SCAN_LIMIT) {
    issues.push({ code: "checkpoint_scan_limited", limit: CHECKPOINT_SCAN_LIMIT });
  }
  const checkpoints = [];
  for (const entry of files) {
    let file;
    try {
      file = await open(join(directory, entry.name), "r");
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) {
        issues.push({ code: "checkpoint_file_unreadable", name: entry.name });
        continue;
      }
      throw error;
    }
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > CHECKPOINT_FILE_LIMIT) {
        issues.push({ code: "checkpoint_file_invalid", name: entry.name });
        continue;
      }
      const buffer = Buffer.alloc(info.size + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      const record = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
      const taskId = entry.name.slice(0, -".json".length);
      if (!isRecord(record) || record.version !== 1 || record.taskId !== taskId
        || typeof record.sessionId !== "string" || record.sessionId.length > 128
        || !CHECKPOINT_STATUSES.has(record.status) || typeof record.summary !== "string"
        || typeof record.updatedAt !== "string" || !Number.isFinite(Date.parse(record.updatedAt))) {
        issues.push({ code: "checkpoint_record_invalid", name: entry.name });
        continue;
      }
      if (record.status === "completed") continue;
      checkpoints.push({
        sessionId: record.sessionId,
        taskId,
        status: record.status,
        updatedAt: record.updatedAt,
        summary: redactContext(record.summary).slice(0, 2048),
      });
    } catch (error) {
      if (error instanceof SyntaxError) {
        issues.push({ code: "checkpoint_record_invalid", name: entry.name });
        continue;
      }
      throw error;
    } finally {
      await file.close();
    }
  }

  checkpoints.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const selected = checkpoints.slice(0, maxCheckpoints);
  const details = {
    hookId: "session-recovery",
    status: selected.length === 0 ? issues.length > 0 ? "partial" : "empty" : issues.length > 0 ? "partial" : "recovered",
    checkpoints: selected,
    issues,
  };
  return {
    details,
    content: selected.length === 0
      ? ""
      : `Unfinished work recovered from earlier project sessions:\n${selected.map((checkpoint) =>
        `- ${checkpoint.taskId} (${checkpoint.status}, ${checkpoint.sessionId}): ${checkpoint.summary}`,
      ).join("\n")}\nReview these checkpoints and continue only work that is still relevant.`,
  };
}

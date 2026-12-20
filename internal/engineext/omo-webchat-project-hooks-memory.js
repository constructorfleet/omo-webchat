import { createHash, randomUUID } from "node:crypto";
import { lstat, open, readdir, realpath, link, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const DECISION_DIRECTORY = ".omo/webchat/decisions";
const MEMORY_DIRECTORY_SEGMENTS = [".omo", "memory"];
const MAX_DECISION_FILES = 128;
const MAX_DECISION_FILE_BYTES = 32 * 1024;
const MAX_DECISIONS = 32;
const MAX_DECISION_TEXT = 1200;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function cleanText(value) {
  return typeof value === "string" ? redactContext(value.trim()).slice(0, MAX_DECISION_TEXT) : "";
}

async function readDecisionRecords(projectRoot, sessionId, issues) {
  const root = await realpath(projectRoot);
  let directory = root;
  for (const segment of DECISION_DIRECTORY.split("/")) {
    const path = join(directory, segment);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") return [];
      if (isRecord(error) && error.code === "EACCES") {
        issues.push({ code: "decision_store_unreadable" });
        return [];
      }
      throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) {
      issues.push({ code: "decision_store_path_rejected" });
      return [];
    }
    directory = await realpath(path);
    if (!within(root, directory)) {
      issues.push({ code: "decision_store_path_rejected" });
      return [];
    }
  }
  const entries = await readdir(directory, { withFileTypes: true });
  if (entries.length > MAX_DECISION_FILES) issues.push({ code: "decision_scan_limited" });
  const records = [];
  for (const entry of entries.slice(0, MAX_DECISION_FILES)) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(directory, entry.name);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      if (isRecord(error) && error.code === "EACCES") {
        issues.push({ code: "decision_record_unreadable" });
        continue;
      }
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_DECISION_FILE_BYTES) continue;
    let file;
    try {
      file = await open(path, "r");
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      if (isRecord(error) && error.code === "EACCES") {
        issues.push({ code: "decision_record_unreadable" });
        continue;
      }
      throw error;
    }
    try {
      const current = await file.stat();
      if (!current.isFile() || current.size > MAX_DECISION_FILE_BYTES) continue;
      const buffer = Buffer.alloc(MAX_DECISION_FILE_BYTES + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead > MAX_DECISION_FILE_BYTES) continue;
      let record;
      try {
        record = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
      if (isRecord(record) && record.rootSessionId === sessionId && record.status === "validated"
        && Array.isArray(record.decisions)) records.push(record);
    } finally {
      await file.close();
    }
  }
  return records;
}

async function verifySource(root, value) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 512
    || isAbsolute(value) || /^[a-z]:/i.test(value) || value.includes("\\")) return false;
  const path = value.replace(/:\d+(?::\d+)?$/, "");
  const parts = path.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) return false;
  let current = root;
  for (const [index, part] of parts.entries()) {
    const candidate = join(current, part);
    let info;
    try {
      info = await lstat(candidate);
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) return false;
      throw error;
    }
    if (info.isSymbolicLink() || index < parts.length - 1 && !info.isDirectory()
      || index === parts.length - 1 && !info.isFile()) return false;
    current = await realpath(candidate);
    if (!within(root, current)) return false;
  }
  return true;
}

function decisionIdentity(decision, rationale, sources) {
  return createHash("sha256")
    .update(JSON.stringify([decision, rationale, [...sources].sort()]))
    .digest("hex")
    .slice(0, 24);
}

function decisionMarkdown(sessionId, taskId, decision, rationale, sources) {
  return [
    "---",
    "type: architectural-decision",
    "status: validated",
    `source_session: ${sessionId}`,
    `source_task: ${taskId}`,
    "---",
    "",
    `# ${decision}`,
    "",
    `Rationale: ${rationale}`,
    "",
    "Verified sources:",
    ...sources.map((source) => `- ${source}`),
    "",
  ].join("\n");
}

async function promoteDecision(projectRoot, sessionId, taskId, decision, rationale, sources) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: MEMORY_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const id = decisionIdentity(decision, rationale, sources);
  const destination = join(state.directory, `decision-${id}.md`);
  const temporary = join(state.directory, `.decision-${id}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, decisionMarkdown(sessionId, taskId, decision, rationale, sources), {
      flag: "wx",
      mode: 0o600,
    });
    try {
      await link(temporary, destination);
      return {
        status: "promoted",
        path: relative(state.root, destination).replaceAll("\\", "/"),
      };
    } catch (error) {
      if (isRecord(error) && error.code === "EEXIST") {
        return {
          status: "existing",
          path: relative(state.root, destination).replaceAll("\\", "/"),
        };
      }
      throw error;
    }
  } finally {
    try {
      await unlink(temporary);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") throw error;
    }
  }
}

export async function memoryConsolidationBeforeShutdown(owner) {
  if (owner.memoryConsolidationOptions === undefined || owner.parentSessionId !== undefined
    || typeof owner.sessionId !== "string" || !/^chat-[a-f0-9]{32}$/.test(owner.sessionId)
    || typeof owner.cwd !== "string") return undefined;
  if (owner.finalQualityGateOptions !== undefined && owner.finalQualityGate?.status !== "passed") {
    owner.memoryConsolidation = {
      status: "deferred",
      promoted: 0,
      skipped: 0,
      issues: [{ code: "final_quality_gate_not_passed" }],
    };
    return owner.memoryConsolidation;
  }
  const projectRoot = projectRootForTaskSession(owner.cwd);
  const sourceRoot = await realpath(owner.cwd);
  const issues = [];
  const records = await readDecisionRecords(projectRoot, owner.sessionId, issues);
  const promoted = [];
  let skipped = 0;
  for (const record of records) {
    for (const item of record.decisions.slice(0, MAX_DECISIONS)) {
      const decision = cleanText(item?.decision);
      const rationale = cleanText(item?.rationale);
      const sources = Array.isArray(item?.sources) ? item.sources : [];
      if (decision.length === 0 || rationale.length === 0 || sources.length === 0) {
        skipped++;
        issues.push({ code: "decision_memory_fields_missing", taskId: record.taskId });
        continue;
      }
      const verifiedSources = [];
      for (const source of sources) {
        if (!isRecord(source) || source.status !== "verified"
          || !await verifySource(sourceRoot, source.path)) {
          verifiedSources.length = 0;
          break;
        }
        verifiedSources.push(cleanText(source.path, 512));
      }
      if (verifiedSources.length === 0) {
        skipped++;
        issues.push({ code: "decision_memory_sources_unavailable", taskId: record.taskId });
        continue;
      }
      let result;
      try {
        result = await promoteDecision(projectRoot, owner.sessionId, record.taskId, decision, rationale, verifiedSources);
      } catch (error) {
        if (!isRecord(error) || typeof error.code !== "string") throw error;
        result = { status: "failed" };
      }
      promoted.push({
        taskId: record.taskId,
        decision,
        status: result.status,
        ...(result.path === undefined ? {} : { path: result.path }),
      });
      if (result.status !== "promoted" && result.status !== "existing") {
        issues.push({ code: `decision_memory_${result.status}`, taskId: record.taskId });
      }
    }
  }
  const status = issues.length > 0 ? promoted.length > 0 ? "partial" : "unavailable"
    : promoted.some((item) => item.status === "promoted") ? "promoted"
      : promoted.length > 0 ? "unchanged" : "empty";
  owner.memoryConsolidation = { status, promoted: promoted.length, skipped };
  return owner.memoryConsolidation;
}

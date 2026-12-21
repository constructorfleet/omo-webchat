import { randomUUID } from "node:crypto";
import { lstat, open, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const DIGEST_DIRECTORY_SEGMENTS = [".omo", "webchat", "digests"];
const RECORD_DIRECTORY_NAMES = ["handoffs", "decisions", "checkpoints", "reconciliations"];
const MAX_RECORD_FILES = 128;
const MAX_RECORD_BYTES = 64 * 1024;
const MAX_DIGEST_TEXT = 2048;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function cleanText(value, limit = 512) {
  return typeof value === "string" ? redactContext(value.trim()).slice(0, limit) : "";
}

function responseSection(text, label) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^\\s*${label}\\s*:`, "i").test(line));
  if (start < 0) return [];
  const header = new RegExp(`^\\s*${label}\\s*:\\s*(.*)$`, "i").exec(lines[start]);
  const values = [];
  const first = header?.[1]?.trim() ?? "";
  if (first.length > 0 && !/^(?:none|n\/a|nothing)$/i.test(first)) values.push(first);
  const nextSection = /^\s*(?:outcome|contract status|summary|changes|evidence|unresolved|decisions|acceptance criteria|expected deliverables)\s*:/i;
  for (const line of lines.slice(start + 1)) {
    if (nextSection.test(line)) break;
    const item = line.trim().replace(/^[-*]\s+/, "");
    if (item.length > 0) values.push(item);
    if (values.length >= 16) break;
  }
  return values.slice(0, 16).map((value) => cleanText(value));
}

export function sessionOutcome(text, owner) {
  const value = /(?:^|\n)\s*(?:Outcome|Contract status)\s*:\s*(complete|partial|blocked)\b/i.exec(text)?.[1]?.toLowerCase();
  if (value !== undefined) return value;
  if (owner.lastAgentEnd?.aborted === true) return "interrupted";
  if (owner.lastAgentEnd?.deadline !== undefined) return "interrupted";
  return "unreported";
}

async function readRecords(projectRoot, directoryName, sessionId, issues) {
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
        issues.push({ code: "digest_source_unreadable", source: directoryName });
        return [];
      }
      throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) {
      issues.push({ code: "digest_source_rejected", source: directoryName });
      return [];
    }
    directory = await realpath(path);
    if (!within(root, directory)) {
      issues.push({ code: "digest_source_rejected", source: directoryName });
      return [];
    }
  }
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) {
      issues.push({ code: "digest_source_unreadable", source: directoryName });
      return [];
    }
    throw error;
  }
  if (entries.length > MAX_RECORD_FILES) issues.push({ code: "digest_scan_limited", source: directoryName });
  const records = [];
  for (const entry of entries.slice(0, MAX_RECORD_FILES)) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(directory, entry.name);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      if (isRecord(error) && error.code === "EACCES") {
        issues.push({ code: "digest_record_unreadable", source: directoryName });
        continue;
      }
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_RECORD_BYTES) continue;
    let file;
    try {
      file = await open(path, "r");
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      if (isRecord(error) && error.code === "EACCES") {
        issues.push({ code: "digest_record_unreadable", source: directoryName });
        continue;
      }
      throw error;
    }
    try {
      const current = await file.stat();
      if (!current.isFile() || current.size > MAX_RECORD_BYTES) continue;
      const content = Buffer.alloc(MAX_RECORD_BYTES + 1);
      const { bytesRead } = await file.read(content, 0, content.length, 0);
      if (bytesRead > MAX_RECORD_BYTES) continue;
      let record;
      try {
        record = JSON.parse(content.subarray(0, bytesRead).toString("utf8"));
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
      if (isRecord(record) && record.rootSessionId === sessionId) records.push(record);
    } finally {
      await file.close();
    }
  }
  return records;
}

async function collectSessionRecords(projectRoot, sessionId) {
  const issues = [];
  const groups = await Promise.all(RECORD_DIRECTORY_NAMES.map((directory) =>
    readRecords(projectRoot, directory, sessionId, issues),
  ));
  return {
    handoffs: groups[0],
    decisions: groups[1].filter((record) => record.status === "validated"),
    checkpoints: groups[2],
    reconciliations: groups[3],
    issues,
  };
}

async function saveDigest(projectRoot, sessionId, digest) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: DIGEST_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${sessionId}.json`);
  const temporary = join(state.directory, `.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(digest, null, 2), { flag: "wx", mode: 0o600 });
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

export async function sessionDigestBeforeShutdown(owner) {
  if (owner.sessionDigestOptions === undefined || owner.parentSessionId !== undefined
    || typeof owner.sessionId !== "string" || !/^chat-[a-f0-9]{32}$/.test(owner.sessionId)
    || typeof owner.cwd !== "string") return undefined;
  const projectRoot = projectRootForTaskSession(owner.cwd);
  const response = owner.lastAssistantResponse ?? "";
  const summaryLine = /^\s*summary\s*:\s*(.*)$/im.exec(response)?.[1]?.trim();
  const fallbackSummary = response.split(/\r?\n/)
    .find((line) => line.trim().length > 0
      && !/^\s*(?:outcome|contract status|summary|evidence|unresolved|decisions|acceptance criteria)\s*:/i.test(line));
  const records = await collectSessionRecords(projectRoot, owner.sessionId);
  const handoffs = records.handoffs.map((record) => ({
    taskId: record.taskId,
    status: record.outcome ?? "unreported",
    summary: cleanText(record.summary, 1000),
    unresolved: Array.isArray(record.unresolved) ? record.unresolved.slice(0, 8).map((item) => cleanText(item, 256)) : [],
  }));
  const checkpointTasks = records.checkpoints
    .filter((record) => !handoffs.some((handoff) => handoff.taskId === record.taskId))
    .map((record) => ({
      taskId: record.taskId,
      status: record.status,
      summary: cleanText(record.summary, 512),
      unresolved: [],
    }));
  const decisions = records.decisions
    .flatMap((record) => Array.isArray(record.decisions) ? record.decisions : [])
    .map((decision) => ({
      decision: cleanText(decision.decision, 1200),
      rationale: cleanText(decision.rationale, 1200),
      taskId: cleanText(decision.taskId ?? "", 128),
    }))
    .slice(0, 32);
  const reportedDecisions = responseSection(response, "Decisions");
  for (const decision of reportedDecisions.slice(0, 16)) {
    if (!decisions.some((entry) => entry.decision === decision)) {
      decisions.push({ decision, source: "root-session-report" });
    }
  }
  const digest = {
    version: 1,
    sessionId: owner.sessionId,
    objective: cleanText(owner.sessionObjective ?? "", 1024),
    outcome: sessionOutcome(response, owner),
    summary: cleanText(summaryLine ?? fallbackSummary ?? "No final summary was recorded.", MAX_DIGEST_TEXT),
    unresolved: responseSection(response, "Unresolved"),
    childTasks: [...handoffs, ...checkpointTasks].slice(0, 32),
    decisions,
    ...(owner.finalQualityGate === undefined ? {} : { finalQualityGate: owner.finalQualityGate }),
    ...(owner.gitFinalize === undefined ? {} : { gitFinalize: owner.gitFinalize }),
    ...(owner.issueSync === undefined ? {} : { issueSync: owner.issueSync }),
    ...(owner.costReport === undefined ? {} : { costReport: owner.costReport }),
    ...(owner.memoryConsolidation === undefined ? {} : { memoryConsolidation: owner.memoryConsolidation }),
    ...(owner.knowledgeIndex === undefined ? {} : { knowledgeIndex: owner.knowledgeIndex }),
    ...(owner.unfinishedWork === undefined ? {} : { unfinishedWork: owner.unfinishedWork }),
    ...(owner.architectureDrift === undefined ? {} : { architectureDrift: owner.architectureDrift }),
    ...(owner.sessionExport === undefined ? {} : { sessionExport: owner.sessionExport }),
    ...(owner.completionNotify === undefined ? {} : { completionNotify: owner.completionNotify }),
    ...(owner.retrospective === undefined ? {} : { retrospective: owner.retrospective }),
    ...(owner.approvalGate === undefined ? {} : { approvalGate: owner.approvalGate }),
    ...(Array.isArray(owner.hookRunAudit) ? { hookRunAudit: owner.hookRunAudit.slice(-128) } : {}),
    reconciliations: records.reconciliations.map((record) => ({
      taskId: record.taskId,
      status: record.status,
      mergeKind: record.mergeKind,
      ...(record.branchName === undefined ? {} : { branchName: record.branchName }),
      ...(record.patchPath === undefined ? {} : { patchPath: record.patchPath }),
    })).slice(0, 64),
    issues: records.issues,
    recordedAt: new Date().toISOString(),
  };
  let saved;
  try {
    saved = await saveDigest(projectRoot, owner.sessionId, digest);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  owner.sessionDigest = {
    status: saved.status,
    ...(saved.path === undefined ? {} : { path: saved.path }),
    outcome: digest.outcome,
    childTaskCount: digest.childTasks.length,
    decisionCount: digest.decisions.length,
  };
  return owner.sessionDigest;
}

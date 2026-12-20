import { randomUUID } from "node:crypto";
import { lstat, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { finalAssistantText } from "./omo-webchat-project-hooks-contract.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const DECISION_DIRECTORY_SEGMENTS = [".omo", "webchat", "decisions"];
const MAX_DECISIONS = 16;
const MAX_SOURCES_PER_DECISION = 8;
const MAX_DECISION_LENGTH = 1200;

function cleanText(value) {
  return redactContext(value.trim()).slice(0, MAX_DECISION_LENGTH);
}

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function parseDecisionSection(output) {
  const lines = output.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*decisions\s*:/i.test(line));
  if (start < 0) return { found: false, decisions: [] };
  const header = /^\s*decisions\s*:\s*(.*)$/i.exec(lines[start])?.[1]?.trim() ?? "";
  if (/^(?:none|n\/a|no decisions)$/i.test(header)) return { found: true, decisions: [] };
  const decisions = [];
  let current;
  let readingSources = false;
  const finish = () => {
    if (current !== undefined) decisions.push(current);
    current = undefined;
    readingSources = false;
  };
  const topLevel = /^\s*(?:outcome|contract status|summary|changes|evidence|unresolved|acceptance criteria|expected deliverables)\s*:/i;
  for (const rawLine of lines.slice(start + 1)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    if (topLevel.test(line)) break;
    const decision = /^(?:-\s*)?decision\s*:\s*(.*)$/i.exec(line);
    if (decision !== null) {
      finish();
      current = { decision: decision[1].trim(), rationale: "", sources: [] };
      continue;
    }
    if (current === undefined) continue;
    const rationale = /^(?:-\s*)?rationale\s*:\s*(.*)$/i.exec(line);
    if (rationale !== null) {
      current.rationale = rationale[1].trim();
      readingSources = false;
      continue;
    }
    const sources = /^(?:-\s*)?sources\s*:\s*(.*)$/i.exec(line);
    if (sources !== null) {
      readingSources = true;
      if (sources[1].trim().length > 0) {
        current.sources.push(...sources[1].split(",").map((value) => value.trim()).filter(Boolean));
      }
      continue;
    }
    if (readingSources && /^[-*]\s+/.test(line)) {
      current.sources.push(line.replace(/^[-*]\s+/, "").trim());
    }
  }
  finish();
  return { found: true, decisions: decisions.slice(0, MAX_DECISIONS) };
}

function normalizeSourcePath(value) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 512
    || isAbsolute(value) || /^[a-z]:/i.test(value) || value.includes("\\")) return undefined;
  const withoutLine = value.replace(/:\d+(?::\d+)?$/, "");
  const parts = withoutLine.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) return undefined;
  return parts.join("/");
}

async function verifySource(root, value) {
  const path = normalizeSourcePath(value);
  if (path === undefined) return { path: cleanText(String(value)), status: "rejected" };
  let current = root;
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    const candidate = join(current, part);
    let info;
    try {
      info = await lstat(candidate);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") return { path, status: "missing" };
      if (isRecord(error) && error.code === "EACCES") return { path, status: "unavailable" };
      throw error;
    }
    if (info.isSymbolicLink()) return { path, status: "rejected" };
    if (index < parts.length - 1 && !info.isDirectory()) return { path, status: "rejected" };
    if (index === parts.length - 1 && !info.isFile()) return { path, status: "not_regular" };
    try {
      current = await realpath(candidate);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") return { path, status: "missing" };
      if (isRecord(error) && error.code === "EACCES") return { path, status: "unavailable" };
      throw error;
    }
    if (!within(root, current)) return { path, status: "rejected" };
  }
  return { path, status: "verified" };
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

async function saveDecisions(projectRoot, taskId, record) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: DECISION_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${taskId}.json`);
  const temporary = join(state.directory, `.${taskId}.${randomUUID()}.tmp`);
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

export async function decisionExtractionBeforeSettle(owner, event, previousResult) {
  const options = owner.decisionExtractionOptions;
  if (options === undefined || owner.parentSessionId === undefined || event.outcome !== "completed") return undefined;
  if (typeof owner.taskId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(owner.taskId)) {
    return {
      entries: [validationEntry({
        hookId: "decision-extraction",
        status: "unavailable",
        issues: [{ code: "decision_task_id_invalid" }],
      }, "Decision extraction could not identify a safe project record path.")],
    };
  }
  const parsed = parseDecisionSection(finalAssistantText(event));
  if (!parsed.found || parsed.decisions.length === 0) {
    return {
      entries: [validationEntry({
        hookId: "decision-extraction",
        status: "none",
        taskId: owner.taskId,
        decisions: [],
      }, "Decision extraction found no architectural decisions to record.")],
    };
  }
  const root = await realpath(owner.cwd);
  const issues = [];
  const decisions = [];
  for (const [index, parsedDecision] of parsed.decisions.entries()) {
    const decision = cleanText(parsedDecision.decision);
    const rationale = cleanText(parsedDecision.rationale);
    const sources = [];
    if (decision.length === 0) issues.push({ code: "decision_text_missing", decision: index + 1 });
    if (rationale.length === 0) issues.push({ code: "decision_rationale_missing", decision: index + 1 });
    if (parsedDecision.sources.length === 0) {
      issues.push({ code: "decision_sources_missing", decision: index + 1 });
    }
    for (const value of parsedDecision.sources.slice(0, MAX_SOURCES_PER_DECISION)) {
      const source = await verifySource(root, value);
      sources.push(source);
      if (source.status !== "verified") {
        issues.push({ code: `decision_source_${source.status}`, decision: index + 1, path: source.path });
      }
    }
    if (parsedDecision.sources.length > MAX_SOURCES_PER_DECISION) {
      issues.push({ code: "decision_source_count_exceeded", decision: index + 1 });
    }
    decisions.push({ decision, rationale, sources });
  }

  const previousStatuses = (previousResult?.entries ?? [])
    .flatMap((entry) => isRecord(entry.details) ? [entry.details] : [])
    .filter((details) => ["quality-gate", "completion-verification", "regression-detection", "diff-scope-validation"].includes(details.hookId))
    .map((details) => ({ hookId: details.hookId, status: details.status }));
  const validationIssues = issues.length === 0 ? [] : issues;
  const attempts = owner.decisionExtractionAttempts ?? 0;
  const maxCorrections = Number.isSafeInteger(options.maxCorrections)
    ? Math.max(0, Math.min(options.maxCorrections, 2))
    : 1;
  if (validationIssues.length > 0 && attempts < maxCorrections) {
    owner.decisionExtractionAttempts = attempts + 1;
    const details = {
      hookId: "decision-extraction",
      status: "needs-correction",
      taskId: owner.taskId,
      decisions,
      issues: validationIssues,
      attempts: owner.decisionExtractionAttempts,
    };
    return {
      continue: true,
      entries: [validationEntry(
        details,
        `Clarify each architectural decision with a rationale and existing source file(s). Issues: ${validationIssues.map((issue) => issue.code).join(", ")}.`,
      )],
    };
  }

  const status = validationIssues.length === 0 ? "validated" : "unvalidated";
  const record = {
    version: 1,
    taskId: owner.taskId,
    parentSessionId: owner.parentSessionId,
    rootSessionId: owner.rootSessionId,
    status,
    decisions,
    checks: previousStatuses,
    issues: validationIssues,
    recordedAt: new Date().toISOString(),
  };
  let saved;
  try {
    saved = await saveDecisions(projectRootForTaskSession(owner.cwd), owner.taskId, record);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  return {
    entries: [validationEntry({
      hookId: "decision-extraction",
      status: saved.status === "saved" ? status : "partial",
      taskId: owner.taskId,
      decisions,
      checks: previousStatuses,
      issues: [
        ...validationIssues,
        ...(saved.status === "saved" ? [] : [{ code: `decision_record_${saved.status}` }]),
      ],
      ...(saved.path === undefined ? {} : { decisionPath: saved.path }),
    }, `Decision extraction ${status}; record ${saved.status}${saved.path === undefined ? "" : ` at ${saved.path}`}.`)],
  };
}

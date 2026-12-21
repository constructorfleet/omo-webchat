import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { finalAssistantText } from "./omo-webchat-project-hooks-contract.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const HANDOFF_DIRECTORY_SEGMENTS = [".omo", "webchat", "handoffs"];
const MAX_OBJECTIVE_LENGTH = 2048;
const MAX_SUMMARY_LENGTH = 2000;
const MAX_SECTION_ITEMS = 16;
const MAX_SECTION_ITEM_LENGTH = 512;
const MAX_PARENT_RESPONSE_LENGTH = 8 * 1024;

function cleanText(value, limit = MAX_SECTION_ITEM_LENGTH) {
  return redactContext(value.trim()).slice(0, limit);
}

function labelLine(lines, labels) {
  const pattern = new RegExp(`^\\s*(?:${labels.join("|")})\\s*:\\s*(.*)$`, "i");
  return lines.find((line) => pattern.test(line));
}

function sectionItems(lines, label) {
  const pattern = new RegExp(`^\\s*${label}\\s*:\\s*(.*)$`, "i");
  const start = lines.findIndex((line) => pattern.test(line));
  if (start < 0) return { found: false, items: [] };
  const first = pattern.exec(lines[start])?.[1]?.trim() ?? "";
  const items = [];
  if (first.length > 0 && !/^(?:none|n\/a|nothing)$/i.test(first)) items.push(first);
  const nextSection = /^\s*(?:outcome|contract status|summary|changes|evidence|unresolved|acceptance criteria|expected deliverables)\s*:/i;
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index].trim();
    if (line.length === 0) continue;
    if (nextSection.test(line)) break;
    const item = line.replace(/^[-*]\s+/, "").trim();
    if (item.length > 0) items.push(item);
    if (items.length >= MAX_SECTION_ITEMS) break;
  }
  if (items.length === 1 && /^(?:none|n\/a|nothing)$/i.test(items[0])) items.length = 0;
  return {
    found: true,
    items: items.slice(0, MAX_SECTION_ITEMS).map((item) => cleanText(item)),
  };
}

function handoffData(owner, event, previousResult) {
  const output = finalAssistantText(event);
  const lines = output.split(/\r?\n/);
  const outcomeLine = labelLine(lines, ["Outcome", "Contract status"]);
  const outcome = outcomeLine === undefined
    ? undefined
    : /(?:Outcome|Contract status)\s*:\s*(complete|partial|blocked)\b/i.exec(outcomeLine)?.[1]?.toLowerCase();
  const summaryLine = labelLine(lines, ["Summary"]);
  const fallbackSummary = lines.find((line) =>
    line.trim().length > 0
      && !/^\s*(?:outcome|contract status|acceptance criteria|changes|evidence|unresolved|expected deliverables)\s*:/i.test(line)
      && !/^\s*[-*]\s/.test(line),
  );
  const summary = cleanText(
    summaryLine === undefined
      ? fallbackSummary ?? ""
      : summaryLine.replace(/^\s*summary\s*:\s*/i, ""),
    MAX_SUMMARY_LENGTH,
  );
  const evidence = sectionItems(lines, "Evidence");
  const unresolved = sectionItems(lines, "Unresolved");
  const changes = sectionItems(lines, "Changes");
  const issues = [];
  if (outcome === undefined) issues.push("outcome_missing");
  if (summary.length === 0) issues.push("summary_missing");
  if (!evidence.found || evidence.items.length === 0) issues.push("evidence_missing");
  if (!unresolved.found) issues.push("unresolved_missing");
  if (output.length > MAX_PARENT_RESPONSE_LENGTH) issues.push("response_too_long");

  const entries = previousResult?.entries ?? [];
  const checks = [];
  let artifacts = {};
  let changedPaths = [];
  let decisions = [];
  let failure;
  let retryRequest;
  for (const entry of entries) {
    if (!isRecord(entry.details)) continue;
    const details = entry.details;
    if (["quality-gate", "completion-verification", "diff-scope-validation", "regression-detection", "failure-classification", "retry-escalation"].includes(details.hookId)) {
      checks.push({
        hookId: details.hookId,
        status: details.status,
        ...(Array.isArray(details.issues) && details.issues.length > 0 ? { issueCount: details.issues.length } : {}),
      });
    }
    if (details.hookId === "failure-classification") {
      failure = {
        category: details.category,
        reason: details.reason,
        status: details.status,
      };
    }
    if (details.hookId === "retry-escalation") {
      retryRequest = {
        action: details.action,
        category: details.category,
        ...(details.targetCategory === undefined ? {} : { targetCategory: details.targetCategory }),
        ...(details.to === undefined ? {} : { model: details.to }),
        status: details.status,
      };
    }
    if (details.hookId === "diff-scope-validation" && Array.isArray(details.changedPaths)) {
      changedPaths = details.changedPaths.slice(0, MAX_SECTION_ITEMS).map((path) => ({
        path: cleanText(String(path.path ?? "")),
        change: path.change,
        status: path.status,
      }));
    }
    if (details.hookId === "artifact-collection") {
      artifacts = {
        patch: details.patch,
        items: details.artifacts,
        manifestPath: details.manifestPath,
      };
    }
    if (details.hookId === "decision-extraction" && Array.isArray(details.decisions)) {
      decisions = details.decisions;
    }
  }
  return {
    issues,
    handoff: {
      version: 1,
      taskId: owner.taskId,
      sessionId: owner.sessionId,
      parentSessionId: owner.parentSessionId,
      rootSessionId: owner.rootSessionId,
      objective: cleanText(owner.taskPrompt ?? "", MAX_OBJECTIVE_LENGTH),
      outcome: outcome ?? "unreported",
      summary,
      changes: changes.items,
      changedPaths,
      evidence: evidence.items,
      unresolved: unresolved.items,
      checks,
      decisions,
      ...(failure === undefined ? {} : { failure }),
      ...(retryRequest === undefined ? {} : { retryRequest }),
      artifacts,
      distilledAt: new Date().toISOString(),
    },
  };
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

async function saveHandoff(projectRoot, taskId, handoff) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: HANDOFF_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${taskId}.json`);
  const temporary = join(state.directory, `.${taskId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(handoff, null, 2), { flag: "wx", mode: 0o600 });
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

export async function contextDistillationBeforeSettle(owner, event, previousResult) {
  const options = owner.contextDistillationOptions;
  if (options === undefined || owner.parentSessionId === undefined || event.outcome !== "completed") return undefined;
  if (typeof owner.taskId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(owner.taskId)) {
    return {
      entries: [validationEntry({
        hookId: "context-distillation",
        status: "unavailable",
        issues: ["task_id_invalid"],
      }, "Context distillation could not create a safe parent handoff path.")],
    };
  }
  const { handoff, issues } = handoffData(owner, event, previousResult);
  const attempts = owner.contextDistillationAttempts ?? 0;
  const maxCorrections = Number.isSafeInteger(options.maxCorrections)
    ? Math.max(0, Math.min(options.maxCorrections, 2))
    : 1;
  if (issues.length > 0 && attempts < maxCorrections) {
    owner.contextDistillationAttempts = attempts + 1;
    const details = {
      hookId: "context-distillation",
      status: "needs-correction",
      taskId: owner.taskId,
      issues,
      attempts: owner.contextDistillationAttempts,
    };
    return {
      continue: true,
      entries: [validationEntry(
        details,
        `Prepare a compact parent handoff with Outcome, Summary, Evidence, and Unresolved sections. Missing: ${issues.join(", ")}.`,
      )],
    };
  }

  const projectRoot = projectRootForTaskSession(owner.cwd);
  let saved;
  try {
    saved = await saveHandoff(projectRoot, owner.taskId, handoff);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  const status = issues.length === 0 && saved.status === "saved" ? "distilled" : "partial";
  const details = {
    hookId: "context-distillation",
    status,
    taskId: owner.taskId,
    objective: handoff.objective,
    outcome: handoff.outcome,
    summary: handoff.summary,
    changes: handoff.changes,
    evidence: handoff.evidence,
    unresolved: handoff.unresolved,
    checks: handoff.checks,
    decisions: handoff.decisions,
    ...(handoff.failure === undefined ? {} : { failure: handoff.failure }),
    ...(handoff.retryRequest === undefined ? {} : { retryRequest: handoff.retryRequest }),
    artifacts: handoff.artifacts,
    ...(saved.path === undefined ? {} : { handoffPath: saved.path }),
    issues: [
      ...issues,
      ...(saved.status === "saved" ? [] : [`handoff_${saved.status}`]),
    ],
  };
  return {
    entries: [validationEntry(
      details,
      `Context distillation ${status}; parent handoff ${saved.status}${saved.path === undefined ? "" : ` at ${saved.path}`}.`,
    )],
  };
}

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

const CHECKPOINT_DIRECTORY_SEGMENTS = [".omo", "webchat", "checkpoints"];
const MAX_CHECKPOINT_SUMMARY_LENGTH = 2048;
const MAX_CHECKPOINT_BYTES = 8 * 1024;
const MAX_CHECKPOINT_ITEMS = 8;

function cleanText(value, limit = 512) {
  return redactContext(value.trim()).slice(0, limit);
}

function labelValue(text, label) {
  const match = new RegExp(`^\\s*${label}\\s*:\\s*(.*)$`, "im").exec(text);
  return match?.[1]?.trim();
}

function sectionItems(text, label) {
  const lines = text.split(/\r?\n/);
  const pattern = new RegExp(`^\\s*${label}\\s*:\\s*(.*)$`, "i");
  const start = lines.findIndex((line) => pattern.test(line));
  if (start < 0) return [];
  const first = pattern.exec(lines[start])?.[1]?.trim() ?? "";
  const values = [];
  if (first.length > 0 && !/^(?:none|n\/a|nothing)$/i.test(first)) values.push(first);
  const nextSection = /^\s*(?:outcome|contract status|summary|changes|evidence|unresolved|acceptance criteria|expected deliverables)\s*:/i;
  for (const line of lines.slice(start + 1)) {
    if (nextSection.test(line)) break;
    const item = line.trim().replace(/^[-*]\s+/, "");
    if (item.length > 0) values.push(item);
    if (values.length >= MAX_CHECKPOINT_ITEMS) break;
  }
  return values.slice(0, MAX_CHECKPOINT_ITEMS).map((item) => cleanText(item, 256));
}

function checkpointStatus(owner, event, previousResult, output) {
  if (event.outcome === "aborted") {
    return owner.lastAgentEnd?.abortSource === "user" ? "cancelled" : "interrupted";
  }
  if (event.outcome === "error") return "failed";
  const reported = labelValue(output, "Outcome") ?? labelValue(output, "Contract status");
  if (reported?.toLowerCase().startsWith("partial")) return "partial";
  if (reported?.toLowerCase().startsWith("blocked")) return "failed";
  const failed = (previousResult?.entries ?? []).some((entry) =>
    isRecord(entry.details) && ["failed", "blocked", "unvalidated"].includes(entry.details.status),
  );
  if (failed || owner.failureClassification?.category !== undefined
    && owner.failureClassification.category !== "none") return "failed";
  return undefined;
}

function checkpointSummary(owner, output, previousResult) {
  const objective = cleanText(owner.taskPrompt ?? "", 512);
  const summary = cleanText(labelValue(output, "Summary") ?? "", 1200);
  const changes = sectionItems(output, "Changes");
  const evidence = sectionItems(output, "Evidence");
  const unresolved = sectionItems(output, "Unresolved");
  const failure = owner.failureClassification;
  const checkResults = (previousResult?.entries ?? [])
    .flatMap((entry) => isRecord(entry.details) ? [entry.details] : [])
    .filter((details) => ["quality-gate", "completion-verification", "regression-detection", "diff-scope-validation"].includes(details.hookId))
    .map((details) => `${details.hookId}: ${details.status}`)
    .slice(0, MAX_CHECKPOINT_ITEMS);
  const parts = [
    objective.length > 0 ? `Objective: ${objective}` : "",
    summary.length > 0 ? `Progress: ${summary}` : "",
    changes.length > 0 ? `Changes: ${changes.join("; ")}` : "",
    evidence.length > 0 ? `Evidence: ${evidence.join("; ")}` : "",
    unresolved.length > 0 ? `Unresolved: ${unresolved.join("; ")}` : "",
    failure?.category !== undefined && failure.category !== "none"
      ? `Failure: ${failure.category} (${failure.reason ?? "classified"})`
      : "",
    checkResults.length > 0 ? `Checks: ${checkResults.join("; ")}` : "",
  ].filter(Boolean);
  return redactContext(parts.join("\n")).slice(0, MAX_CHECKPOINT_SUMMARY_LENGTH);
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
    if (content.length > MAX_CHECKPOINT_BYTES) return { status: "too_large" };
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

export async function checkpointSaveBeforeSettle(owner, event, previousResult) {
  const options = owner.checkpointSaveOptions;
  if (options === undefined || owner.parentSessionId === undefined) return undefined;
  if (typeof owner.taskId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(owner.taskId)
    || typeof owner.sessionId !== "string" || owner.sessionId.length > 128) {
    return {
      entries: [validationEntry({
        hookId: "checkpoint-save",
        status: "unavailable",
        issues: [{ code: "checkpoint_identity_invalid" }],
      }, "Checkpoint save could not identify a safe task record path.")],
    };
  }
  const output = finalAssistantText(event);
  const status = checkpointStatus(owner, event, previousResult, output);
  if (status === undefined) return undefined;
  const record = {
    version: 1,
    sessionId: owner.sessionId,
    rootSessionId: owner.rootSessionId,
    taskId: owner.taskId,
    status,
    updatedAt: new Date().toISOString(),
    summary: checkpointSummary(owner, output, previousResult),
    objective: cleanText(owner.taskPrompt ?? "", 512),
    ...(owner.failureClassification === undefined ? {} : { failure: owner.failureClassification }),
    checks: (previousResult?.entries ?? [])
      .flatMap((entry) => isRecord(entry.details) ? [entry.details] : [])
      .filter((details) => ["quality-gate", "completion-verification", "regression-detection", "diff-scope-validation"].includes(details.hookId))
      .map((details) => ({ hookId: details.hookId, status: details.status }))
      .slice(0, MAX_CHECKPOINT_ITEMS),
  };
  let saved;
  try {
    saved = await saveCheckpoint(projectRootForTaskSession(owner.cwd), owner.taskId, record);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  const details = {
    hookId: "checkpoint-save",
    status: saved.status,
    taskId: owner.taskId,
    checkpointStatus: status,
    summary: record.summary,
    ...(saved.path === undefined ? {} : { checkpointPath: saved.path }),
    ...(saved.status === "saved" ? {} : { issues: [{ code: `checkpoint_${saved.status}` }] }),
  };
  return {
    entries: [validationEntry(
      details,
      `Checkpoint ${saved.status} for ${owner.taskId} (${status})${saved.path === undefined ? "" : ` at ${saved.path}`}.`,
    )],
  };
}

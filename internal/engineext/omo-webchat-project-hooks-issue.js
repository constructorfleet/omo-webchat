import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
  stringValues,
} from "./omo-webchat-project-hooks-utils.js";
import { approvalGateAllows } from "./omo-webchat-project-hooks-approval.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const ISSUE_SYNC_DIRECTORY_SEGMENTS = [".omo", "webchat", "issue-sync"];
const ISSUE_BODY_LIMIT = 96 * 1024;
const ISSUE_OUTPUT_LIMIT = 128 * 1024;
const COMMAND_TIMEOUT_MS = 30_000;
const START_MARKER = "<!-- omo-webchat:issue-sync:start -->";
const END_MARKER = "<!-- omo-webchat:issue-sync:end -->";

function cleanText(value, limit = 2048) {
  return typeof value === "string"
    ? redactContext(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim().slice(0, limit)
    : "";
}

function issueReference(provider, value) {
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 512) return undefined;
  const reference = value.trim();
  if (/^\d+$/.test(reference)) return reference;
  if (provider === "github" && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/\d+$/.test(reference)) {
    return reference;
  }
  if (provider === "gitlab" && /^https:\/\/[^/\s]+\/[\w.-]+(?:\/[\w.-]+)*\/-\/issues\/\d+$/.test(reference)) {
    return reference;
  }
  return undefined;
}

function repositoryArgs(provider, repository) {
  if (repository === undefined) return [];
  if (typeof repository !== "string" || repository.trim().length === 0 || repository.length > 256
    || /[\u0000-\u0020\u007f]/.test(repository)) return undefined;
  if (provider === "github" && !/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,2}$/.test(repository)) return undefined;
  return ["--repo", repository];
}

function finalOutcome(response, criteria, unresolved) {
  let outcome = /(?:^|\n)\s*(?:Outcome|Contract status)\s*:\s*(complete|partial|blocked)\b/i.exec(response)?.[1]?.toLowerCase();
  if (outcome === undefined) outcome = "unreported";
  if (criteria.some((criterion) => criterion.status !== "pass") && outcome === "complete") outcome = "partial";
  if (unresolved.length > 0 && outcome === "complete") outcome = "partial";
  return outcome;
}

function acceptanceCriteria(response, configured) {
  const reported = new Map();
  for (const match of response.matchAll(/(?:^|\n)\s*AC-(\d+)\s*:\s*(PASS|FAIL|NOT\s+VERIFIED)\b(?:\s*[-:]\s*(.*))?/gi)) {
    reported.set(Number(match[1]), {
      status: match[2].toLowerCase().replace(/\s+/g, "-"),
      description: cleanText(match[3] ?? "", 512),
    });
  }
  const criteria = stringValues(configured).slice(0, 32);
  if (criteria.length > 0) {
    return criteria.map((description, index) => ({
      id: `AC-${index + 1}`,
      description: cleanText(description, 512),
      status: reported.get(index + 1)?.status ?? "not-verified",
    }));
  }
  return [...reported.entries()].sort(([a], [b]) => a - b).map(([index, result]) => ({
    id: `AC-${index}`,
    ...result,
  }));
}

function unresolvedItems(response) {
  const lines = response.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*unresolved\s*:/i.test(line));
  if (start < 0) return [];
  const header = /^\s*unresolved\s*:\s*(.*)$/i.exec(lines[start])?.[1]?.trim() ?? "";
  if (/^(?:none|n\/a|nothing)$/i.test(header)) return [];
  const items = header.length > 0 ? [header] : [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(?:outcome|contract status|summary|changes|evidence|decisions|acceptance criteria|expected deliverables)\s*:/i.test(line)) break;
    const item = line.trim().replace(/^[-*]\s+/, "");
    if (item.length > 0) items.push(item);
    if (items.length >= 16) break;
  }
  return items.map((item) => cleanText(item, 512));
}

function summaryText(response) {
  const summary = /^\s*summary\s*:\s*(.*)$/im.exec(response)?.[1];
  if (summary !== undefined) return cleanText(summary, 1200);
  return cleanText(response.split(/\r?\n/).find((line) =>
    line.trim().length > 0 && !/^\s*(?:outcome|contract status|acceptance criteria|changes|evidence|unresolved|decisions)\s*:/i.test(line),
  ) ?? "", 1200);
}

function statusSection({ outcome, summary, criteria, unresolved }) {
  return [
    START_MARKER,
    "## Webchat session status",
    `Outcome: ${outcome}`,
    `Summary: ${summary || "No summary was reported."}`,
    "",
    "Acceptance criteria:",
    ...(criteria.length === 0
      ? ["- No acceptance criteria were configured or reported."]
      : criteria.map((criterion) =>
        `- [${criterion.status === "pass" ? "x" : " "}] ${criterion.id}: ${criterion.description || criterion.status}`,
      )),
    "",
    "Unresolved:",
    ...(unresolved.length === 0 ? ["- None."] : unresolved.map((item) => `- ${item}`)),
    END_MARKER,
  ].join("\n");
}

function mergeIssueBody(existingBody, section) {
  const start = existingBody.indexOf(START_MARKER);
  const end = existingBody.indexOf(END_MARKER);
  if (start >= 0 && end >= start) {
    return `${existingBody.slice(0, start).trimEnd()}\n\n${section}\n${existingBody.slice(end + END_MARKER.length).trimStart()}`.trim();
  }
  return `${existingBody.trimEnd()}${existingBody.trim().length === 0 ? "" : "\n\n"}${section}\n`;
}

async function execute(provider, args, cwd, options = {}) {
  return runProjectCommand({
    command: provider === "github" ? "gh" : "glab",
    args,
    cwd,
    timeoutMs: COMMAND_TIMEOUT_MS,
    maxOutputBytes: ISSUE_OUTPUT_LIMIT,
    ...options,
  });
}

async function saveReport(projectRoot, sessionId, report) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: ISSUE_SYNC_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${sessionId}.json`);
  const temporary = join(state.directory, `.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
    await rename(temporary, destination);
    return { status: "saved", path: relative(state.root, destination).replaceAll("\\", "/") };
  } finally {
    try {
      await unlink(temporary);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") throw error;
    }
  }
}

async function finish(owner, projectRoot, report) {
  let saved;
  try {
    saved = await saveReport(projectRoot, owner.sessionId, report);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  owner.issueSync = {
    status: saved.status === "saved" ? report.status : "unavailable",
    provider: report.provider,
    issueId: report.issueId,
    outcome: report.outcome,
    closed: report.closed,
    ...(saved.path === undefined ? {} : { path: saved.path }),
    issues: [
      ...report.issues,
      ...(saved.status === "saved" ? [] : [{ code: `issue_sync_report_${saved.status}` }]),
    ],
  };
  return owner.issueSync;
}

export async function issueSyncBeforeShutdown(owner) {
  const options = owner.issueSyncOptions;
  if (options === undefined || owner.parentSessionId !== undefined || owner.cwd === undefined
    || typeof owner.sessionId !== "string") return undefined;
  const provider = options.issueProvider;
  const issueId = issueReference(provider, options.issueId);
  const repo = repositoryArgs(provider, options.repository);
  const report = {
    version: 1,
    sessionId: owner.sessionId,
    provider,
    issueId: issueId ?? cleanText(String(options.issueId ?? ""), 256),
    status: "blocked",
    outcome: "unreported",
    acceptanceCriteria: [],
    unresolved: [],
    closed: false,
    issues: [],
    syncedAt: new Date().toISOString(),
  };
  const projectRoot = projectRootForTaskSession(owner.cwd);
  if ((provider !== "github" && provider !== "gitlab") || issueId === undefined || repo === undefined) {
    report.issues.push({ code: "issue_sync_configuration_invalid" });
    return finish(owner, projectRoot, report);
  }
  if (owner.finalQualityGateOptions !== undefined && owner.finalQualityGate?.status !== "passed") {
    report.issues.push({ code: "final_quality_gate_not_passed" });
    return finish(owner, projectRoot, report);
  }
  if (!approvalGateAllows(owner, "issue-sync")) {
    report.status = "approval-denied";
    report.issues.push({ code: "enterprise_approval_denied" });
    return finish(owner, projectRoot, report);
  }
  const viewArgs = provider === "github"
    ? ["issue", "view", issueId, "--json", "number,title,body,state,url", ...repo]
    : ["issue", "view", issueId, "--output", "json", ...repo];
  const viewed = await execute(provider, viewArgs, owner.cwd, { rawOutput: true, signal: owner.hookSignal });
  if (viewed.status !== "passed") {
    report.status = "unavailable";
    report.issues.push({ code: "issue_read_failed", status: viewed.status });
    return finish(owner, projectRoot, report);
  }
  let issue;
  try {
    issue = JSON.parse(viewed.rawOutput.toString("utf8"));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    report.issues.push({ code: "issue_response_invalid" });
    return finish(owner, projectRoot, report);
  }
  if (!isRecord(issue)) {
    report.issues.push({ code: "issue_response_invalid" });
    return finish(owner, projectRoot, report);
  }
  const response = owner.lastAssistantResponse ?? "";
  const criteria = acceptanceCriteria(response, options.acceptanceCriteria);
  const unresolved = unresolvedItems(response);
  const outcome = finalOutcome(response, criteria, unresolved);
  const summary = summaryText(response);
  report.outcome = outcome;
  report.acceptanceCriteria = criteria;
  report.unresolved = unresolved;
  report.issueUrl = typeof issue.url === "string" ? issue.url : typeof issue.web_url === "string" ? issue.web_url : undefined;
  const existingBody = typeof issue.body === "string"
    ? issue.body
    : typeof issue.description === "string"
      ? issue.description
      : "";
  const body = mergeIssueBody(existingBody, statusSection({ outcome, summary, criteria, unresolved }));
  if (Buffer.byteLength(body) > ISSUE_BODY_LIMIT) {
    report.issues.push({ code: "issue_body_limit_exceeded" });
    return finish(owner, projectRoot, report);
  }
  const editArgs = provider === "github"
    ? ["issue", "edit", issueId, "--body", body, ...repo]
    : ["issue", "update", issueId, "--description", body, ...repo];
  const statusLabels = isRecord(options.statusLabels) ? options.statusLabels : {};
  const configuredLabels = [...new Set(Object.values(statusLabels).filter((label) => typeof label === "string" && label.trim().length > 0))];
  const currentLabel = typeof statusLabels[outcome] === "string" ? statusLabels[outcome].trim() : "";
  const currentLabels = Array.isArray(issue.labels)
    ? issue.labels.map((label) => typeof label === "string" ? label : isRecord(label) ? label.name : undefined)
      .filter((label) => typeof label === "string")
    : [];
  for (const label of configuredLabels) {
    if (label === currentLabel || !currentLabels.includes(label)) continue;
    editArgs.push(provider === "github" ? "--remove-label" : "--unlabel", label);
  }
  if (currentLabel.length > 0 && !currentLabels.includes(currentLabel)) {
    editArgs.push(provider === "github" ? "--add-label" : "--label", currentLabel);
  }
  const edited = await execute(provider, editArgs, owner.cwd, { signal: owner.hookSignal });
  if (edited.status !== "passed") {
    report.status = "partial";
    report.issues.push({ code: "issue_update_failed", status: edited.status });
    return finish(owner, projectRoot, report);
  }

  const issueState = typeof issue.state === "string" ? issue.state.toLowerCase() : "";
  const close = options.closeOnComplete === true && outcome === "complete" && criteria.every((criterion) => criterion.status === "pass");
  if (close && issueState !== "closed") {
    const closeArgs = provider === "github"
      ? ["issue", "close", issueId, "--reason", "completed", ...repo]
      : ["issue", "close", issueId, ...repo];
    const closed = await execute(provider, closeArgs, owner.cwd, { signal: owner.hookSignal });
    if (closed.status !== "passed") {
      report.status = "partial";
      report.issues.push({ code: "issue_close_failed", status: closed.status });
      return finish(owner, projectRoot, report);
    }
    report.closed = true;
  } else {
    report.closed = issueState === "closed";
  }
  report.status = "synced";
  report.issueId = typeof issue.number === "number" ? String(issue.number) : issueId;
  return finish(owner, projectRoot, report);
}

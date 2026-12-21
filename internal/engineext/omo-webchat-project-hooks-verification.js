import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { runProjectCommand } from "./omo-webchat-project-command.js";
import { isRecord, parseProjectCommands } from "./omo-webchat-project-hooks-utils.js";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 300_000;
const DEFAULT_OUTPUT_BYTES = 4 * 1024;
const MAX_OUTPUT_BYTES = 16 * 1024;
const MAX_DELIVERABLE_PATHS = 16;
const MAX_DELIVERABLE_PATH_LENGTH = 512;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function boundedInteger(value, fallback, maximum) {
  return Number.isInteger(value) ? Math.max(1_000, Math.min(value, maximum)) : fallback;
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

async function verifyDeliverable(root, value) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > MAX_DELIVERABLE_PATH_LENGTH
    || isAbsolute(value) || /^[a-z]:/i.test(value)) {
    return { path: String(value), status: "rejected" };
  }
  const candidate = resolve(root, value);
  if (!within(root, candidate)) return { path: value, status: "rejected" };
  try {
    const canonical = await realpath(candidate);
    if (!within(root, canonical)) return { path: value, status: "rejected" };
    const info = await stat(canonical);
    return { path: value, status: info.isFile() || info.isDirectory() ? "present" : "invalid" };
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { path: value, status: "missing" };
    throw error;
  }
}

export async function completionVerificationBeforeSettle(owner, event) {
  const options = owner.completionVerificationOptions;
  if (options === undefined || owner.parentSessionId === undefined || event.outcome !== "completed") return undefined;
  const configured = parseProjectCommands({
    cwd: owner.cwd,
    field: "verificationCommands",
    value: options.verificationCommands,
  });
  const configuredPaths = options.deliverablePaths === undefined
    ? []
    : Array.isArray(options.deliverablePaths)
      ? options.deliverablePaths
      : [options.deliverablePaths];
  const issues = [...configured.issues];
  if (configuredPaths.length > MAX_DELIVERABLE_PATHS) issues.push({ code: "too_many_deliverable_paths" });
  const paths = configuredPaths.slice(0, MAX_DELIVERABLE_PATHS);
  const commandCount = configured.commands?.length ?? 0;
  if (issues.length > 0 && commandCount === 0 && paths.length === 0) {
    const details = {
      hookId: "completion-verification",
      status: "blocked",
      taskId: owner.taskId,
      commands: [],
      deliverables: [],
      issues,
    };
    return {
      continue: false,
      entries: [validationEntry(details, "Completion verification is blocked by invalid configuration.")],
    };
  }
  if (commandCount === 0 && paths.length === 0) {
    const details = {
      hookId: "completion-verification",
      status: "unconfigured",
      taskId: owner.taskId,
      commands: [],
      deliverables: [],
      issues: [{ code: "verification_evidence_unconfigured" }],
    };
    return {
      entries: [validationEntry(details, "Completion verification has no independent commands or deliverable paths configured.")],
    };
  }

  const timeoutMs = boundedInteger(options.timeoutMs, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS);
  const maxOutputBytes = boundedInteger(options.maxOutputBytes, DEFAULT_OUTPUT_BYTES, MAX_OUTPUT_BYTES);
  const commands = [];
  for (const command of configured.commands ?? []) {
    const result = await runProjectCommand({ ...command, timeoutMs, maxOutputBytes, signal: owner.hookSignal });
    commands.push({
      command: command.command,
      status: result.status,
      ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
      output: result.output,
      truncated: result.truncated,
    });
  }
  const root = await realpath(owner.cwd);
  const deliverables = [];
  for (const path of paths) deliverables.push(await verifyDeliverable(root, path));
  const failed = issues.length > 0
    || commands.some((command) => command.status !== "passed")
    || deliverables.some((deliverable) => deliverable.status !== "present");
  const attempts = owner.completionVerificationAttempts ?? 0;
  const maxCorrections = Number.isSafeInteger(options.maxCorrections)
    ? Math.max(0, Math.min(options.maxCorrections, 2))
    : 1;
  const details = {
    hookId: "completion-verification",
    status: failed ? "failed" : "verified",
    taskId: owner.taskId,
    commands,
    deliverables,
    issues,
    attempts: failed ? attempts + 1 : attempts,
  };
  if (!failed) {
    return {
      entries: [validationEntry(details, "Completion verified against independent commands and deliverable paths.")],
    };
  }

  owner.completionVerificationAttempts = attempts + 1;
  const commandFailures = commands
    .filter((command) => command.status !== "passed")
    .map((command) => `${command.command}: ${command.status}${command.output.length > 0 ? `\n${command.output}` : ""}`);
  const missing = deliverables
    .filter((deliverable) => deliverable.status !== "present")
    .map((deliverable) => `${deliverable.path}: ${deliverable.status}`);
  const reasons = [...issues.map((issue) => issue.code), ...commandFailures, ...missing].join("\n");
  const retry = attempts < maxCorrections;
  return {
    continue: retry,
    entries: [validationEntry(
      details,
      `Independent completion verification ${retry ? "failed; fix the evidence and try again" : "failed after its retry budget"}:\n${reasons}`,
    )],
  };
}

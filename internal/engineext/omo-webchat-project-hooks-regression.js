import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { isRecord, parseProjectCommands, projectCommandId } from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";

const BASELINE_SEGMENTS = [".omo", "webchat", "baselines"];
const BASELINE_FILE_LIMIT = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 300_000;
const DEFAULT_OUTPUT_BYTES = 4 * 1024;
const MAX_OUTPUT_BYTES = 16 * 1024;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function readBaseline(projectRoot, sessionId) {
  const root = await realpath(projectRoot);
  let directory = root;
  for (const segment of BASELINE_SEGMENTS) {
    const candidate = join(directory, segment);
    let info;
    try {
      info = await lstat(candidate);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") return { status: "missing" };
      throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) return { status: "rejected" };
    directory = await realpath(candidate);
    if (!within(root, directory)) return { status: "rejected" };
  }
  const path = join(directory, `${sessionId}.json`);
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { status: "missing" };
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink()) return { status: "rejected" };
  if (info.size > BASELINE_FILE_LIMIT) return { status: "too_large" };
  const canonical = await realpath(path);
  if (!within(root, canonical)) return { status: "rejected" };
  const file = await open(canonical, "r");
  try {
    const current = await file.stat();
    if (!current.isFile() || current.size > BASELINE_FILE_LIMIT) return { status: "too_large" };
    const content = Buffer.alloc(BASELINE_FILE_LIMIT + 1);
    const { bytesRead } = await file.read(content, 0, content.length, 0);
    if (bytesRead > BASELINE_FILE_LIMIT) return { status: "too_large" };
    try {
      return { status: "read", record: JSON.parse(content.subarray(0, bytesRead).toString("utf8")) };
    } catch {
      return { status: "invalid" };
    }
  } finally {
    await file.close();
  }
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

function blockedResult(owner, code) {
  const details = {
    hookId: "regression-detection",
    status: "unavailable",
    taskId: owner.taskId,
    regressions: [],
    preexistingFailures: [],
    issues: [{ code }],
  };
  return {
    entries: [validationEntry(details, `Regression detection could not compare checks with the session baseline: ${code}.`)],
  };
}

export async function regressionDetectionBeforeSettle(owner, event) {
  const options = owner.regressionDetectionOptions;
  if (options === undefined || owner.parentSessionId === undefined || event.outcome !== "completed") return undefined;
  const rootSessionId = owner.rootSessionId ?? owner.parentSessionId;
  if (typeof rootSessionId !== "string" || !/^chat-[a-f0-9]{32}$/.test(rootSessionId)) {
    return blockedResult(owner, "baseline_session_id_invalid");
  }
  const projectOptions = owner.projectHookConfig?.options ?? {};
  const baselineOptions = isRecord(projectOptions["baseline-validation"])
    ? projectOptions["baseline-validation"]
    : {};
  const configured = parseProjectCommands({
    cwd: owner.cwd,
    field: "testCommands",
    value: options.testCommands ?? baselineOptions.testCommands,
  });
  if (configured.issues.length > 0) {
    const details = {
      hookId: "regression-detection",
      status: "blocked",
      taskId: owner.taskId,
      regressions: [],
      preexistingFailures: [],
      issues: configured.issues,
    };
    return {
      continue: false,
      entries: [validationEntry(details, "Regression detection is blocked by invalid testCommands configuration.")],
    };
  }
  if (configured.commands === undefined || configured.commands.length === 0) {
    return blockedResult(owner, "test_commands_missing");
  }

  const root = projectRootForTaskSession(owner.cwd);
  let stored;
  try {
    stored = await readBaseline(root, rootSessionId);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    return blockedResult(owner, "baseline_read_failed");
  }
  if (stored.status !== "read" || !isRecord(stored.record) || stored.record.version !== 2
    || stored.record.sessionId !== rootSessionId || !Array.isArray(stored.record.commands)) {
    return blockedResult(owner, `baseline_${stored.status === "read" ? "invalid" : stored.status}`);
  }

  const timeoutMs = Number.isInteger(options.timeoutMs)
    ? Math.max(1000, Math.min(options.timeoutMs, MAX_TIMEOUT_MS))
    : DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = Number.isInteger(options.maxOutputBytes)
    ? Math.max(1024, Math.min(options.maxOutputBytes, MAX_OUTPUT_BYTES))
    : DEFAULT_OUTPUT_BYTES;
  const baselineById = new Map();
  for (const result of stored.record.commands) {
    if (!isRecord(result) || typeof result.commandId !== "string" || typeof result.status !== "string") {
      return blockedResult(owner, "baseline_command_identity_missing");
    }
    const results = baselineById.get(result.commandId) ?? [];
    results.push(result);
    baselineById.set(result.commandId, results);
  }

  const currentResults = [];
  const regressions = [];
  const preexistingFailures = [];
  const improvements = [];
  for (const command of configured.commands) {
    const result = await runProjectCommand({
      ...command,
      timeoutMs,
      maxOutputBytes,
      signal: owner.hookSignal,
    });
    const commandId = projectCommandId(command, owner.cwd);
    const current = {
      command: command.command,
      commandId,
      status: result.status,
      ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
      output: result.output,
      truncated: result.truncated,
    };
    currentResults.push(current);
    const baselineResults = baselineById.get(commandId) ?? [];
    const previous = baselineResults.shift();
    if (previous === undefined) {
      if (result.status !== "passed") {
        regressions.push({
          command: command.command,
          initialStatus: "not-in-baseline",
          currentStatus: result.status,
        });
      }
      continue;
    }
    if (previous.status === "passed" && result.status !== "passed") {
      regressions.push({
        command: command.command,
        initialStatus: previous.status,
        currentStatus: result.status,
      });
    } else if (previous.status !== "passed" && result.status !== "passed") {
      preexistingFailures.push(command.command);
    } else if (previous.status !== "passed" && result.status === "passed") {
      improvements.push(command.command);
    }
  }
  const removedCommands = [...baselineById.entries()]
    .flatMap(([commandId, results]) => results.map((result) => ({ command: result.command, commandId })));
  const failed = regressions.length > 0 || removedCommands.length > 0;
  const attempts = owner.regressionDetectionAttempts ?? 0;
  const maxCorrections = Number.isSafeInteger(options.maxCorrections)
    ? Math.max(0, Math.min(options.maxCorrections, 2))
    : 1;
  const details = {
    hookId: "regression-detection",
    status: failed ? "failed" : "passed",
    taskId: owner.taskId,
    rootSessionId,
    commands: currentResults,
    regressions,
    preexistingFailures,
    improvements,
    removedCommands,
    attempts: failed ? attempts + 1 : attempts,
    issues: [],
  };
  if (!failed) {
    return {
      entries: [validationEntry(
        details,
        `Regression detection found no new failures. ${preexistingFailures.length} initial failure(s) remain; ${improvements.length} improved.`,
      )],
    };
  }

  owner.regressionDetectionAttempts = attempts + 1;
  const retry = attempts < maxCorrections;
  const problems = [
    ...regressions.map((item) => `${item.command}: ${item.initialStatus} -> ${item.currentStatus}`),
    ...removedCommands.map((item) => `${item.command}: missing from current test command set`),
  ].join("\n");
  return {
    continue: retry,
    entries: [validationEntry(
      details,
      `Regression detection ${retry ? "found new failures; fix the checks and try again" : "failed after its correction budget"}:\n${problems}`,
    )],
  };
}

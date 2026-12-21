import { parseProjectCommands } from "./omo-webchat-project-hooks-utils.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 300_000;
const DEFAULT_OUTPUT_BYTES = 4 * 1024;
const MAX_OUTPUT_BYTES = 16 * 1024;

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

export async function qualityGateBeforeSettle(owner, event) {
  const options = owner.qualityGateOptions;
  if (options === undefined || owner.parentSessionId === undefined || event.outcome !== "completed") return undefined;
  const parsed = parseProjectCommands({
    cwd: owner.cwd,
    field: "qualityCommands",
    value: options.qualityCommands,
  });
  if (parsed.issues.length > 0 || parsed.commands === undefined || parsed.commands.length === 0) {
    const details = {
      hookId: "quality-gate",
      status: "blocked",
      issues: parsed.issues.length > 0 ? parsed.issues : [{ code: "quality_commands_missing" }],
      commands: [],
      taskId: owner.taskId,
    };
    return {
      continue: false,
      entries: [validationEntry(details, "Quality gate is blocked because no valid qualityCommands are configured.")],
    };
  }

  const timeoutMs = boundedInteger(options.timeoutMs, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS);
  const maxOutputBytes = boundedInteger(options.maxOutputBytes, DEFAULT_OUTPUT_BYTES, MAX_OUTPUT_BYTES);
  const commands = [];
  for (const command of parsed.commands) {
    const result = await runProjectCommand({
      ...command,
      timeoutMs,
      maxOutputBytes,
      signal: owner.hookSignal,
    });
    commands.push({
      command: command.command,
      status: result.status,
      ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
      output: result.output,
      truncated: result.truncated,
    });
  }
  const failed = commands.some((command) => command.status !== "passed");
  const attempts = owner.qualityGateAttempts ?? 0;
  const maxCorrections = Number.isSafeInteger(options.maxCorrections)
    ? Math.max(0, Math.min(options.maxCorrections, 2))
    : 1;
  const details = {
    hookId: "quality-gate",
    status: failed ? "failed" : "passed",
    taskId: owner.taskId,
    commands,
    attempts: failed ? attempts + 1 : attempts,
    issues: parsed.issues,
  };
  if (!failed) {
    return {
      entries: [validationEntry(details, "Quality gate passed all configured commands.")],
    };
  }

  owner.qualityGateAttempts = attempts + 1;
  const summary = commands
    .filter((command) => command.status !== "passed")
    .map((command) => `${command.command}: ${command.status}${command.output.length > 0 ? `\n${command.output}` : ""}`)
    .join("\n\n");
  const retry = attempts < maxCorrections;
  return {
    continue: retry,
    entries: [validationEntry(
      details,
      `Quality gate ${retry ? "failed; fix the reported checks and try again" : "failed after its retry budget"}:\n${summary}`,
    )],
  };
}

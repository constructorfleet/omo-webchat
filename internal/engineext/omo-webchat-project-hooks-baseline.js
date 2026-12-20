import { randomUUID } from "node:crypto";
import { link, unlink, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  parseProjectCommands,
  projectCommandId,
  projectRootForSession,
} from "./omo-webchat-project-hooks-utils.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";

const BASELINE_DIRECTORY_SEGMENTS = [".omo", "webchat", "baselines"];
const BASELINE_FILE_LIMIT = 16 * 1024;
const BASELINE_TIMEOUT_MS = 60_000;

async function writeBaseline(projectRoot, sessionId, record) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: BASELINE_DIRECTORY_SEGMENTS,
    modes: [0o700, 0o700, 0o700],
  });
  if (state === undefined) {
    return { path: undefined, status: "rejected" };
  }
  const { root, directory } = state;
  const destination = join(directory, `${sessionId}.json`);
  const temporary = join(directory, `.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(record), { flag: "wx", mode: 0o600 });
    try {
      await link(temporary, destination);
      return {
        path: relative(root, destination).replaceAll("\\", "/"),
        status: "recorded",
      };
    } catch (error) {
      if (isRecord(error) && error.code === "EEXIST") {
        return {
          path: relative(root, destination).replaceAll("\\", "/"),
          status: "existing",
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

export async function baselineValidation({ cwd, sessionId, options, signal }) {
  const configured = parseProjectCommands({
    cwd,
    field: "testCommands",
    value: options.testCommands,
  });
  const issues = configured.issues;
  const commands = configured.commands ?? [];
  if (commands.length === 0) {
    return {
      details: {
        hookId: "baseline-validation",
        status: issues.length === 0 ? "skipped" : "partial",
        sessionId,
        commands: [],
        initialFailures: [],
        issues,
      },
      content: "",
    };
  }
  if (typeof sessionId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(sessionId)) {
    return {
      details: {
        hookId: "baseline-validation",
        status: "partial",
        commands: [],
        initialFailures: [],
        issues: [...issues, { code: "baseline_session_id_invalid" }],
      },
      content: "",
    };
  }
  const timeoutMs = Number.isInteger(options.timeoutMs)
    ? Math.max(1000, Math.min(options.timeoutMs, 300_000))
    : BASELINE_TIMEOUT_MS;
  const outputLimit = Number.isInteger(options.maxOutputBytes)
    ? Math.max(1024, Math.min(options.maxOutputBytes, BASELINE_FILE_LIMIT))
    : 4096;
  const projectRoot = projectRootForSession(cwd);
  const results = [];
  for (const command of commands) {
    const result = await runProjectCommand({ ...command, timeoutMs, maxOutputBytes: outputLimit, signal });
    results.push({
      command: command.command,
      commandId: projectCommandId(command, cwd),
      status: result.status,
      ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
      output: result.output,
      truncated: result.truncated,
    });
  }
  const failedCommands = results.filter((result) => result.status !== "passed");
  const initialFailures = failedCommands.map((result) => result.command);
  const initialFailureIds = failedCommands.map((result) => result.commandId);
  const record = {
    version: 2,
    sessionId,
    recordedAt: new Date().toISOString(),
    commands: results,
    initialFailures,
    initialFailureIds,
  };
  let saved;
  try {
    saved = await writeBaseline(projectRoot, sessionId, record);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    issues.push({ code: "baseline_persist_failed" });
    saved = { path: undefined, status: "failed" };
  }
  if (saved.status === "rejected") issues.push({ code: "baseline_path_rejected" });
  const details = {
    hookId: "baseline-validation",
    status: issues.length > 0 ? "partial" : saved.status,
    sessionId,
    baselinePath: saved.path,
    commands: results,
    initialFailures,
    issues,
  };
  return {
    details,
    content: `Initial test baseline ${saved.status}: ${results.length - initialFailures.length} passed, ${initialFailures.length} failed or unavailable. Recorded failures are pre-existing until these checks are rerun.`,
  };
}

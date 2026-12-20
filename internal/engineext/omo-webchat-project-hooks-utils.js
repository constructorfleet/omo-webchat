import { createHash } from "node:crypto";
import { access, lstat, mkdir, realpath } from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const MAX_PROJECT_COMMANDS = 8;
const PROJECT_COMMAND_ENVIRONMENT_KEYS = [
  "PATH", "HOME", "USERPROFILE", "TMPDIR", "TMP", "TEMP", "SystemRoot", "WINDIR",
  "PATHEXT", "COMSPEC", "SHELL", "BUN_INSTALL", "CI", "LANG", "LC_ALL",
];

export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stringValues(value) {
  return Array.isArray(value)
    ? value.filter((entry) => typeof entry === "string" && entry.length > 0)
    : [];
}

export function parseProjectCommands({ cwd, field, value }) {
  if (value === undefined) return { commands: undefined, issues: [] };
  const issues = [];
  if (!Array.isArray(value) || value.length > MAX_PROJECT_COMMANDS) {
    return { commands: [], issues: [{ code: "project_command_list_invalid", field }] };
  }
  const commands = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.command !== "string" || !/^[a-zA-Z0-9._+-]{1,80}$/.test(item.command)
      || !Array.isArray(item.args) || item.args.length > 64
      || item.args.some((arg) => typeof arg !== "string" || arg.length > 2048 || arg.includes("\0"))) {
      issues.push({ code: "project_command_invalid", field });
      continue;
    }
    const workingDirectory = typeof item.cwd === "string" ? item.cwd : ".";
    const resolvedDirectory = resolve(cwd, workingDirectory);
    const directoryRelative = relative(cwd, resolvedDirectory);
    if (isAbsolute(workingDirectory) || directoryRelative === ".."
      || directoryRelative.startsWith(`..${sep}`) || isAbsolute(directoryRelative)) {
      issues.push({ code: "project_command_directory_rejected", field, command: item.command });
      continue;
    }
    commands.push({ command: item.command, args: item.args, cwd: resolvedDirectory });
  }
  return { commands, issues };
}

export function projectCommandId(command, baseDirectory) {
  const workingDirectory = relative(baseDirectory, command.cwd).split(sep).join("/") || ".";
  return createHash("sha256")
    .update(JSON.stringify([command.command, command.args, workingDirectory]))
    .digest("hex");
}

export function projectCommandEnvironment() {
  return Object.fromEntries(PROJECT_COMMAND_ENVIRONMENT_KEYS
    .flatMap((name) => typeof process.env[name] === "string" ? [[name, process.env[name]]] : []));
}

export async function ensureProjectStateDirectory({ projectRoot, segments, modes = [] }) {
  const root = await realpath(projectRoot);
  let current = root;
  for (const [index, segment] of segments.entries()) {
    if (segment.length === 0 || segment === "." || segment === ".." || segment.includes("/")
      || segment.includes("\\") || isAbsolute(segment)) {
      return undefined;
    }
    const candidate = join(current, segment);
    try {
      await mkdir(candidate, { mode: modes[index] ?? 0o700 });
    } catch (error) {
      if (!isRecord(error) || error.code !== "EEXIST") throw error;
    }
    const info = await lstat(candidate);
    if (!info.isDirectory()) return undefined;
    const directory = await realpath(candidate);
    const directoryRelative = relative(root, directory);
    if (directoryRelative === ".." || directoryRelative.startsWith(`..${sep}`) || isAbsolute(directoryRelative)) {
      return undefined;
    }
    current = directory;
  }
  return { root, directory: current };
}

export function projectRootForSession(cwd) {
  const root = resolve(cwd);
  const sessionId = basename(root);
  const worktreesPath = dirname(root);
  const omoPath = dirname(worktreesPath);
  if (basename(worktreesPath) !== "worktrees" || basename(omoPath) !== ".omo" || !/^chat-[a-f0-9]{32}$/.test(sessionId)) {
    return root;
  }
  return dirname(omoPath);
}

export function redactContext(value) {
  return value
    .replace(/\b((?:api[_ -]?key|password|secret|token)\s*[:=]\s*)["']?[^\s"'`]+["']?/gi, "$1[redacted]")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
}

export async function commandAvailable(cwd, command) {
  const candidates = command.includes(sep)
    ? [isAbsolute(command) ? command : resolve(cwd, command)]
    : (process.env.PATH ?? "").split(delimiter).map((directory) => join(directory, command));
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return true;
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) continue;
      throw error;
    }
  }
  return false;
}

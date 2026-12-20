import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { isRecord, stringValues } from "./omo-webchat-project-hooks-utils.js";

const DEFAULT_TOOLS = ["read", "grep", "find", "ls"];
const PATH_TOOLS = new Set(["read", "edit", "write", "grep", "find", "ls"]);
const PATH_FIELDS = ["path", "paths", "cwd", "directory", "file", "root", "worktreePath"];
const RESOURCE_FIELDS = ["resource", "uri", "url", "host"];
const SIMPLE_COMMAND = /^[A-Za-z0-9_./:=+-]+(?:\s+[A-Za-z0-9_./:=+-]+)*$/;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function configuredValues(options, name, defaults) {
  if (!Array.isArray(options[name])) return defaults;
  return [...new Set(stringValues(options[name]).map((value) => value.trim()).filter(Boolean))];
}

async function existingPath(path) {
  let candidate = path;
  while (true) {
    try {
      return await realpath(candidate);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT" && error.code !== "ENOTDIR") return undefined;
      const parent = dirname(candidate);
      if (parent === candidate) return undefined;
      candidate = parent;
    }
  }
}

function resourceValues(input) {
  if (!isRecord(input)) return [];
  return RESOURCE_FIELDS.flatMap((field) => {
    const value = input[field];
    if (typeof value === "string") return [value];
    if (!isRecord(value)) return [];
    return RESOURCE_FIELDS.flatMap((nested) => typeof value[nested] === "string" ? [value[nested]] : []);
  });
}

function pathValues(input) {
  if (!isRecord(input)) return { present: false, values: [] };
  const fields = PATH_FIELDS.filter((field) => input[field] !== undefined);
  return {
    present: fields.length > 0,
    values: fields.flatMap((field) => Array.isArray(input[field]) ? input[field] : [input[field]]),
  };
}

function resourceMatches(value, allowed) {
  if (allowed.has(value)) return true;
  try {
    const url = new URL(value);
    return allowed.has(url.origin) || allowed.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export async function createPermissionScope(projectRoot, options) {
  const root = await realpath(projectRoot);
  const configuredPaths = configuredValues(options, "allowedPaths", ["."]);
  const allowedPaths = [];
  const issues = [];
  for (const name of configuredPaths) {
    const normalized = name.replaceAll("\\", "/");
    if (isAbsolute(name) || /^[a-z]:/i.test(name) || normalized.split("/").includes("..")) {
      issues.push({ code: "permission_path_rejected", path: name });
      continue;
    }
    const candidate = resolve(root, normalized);
    if (!within(root, candidate)) {
      issues.push({ code: "permission_path_rejected", path: name });
      continue;
    }
    try {
      const path = await realpath(candidate);
      if (!within(root, path) || !(await stat(path)).isDirectory()) {
        issues.push({ code: "permission_path_rejected", path: name });
        continue;
      }
      allowedPaths.push(path);
    } catch {
      issues.push({ code: "permission_path_unavailable", path: name });
    }
  }
  const allowedTools = new Set(configuredValues(options, "allowedTools", DEFAULT_TOOLS));
  const allowedCommands = new Set(configuredValues(options, "allowedCommands", [])
    .map((command) => command.replace(/\s+/g, " "))
    .filter((command) => SIMPLE_COMMAND.test(command)));
  const allowedResources = new Set(configuredValues(options, "allowedResources", []));
  const details = {
    hookId: "permission-scope",
    status: "scoped",
    allowedTools: [...allowedTools].sort(),
    allowedPaths: allowedPaths.map((path) => relative(root, path) || ".").sort(),
    allowedCommands: [...allowedCommands].sort(),
    allowedResources: [...allowedResources].sort(),
    issues,
  };
  return {
    root,
    allowedTools,
    allowedPaths,
    allowedCommands,
    allowedResources,
    details,
    content: [
      "Subagent permission scope",
      `Allowed tools: ${details.allowedTools.join(", ") || "none"}.`,
      `Allowed paths: ${details.allowedPaths.join(", ") || "none"}.`,
      `Allowed shell commands: ${details.allowedCommands.join("; ") || "none"}.`,
      `Allowed external resources: ${details.allowedResources.join(", ") || "none"}.`,
      "Calls outside this scope are blocked.",
    ].join("\n"),
  };
}

export async function permissionScopeToolCall(owner, event) {
  const scope = owner.permissionScope;
  if (scope === undefined) return undefined;
  if (!scope.allowedTools.has(event.toolName)) {
    return { block: true, reason: `permission-scope blocks tool ${event.toolName}` };
  }
  if (event.toolName === "bash" || event.toolName === "powershell") {
    const command = typeof event.input?.command === "string" ? event.input.command.trim().replace(/\s+/g, " ") : "";
    if (!SIMPLE_COMMAND.test(command) || !scope.allowedCommands.has(command)) {
      return { block: true, reason: "permission-scope blocks this shell command" };
    }
    event.input.command = command;
    for (const resource of command.match(/https?:\/\/[^\s]+/g) ?? []) {
      if (!resourceMatches(resource, scope.allowedResources)) {
        return { block: true, reason: "permission-scope blocks this external resource" };
      }
    }
  }
  for (const resource of resourceValues(event.input)) {
    if (!resourceMatches(resource, scope.allowedResources)) {
      return { block: true, reason: "permission-scope blocks this external resource" };
    }
  }
  const pathInput = pathValues(event.input);
  if (PATH_TOOLS.has(event.toolName) && !pathInput.present) pathInput.values = ["."];
  if (!pathInput.present && !PATH_TOOLS.has(event.toolName)) return undefined;
  for (const value of pathInput.values) {
    if (typeof value !== "string" || scope.allowedPaths.length === 0) {
      return { block: true, reason: "permission-scope blocks this filesystem path" };
    }
    const candidate = resolve(scope.root, value);
    if (!within(scope.root, candidate)) {
      return { block: true, reason: "permission-scope blocks this filesystem path" };
    }
    const canonical = await existingPath(candidate);
    if (canonical === undefined || !within(scope.root, canonical)
      || !scope.allowedPaths.some((path) => within(path, canonical))) {
      return { block: true, reason: "permission-scope blocks this filesystem path" };
    }
  }
  return undefined;
}

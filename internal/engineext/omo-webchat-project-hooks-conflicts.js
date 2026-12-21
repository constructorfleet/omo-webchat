import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isRecord } from "./omo-webchat-project-hooks-utils.js";

const OWNER_REGISTRY = Symbol.for("omo-webchat.processes.registry.v1");
const RESOURCE_FIELDS = ["resource", "uri", "url", "host"];

function registry() {
  const owners = globalThis[OWNER_REGISTRY];
  if (!(owners instanceof Map)) return undefined;
  if (!(owners.conflictLocks instanceof Map)) owners.conflictLocks = new Map();
  return owners.conflictLocks;
}

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function repositoryIdentity(root) {
  let current = root;
  while (true) {
    const gitPath = join(current, ".git");
    try {
      const info = await lstat(gitPath);
      if (info.isDirectory()) return await realpath(gitPath);
      if (info.isFile()) {
        const contents = await readFile(gitPath, "utf8");
        const match = /^gitdir:\s*(.+)$/i.exec(contents.trim());
        if (match === null) return root;
        const gitDirectory = await realpath(resolve(current, match[1]));
        const worktrees = dirname(gitDirectory);
        return basename(worktrees) === "worktrees" ? await realpath(dirname(worktrees)) : gitDirectory;
      }
      return root;
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") return root;
    }
    const parent = dirname(current);
    if (parent === current || !within(root, parent)) return root;
    current = parent;
  }
}

async function canonicalTarget(path) {
  let current = path;
  const suffix = [];
  while (true) {
    try {
      return resolve(await realpath(current), ...suffix);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT" && error.code !== "ENOTDIR") return undefined;
      const parent = dirname(current);
      if (parent === current) return undefined;
      suffix.unshift(basename(current));
      current = parent;
    }
  }
}

function inputResources(input) {
  if (!isRecord(input)) return [];
  return RESOURCE_FIELDS.flatMap((field) => {
    const value = input[field];
    if (typeof value === "string" && value.trim().length > 0) return [value.trim()];
    return isRecord(value)
      ? RESOURCE_FIELDS.flatMap((nested) => typeof value[nested] === "string" ? [value[nested].trim()] : [])
      : [];
  });
}

function resourceKey(repository, value) {
  try {
    const url = new URL(value);
    return `resource:${repository}:${url.origin}${url.pathname}`;
  } catch {
    return `resource:${repository}:${value}`;
  }
}

export async function conflictDetectionToolCall(owner, event) {
  if (owner.conflictDetection !== true || !isRecord(event.input)) return undefined;
  const rawPaths = event.toolName === "edit" || event.toolName === "write"
    ? event.input.path
    : undefined;
  const paths = rawPaths === undefined ? [] : Array.isArray(rawPaths) ? rawPaths : [rawPaths];
  const resources = inputResources(event.input);
  if (paths.length === 0 && resources.length === 0) return undefined;
  const root = await realpath(owner.cwd);
  const repository = await repositoryIdentity(root);
  const locks = registry();
  if (locks === undefined) return undefined;
  const claims = [];
  for (const path of paths) {
    if (typeof path !== "string") {
      return { block: true, reason: "conflict-detection could not resolve this file path" };
    }
    const candidate = resolve(root, path);
    if (!within(root, candidate)) {
      return { block: true, reason: "conflict-detection blocks file paths outside the child worktree" };
    }
    const canonical = await canonicalTarget(candidate);
    if (canonical === undefined || !within(root, canonical)) {
      return { block: true, reason: "conflict-detection blocks file paths outside the child worktree" };
    }
    const relativePath = relative(root, canonical).split(sep).join("/");
    claims.push({ key: `file:${repository}:${relativePath}`, description: relativePath });
  }
  for (const resource of resources) {
    claims.push({ key: resourceKey(repository, resource), description: resource });
  }
  for (const claim of claims) {
    const existing = locks.get(claim.key);
    if (existing !== undefined && existing.sessionId !== owner.sessionId) {
      const agent = existing.taskId ?? existing.sessionId;
      return {
        block: true,
        reason: `conflict-detection: ${claim.description} is already claimed by subagent ${agent}`,
      };
    }
  }
  owner.conflictKeys ??= new Set();
  for (const claim of claims) {
    if (!locks.has(claim.key)) {
      locks.set(claim.key, { sessionId: owner.sessionId, taskId: owner.taskId });
    }
    owner.conflictKeys.add(claim.key);
  }
  return undefined;
}

export function releaseConflictLocks(owner) {
  const locks = registry();
  if (locks === undefined) return 0;
  let released = 0;
  for (const key of owner.conflictKeys ?? []) {
    if (locks.get(key)?.sessionId === owner.sessionId && locks.delete(key)) released++;
  }
  owner.conflictKeys?.clear();
  return released;
}

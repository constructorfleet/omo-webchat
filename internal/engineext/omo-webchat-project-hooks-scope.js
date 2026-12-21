import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { isRecord, redactContext } from "./omo-webchat-project-hooks-utils.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";

const STATUS_OUTPUT_LIMIT = 1024 * 1024;
const DEFAULT_FILE_LIMIT = 128;
const MAX_FILE_LIMIT = 256;
const MAX_PATH_LENGTH = 1024;
const DEFAULT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;

function scopePath(value) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 512
    || isAbsolute(value) || /^[a-z]:/i.test(value) || value.includes("\\")) return undefined;
  const path = value.replace(/\/+$/, "");
  if (path === "." || path === "") return ".";
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return undefined;
  return parts.join("/");
}

function pathRules(value, name, required) {
  if (value === undefined && !required) return { paths: [], issues: [] };
  if (!Array.isArray(value) || value.length > 32) {
    return { paths: [], issues: [{ code: `${name}_invalid` }] };
  }
  const paths = [];
  const issues = [];
  for (const item of value) {
    const path = scopePath(item);
    if (path === undefined) issues.push({ code: `${name}_path_invalid` });
    else paths.push(path);
  }
  if (required && paths.length === 0 && issues.length === 0) issues.push({ code: `${name}_missing` });
  return { paths: [...new Set(paths)], issues };
}

function ruleMatches(path, rule) {
  return rule === "." || path === rule || path.startsWith(`${rule}/`);
}

function displayPath(path) {
  return redactContext(path).replace(/[\r\n\0]/g, " ").slice(0, MAX_PATH_LENGTH);
}

function statusEntries(rawOutput) {
  return rawOutput.toString("utf8").split("\0")
    .filter((entry) => entry.length >= 4)
    .map((entry) => ({ code: entry.slice(0, 2), path: entry.slice(3) }));
}

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function untrackedHash(root, cwd, path, maxFileBytes) {
  if (path.length > MAX_PATH_LENGTH || isAbsolute(path)) return { status: "rejected" };
  const candidate = resolve(cwd, path);
  if (!within(cwd, candidate)) return { status: "rejected" };
  let info;
  try {
    info = await lstat(candidate);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { status: "unavailable" };
    throw error;
  }
  if (info.isSymbolicLink() || !info.isFile()) return { status: "not_regular" };
  if (info.size > maxFileBytes) return { status: "too_large" };
  const canonical = await realpath(candidate);
  if (!within(root, canonical)) return { status: "rejected" };
  const file = await open(canonical, "r");
  try {
    const current = await file.stat();
    if (!current.isFile() || current.size > maxFileBytes) return { status: "too_large" };
    const content = Buffer.alloc(maxFileBytes + 1);
    const { bytesRead } = await file.read(content, 0, content.length, 0);
    if (bytesRead > maxFileBytes) return { status: "too_large" };
    return {
      status: "hashed",
      hash: createHash("sha256").update(content.subarray(0, bytesRead)).digest("hex"),
      size: bytesRead,
    };
  } finally {
    await file.close();
  }
}

async function trackedDiffHash(cwd, head, path, timeoutMs, signal) {
  const literalPath = `:(literal)${path}`;
  if (head !== undefined) {
    const result = await runProjectCommand({
      command: "git",
      args: ["diff", "--binary", head, "--", literalPath],
      cwd,
      timeoutMs,
      maxOutputBytes: 0,
      hashOutput: true,
      environment: { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
      signal,
    });
    return result.status === "passed" ? result.outputHash : undefined;
  }
  const hashes = [];
  for (const args of [
    ["diff", "--cached", "--binary", "--", literalPath],
    ["diff", "--binary", "--", literalPath],
  ]) {
    const result = await runProjectCommand({
      command: "git",
      args,
      cwd,
      timeoutMs,
      maxOutputBytes: 0,
      hashOutput: true,
      environment: { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
      signal,
    });
    if (result.status !== "passed") return undefined;
    hashes.push(result.outputHash);
  }
  return createHash("sha256").update(hashes.join("\0")).digest("hex");
}

async function captureScope(cwd, options, signal) {
  const timeoutMs = Number.isInteger(options.timeoutMs)
    ? Math.max(1000, Math.min(options.timeoutMs, 60_000))
    : DEFAULT_TIMEOUT_MS;
  const maxFiles = Number.isInteger(options.maxFiles)
    ? Math.max(1, Math.min(options.maxFiles, MAX_FILE_LIMIT))
    : DEFAULT_FILE_LIMIT;
  const maxFileBytes = Number.isInteger(options.maxFileBytes)
    ? Math.max(1024, Math.min(options.maxFileBytes, 8 * 1024 * 1024))
    : DEFAULT_FILE_BYTES;
  const headResult = await runProjectCommand({
    command: "git",
    args: ["rev-parse", "--verify", "HEAD"],
    cwd,
    timeoutMs,
    maxOutputBytes: 256,
    environment: { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    signal,
  });
  const head = headResult.status === "passed" ? headResult.output.trim() : undefined;
  const statusResult = await runProjectCommand({
    command: "git",
    args: ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"],
    cwd,
    timeoutMs,
    maxOutputBytes: STATUS_OUTPUT_LIMIT,
    rawOutput: true,
    environment: { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    signal,
  });
  if (statusResult.status !== "passed") {
    return { status: "unavailable", head, files: new Map(), issues: [{ code: "git_status_unavailable" }] };
  }
  const entries = statusEntries(statusResult.rawOutput ?? Buffer.alloc(0));
  const issues = [];
  if (statusResult.truncated || entries.length > maxFiles) issues.push({ code: "git_status_truncated", limit: maxFiles });
  const root = await realpath(cwd);
  const files = new Map();
  let totalUntrackedBytes = 0;
  for (const entry of entries.slice(0, maxFiles)) {
    if (entry.path.length > MAX_PATH_LENGTH) {
      issues.push({ code: "git_path_too_long" });
      continue;
    }
    let hash;
    if (entry.code === "??") {
      const result = await untrackedHash(root, cwd, entry.path, Math.min(maxFileBytes, MAX_TOTAL_BYTES - totalUntrackedBytes));
      if (result.status !== "hashed") {
        issues.push({ code: `untracked_${result.status}`, path: displayPath(entry.path) });
      } else {
        totalUntrackedBytes += result.size;
        hash = result.hash;
      }
    } else {
      hash = await trackedDiffHash(cwd, head, entry.path, timeoutMs, signal);
      if (hash === undefined) issues.push({ code: "git_diff_unavailable", path: displayPath(entry.path) });
    }
    files.set(entry.path, { code: entry.code, hash });
  }
  return {
    status: issues.length === 0 ? "captured" : "partial",
    head,
    files,
    issues,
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

export async function initializeDiffScope(owner, cwd, options, signal) {
  const allowed = pathRules(options.allowedPaths, "allowed_paths", true);
  const denied = pathRules(options.deniedPaths, "denied_paths", false);
  const issues = [...allowed.issues, ...denied.issues];
  owner.diffScopeOptions = {
    ...options,
    allowedPaths: allowed.paths,
    deniedPaths: denied.paths,
  };
  owner.diffScopeAttempts = 0;
  if (issues.length > 0) {
    owner.diffScopeBaseline = undefined;
    return {
      details: { hookId: "diff-scope-validation", status: "configuration-required", issues },
      content: "Diff scope validation requires valid allowedPaths and deniedPaths settings.",
    };
  }
  const baseline = await captureScope(cwd, options, signal);
  owner.diffScopeBaseline = baseline;
  return {
    details: {
      hookId: "diff-scope-validation",
      status: baseline.status,
      baselinePaths: [...baseline.files.keys()].map(displayPath),
      issues: baseline.issues,
    },
    content: baseline.status === "captured"
      ? "Diff scope validation captured the child worktree baseline before work began."
      : "Diff scope validation could not capture a complete Git baseline.",
  };
}

export async function diffScopeValidationBeforeSettle(owner, event) {
  const options = owner.diffScopeOptions;
  if (options === undefined || owner.parentSessionId === undefined || event.outcome !== "completed") return undefined;
  const baseline = owner.diffScopeBaseline;
  if (baseline?.status !== "captured") {
    const details = {
      hookId: "diff-scope-validation",
      status: "blocked",
      issues: baseline?.issues ?? [{ code: "diff_scope_baseline_missing" }],
      changedPaths: [],
      taskId: owner.taskId,
    };
    return {
      continue: false,
      entries: [validationEntry(details, "Diff scope validation is blocked because it could not capture a complete child baseline.")],
    };
  }
  const current = await captureScope(owner.cwd, options, owner.hookSignal);
  if (current.status !== "captured" || current.head !== baseline.head) {
    const details = {
      hookId: "diff-scope-validation",
      status: "blocked",
      issues: [
        ...current.issues,
        ...(current.head !== baseline.head ? [{ code: "git_head_changed" }] : []),
      ],
      changedPaths: [],
      taskId: owner.taskId,
    };
    return {
      continue: false,
      entries: [validationEntry(details, "Diff scope validation is blocked because the child worktree changed its Git baseline or could not be inspected.")],
    };
  }

  const paths = new Set([...baseline.files.keys(), ...current.files.keys()]);
  const changedPaths = [];
  for (const path of [...paths].sort()) {
    const before = baseline.files.get(path);
    const after = current.files.get(path);
    if (before?.code === after?.code && before?.hash === after?.hash) continue;
    const denied = options.deniedPaths.some((rule) => ruleMatches(path, rule));
    const allowed = !denied && options.allowedPaths.some((rule) => ruleMatches(path, rule));
    changedPaths.push({
      path: displayPath(path),
      change: before === undefined ? "added" : after === undefined ? "removed" : "modified",
      status: allowed ? "allowed" : "out-of-scope",
    });
  }
  const outOfScope = changedPaths.filter((path) => path.status !== "allowed");
  const attempts = owner.diffScopeAttempts ?? 0;
  const maxCorrections = Number.isSafeInteger(options.maxCorrections)
    ? Math.max(0, Math.min(options.maxCorrections, 2))
    : 1;
  const details = {
    hookId: "diff-scope-validation",
    status: outOfScope.length === 0 ? "passed" : "failed",
    taskId: owner.taskId,
    changedPaths,
    outOfScope,
    attempts: outOfScope.length === 0 ? attempts : attempts + 1,
  };
  if (outOfScope.length === 0) {
    return {
      entries: [validationEntry(details, "Diff scope validation found no unauthorized or out-of-scope changes.")],
    };
  }

  owner.diffScopeAttempts = attempts + 1;
  const retry = attempts < maxCorrections;
  const content = outOfScope.map((path) => `${path.path}: ${path.status}`).join("\n");
  return {
    continue: retry,
    entries: [validationEntry(
      details,
      `Diff scope validation ${retry ? "found out-of-scope changes; revert or move them and try again" : "failed after its correction budget"}:\n${content}`,
    )],
  };
}

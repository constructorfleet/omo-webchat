import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, realpath, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  projectRootForSession,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";

const SNAPSHOT_DIRECTORY_SEGMENTS = [".omo", "webchat", "snapshots"];
const STATUS_OUTPUT_LIMIT = 1024 * 1024;
const SNAPSHOT_TIMEOUT_MS = 15_000;
const UNTRACKED_FILE_LIMIT = 2 * 1024 * 1024;
const UNTRACKED_TOTAL_LIMIT = 32 * 1024 * 1024;

function statusPaths(rawOutput, maxFiles) {
  const entries = rawOutput.toString("utf8").split("\0").filter((entry) => entry.length >= 4);
  return {
    total: entries.length,
    paths: entries.slice(0, maxFiles).map((entry) => ({
      rawPath: entry.slice(3),
      path: redactContext(entry.slice(3)).slice(0, 1024),
      indexStatus: entry[0],
      worktreeStatus: entry[1],
      untracked: entry[0] === "?" && entry[1] === "?",
    })),
  };
}

async function hashUntrackedFile(root, cwd, path, maxBytes) {
  if (isAbsolute(path)) return { status: "rejected" };
  const candidate = resolve(cwd, path);
  const candidateRelative = relative(cwd, candidate);
  if (candidateRelative === ".." || candidateRelative.startsWith(`..${sep}`) || isAbsolute(candidateRelative)) {
    return { status: "rejected" };
  }
  let info;
  try {
    info = await lstat(candidate);
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) return { status: "unavailable" };
    throw error;
  }
  if (info.isSymbolicLink() || !info.isFile()) return { status: "not_regular" };
  if (info.size > maxBytes) return { status: "too_large", size: info.size };
  let pathOnDisk;
  try {
    pathOnDisk = await realpath(candidate);
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) return { status: "unavailable" };
    throw error;
  }
  const actualRelative = relative(root, pathOnDisk);
  if (actualRelative === ".." || actualRelative.startsWith(`..${sep}`) || isAbsolute(actualRelative)) {
    return { status: "rejected" };
  }
  let file;
  try {
    file = await open(pathOnDisk, "r");
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) return { status: "unavailable" };
    throw error;
  }
  try {
    const current = await file.stat();
    if (!current.isFile() || current.size > maxBytes) return { status: "too_large", size: current.size };
    const buffer = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > maxBytes) return { status: "too_large", size: bytesRead };
    return {
      status: "hashed",
      size: bytesRead,
      sha256: createHash("sha256").update(buffer.subarray(0, bytesRead)).digest("hex"),
    };
  } finally {
    await file.close();
  }
}

async function saveSnapshot(projectRoot, sessionId, record) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: SNAPSHOT_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o770],
  });
  if (state === undefined) return { path: undefined, status: "rejected" };
  const destination = join(state.directory, `${sessionId}.json`);
  const temporary = join(state.directory, `.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(record), { flag: "wx", mode: 0o660 });
    try {
      await link(temporary, destination);
      return { path: relative(state.root, destination).replaceAll("\\", "/"), status: "captured" };
    } catch (error) {
      if (isRecord(error) && error.code === "EEXIST") {
        return { path: relative(state.root, destination).replaceAll("\\", "/"), status: "existing" };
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

export async function workspaceSnapshot({ cwd, sessionId, options, signal }) {
  const issues = [];
  const timeoutMs = Number.isInteger(options.timeoutMs)
    ? Math.max(1000, Math.min(options.timeoutMs, 60_000))
    : SNAPSHOT_TIMEOUT_MS;
  const maxFiles = Number.isInteger(options.maxFiles) ? Math.max(1, Math.min(options.maxFiles, 1000)) : 256;
  const maxFileBytes = Number.isInteger(options.maxFileBytes)
    ? Math.max(1024, Math.min(options.maxFileBytes, 8 * 1024 * 1024))
    : UNTRACKED_FILE_LIMIT;
  const maxTotalBytes = Number.isInteger(options.maxTotalBytes)
    ? Math.max(1024, Math.min(options.maxTotalBytes, 128 * 1024 * 1024))
    : UNTRACKED_TOTAL_LIMIT;
  const environment = { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" };
  const headResult = await runProjectCommand({
    command: "git",
    args: ["rev-parse", "--verify", "HEAD"],
    cwd,
    timeoutMs,
    maxOutputBytes: 256,
    environment,
    signal,
  });
  const head = headResult.status === "passed" ? headResult.output.trim() : undefined;
  if (head === undefined) issues.push({ code: "git_head_unavailable" });

  const statusResult = await runProjectCommand({
    command: "git",
    args: ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"],
    cwd,
    timeoutMs,
    maxOutputBytes: STATUS_OUTPUT_LIMIT,
    rawOutput: true,
    environment,
    signal,
  });
  if (statusResult.status !== "passed") {
    const details = {
      hookId: "workspace-snapshot",
      status: "unavailable",
      sessionId,
      head,
      paths: [],
      untrackedFiles: [],
      issues: [...issues, { code: "git_status_unavailable" }],
    };
    return { details, content: "Workspace snapshot could not read Git status for this session." };
  }
  const parsedStatus = statusPaths(statusResult.rawOutput ?? Buffer.alloc(0), maxFiles);
  if (statusResult.truncated || parsedStatus.total > maxFiles) {
    issues.push({ code: "git_status_truncated", limit: maxFiles });
  }

  const diffCommands = head === undefined
    ? [["diff", "--binary", "--cached"], ["diff", "--binary"]]
    : [["diff", "--binary", "HEAD"]];
  const diffResults = [];
  for (const args of diffCommands) {
    const result = await runProjectCommand({
      command: "git",
      args,
      cwd,
      timeoutMs,
      maxOutputBytes: 0,
      hashOutput: true,
      environment,
      signal,
    });
    diffResults.push(result);
    if (result.status !== "passed") issues.push({ code: "git_diff_unavailable" });
  }
  const diffHash = diffResults.length === 1
    ? diffResults[0].outputHash
    : createHash("sha256").update(diffResults.map((result) => result.outputHash ?? "").join("\0")).digest("hex");
  const diffBytes = diffResults.reduce((total, result) => total + result.outputBytes, 0);

  const root = await realpath(cwd);
  let untrackedBytes = 0;
  const untrackedFiles = [];
  for (const entry of parsedStatus.paths.filter((path) => path.untracked)) {
    const remainingBytes = maxTotalBytes - untrackedBytes;
    if (remainingBytes <= 0) {
      issues.push({ code: "untracked_hash_limit_reached", limit: maxTotalBytes });
      break;
    }
    const result = await hashUntrackedFile(root, cwd, entry.rawPath, Math.min(maxFileBytes, remainingBytes));
    if (result.status === "hashed") {
      untrackedBytes += result.size;
      untrackedFiles.push({
        path: entry.path,
        sha256: result.sha256,
        size: result.size,
      });
    } else {
      issues.push({ code: `untracked_${result.status}`, path: entry.path });
      untrackedFiles.push({ path: entry.path, status: result.status });
    }
  }
  const paths = parsedStatus.paths.map(({ rawPath, untracked, ...entry }) => entry);
  const record = {
    version: 1,
    sessionId,
    capturedAt: new Date().toISOString(),
    head,
    paths,
    untrackedFiles,
    diffHash,
    diffBytes,
    truncated: statusResult.truncated || parsedStatus.total > maxFiles,
    issues,
  };
  let saved;
  try {
    saved = await saveSnapshot(projectRootForSession(cwd), sessionId, record);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    issues.push({ code: "snapshot_persist_failed" });
    saved = { path: undefined, status: "failed" };
  }
  if (saved.status === "rejected") issues.push({ code: "snapshot_path_rejected" });
  const details = {
    hookId: "workspace-snapshot",
    status: issues.length > 0 ? "partial" : saved.status,
    sessionId,
    head,
    paths,
    untrackedFiles,
    diffHash,
    diffBytes,
    snapshotPath: saved.path,
    issues,
  };
  return {
    details,
    content: `Workspace snapshot ${saved.status}: ${head ?? "Git HEAD unavailable"} with ${paths.length} changed path(s).`,
  };
}

import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";

const ARTIFACT_DIRECTORY_SEGMENTS = [".omo", "webchat", "artifacts"];
const MAX_ARTIFACT_COUNT = 64;
const MAX_ARTIFACT_PATH_LENGTH = 512;
const MAX_ARTIFACT_FILE_BYTES = 8 * 1024 * 1024;
const MAX_ARTIFACT_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_PATCH_BYTES = 4 * 1024 * 1024;
const ARTIFACT_TIMEOUT_MS = 30_000;
const TEXT_EXTENSIONS = new Set([".diff", ".json", ".log", ".md", ".patch", ".text", ".toml", ".txt", ".yaml", ".yml"]);

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function artifactPath(value) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > MAX_ARTIFACT_PATH_LENGTH
    || isAbsolute(value) || /^[a-z]:/i.test(value) || value.includes("\\")) return undefined;
  const parts = value.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) return undefined;
  return parts.join("/");
}

function displayPath(value) {
  return redactContext(value).replace(/[\r\n\0]/g, " ").slice(0, MAX_ARTIFACT_PATH_LENGTH);
}

async function readArtifact(root, path, maxBytes) {
  let current = root;
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    const candidate = join(current, part);
    let info;
    try {
      info = await lstat(candidate);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") return { status: "missing" };
      if (isRecord(error) && error.code === "EACCES") return { status: "unavailable" };
      throw error;
    }
    if (info.isSymbolicLink()) return { status: "rejected" };
    if (index < parts.length - 1 && !info.isDirectory()) return { status: "rejected" };
    if (index === parts.length - 1 && !info.isFile()) return { status: "not_regular" };
    try {
      current = await realpath(candidate);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") return { status: "missing" };
      if (isRecord(error) && error.code === "EACCES") return { status: "unavailable" };
      throw error;
    }
    if (!within(root, current)) return { status: "rejected" };
  }
  let file;
  try {
    file = await open(current, "r");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { status: "missing" };
    if (isRecord(error) && error.code === "EACCES") return { status: "unavailable" };
    throw error;
  }
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBytes) return { status: "too_large" };
    const buffer = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > maxBytes) return { status: "too_large" };
    return { status: "read", content: buffer.subarray(0, bytesRead) };
  } finally {
    await file.close();
  }
}

async function ensureArchiveParent(root, path) {
  const parts = path.split("/").slice(0, -1);
  let current = root;
  for (const part of parts) {
    const candidate = join(current, part);
    try {
      await mkdir(candidate, { mode: 0o700 });
    } catch (error) {
      if (!isRecord(error) || error.code !== "EEXIST") throw error;
    }
    const info = await lstat(candidate);
    if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
    current = await realpath(candidate);
    if (!within(root, current)) return undefined;
  }
  return current;
}

async function writeAtomic(path, content) {
  const temporary = join(
    path.slice(0, path.lastIndexOf(sep)),
    `.${path.slice(path.lastIndexOf(sep) + 1)}.${randomUUID()}.tmp`,
  );
  try {
    await writeFile(temporary, content, { flag: "wx", mode: 0o600 });
    await rename(temporary, path);
  } finally {
    try {
      await unlink(temporary);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") throw error;
    }
  }
}

async function archiveFile(archiveRoot, sourceRoot, sourcePath, content, maxBytes) {
  if (content.length > maxBytes) return { status: "too_large" };
  const parent = await ensureArchiveParent(archiveRoot, sourcePath);
  if (parent === undefined) return { status: "rejected" };
  const destination = resolve(archiveRoot, sourcePath);
  if (!within(archiveRoot, destination)) return { status: "rejected" };
  let archived = content;
  if (TEXT_EXTENSIONS.has(extname(sourcePath).toLowerCase())) {
    archived = Buffer.from(redactContext(content.toString("utf8")), "utf8");
  }
  await writeAtomic(destination, archived);
  return {
    status: "collected",
    path: relative(sourceRoot, destination).replaceAll("\\", "/"),
    size: archived.length,
    sha256: createHash("sha256").update(archived).digest("hex"),
  };
}

async function collectPatch(cwd, archiveRoot, projectRoot, signal) {
  const head = await runProjectCommand({
    command: "git",
    args: ["rev-parse", "--verify", "HEAD"],
    cwd,
    timeoutMs: ARTIFACT_TIMEOUT_MS,
    maxOutputBytes: 256,
    signal,
  });
  let output = "";
  let truncated = false;
  if (head.status === "passed") {
    const patch = await runProjectCommand({
      command: "git",
      args: ["diff", "--binary", "HEAD"],
      cwd,
      timeoutMs: ARTIFACT_TIMEOUT_MS,
      maxOutputBytes: MAX_PATCH_BYTES,
      signal,
    });
    if (patch.status !== "passed") return { status: patch.status };
    output = patch.output;
    truncated = patch.truncated;
  } else {
    const patches = [];
    for (const args of [["diff", "--cached", "--binary"], ["diff", "--binary"]]) {
      const patch = await runProjectCommand({
        command: "git",
        args,
        cwd,
        timeoutMs: ARTIFACT_TIMEOUT_MS,
        maxOutputBytes: MAX_PATCH_BYTES,
        signal,
      });
      if (patch.status !== "passed") return { status: patch.status };
      patches.push(patch.output);
      truncated ||= patch.truncated;
    }
    output = patches.join("\n");
  }
  if (output.length === 0) return { status: "empty", truncated };
  const path = join(archiveRoot, "changes.patch");
  if (!within(projectRoot, path)) return { status: "rejected" };
  await writeAtomic(path, Buffer.from(output, "utf8"));
  return {
    status: truncated ? "partial" : "collected",
    path: relative(projectRoot, path).replaceAll("\\", "/"),
    size: Buffer.byteLength(output),
    truncated,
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

export async function artifactCollectionBeforeSettle(owner, event) {
  const options = owner.artifactCollectionOptions;
  if (options === undefined || owner.parentSessionId === undefined || event.outcome !== "completed") return undefined;
  if (typeof owner.taskId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(owner.taskId)) {
    return {
      entries: [validationEntry({
        hookId: "artifact-collection",
        status: "unavailable",
        issues: [{ code: "artifact_task_id_invalid" }],
      }, "Artifact collection could not identify a safe task archive path.")],
    };
  }

  const projectRoot = await realpath(projectRootForTaskSession(owner.cwd));
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: [...ARTIFACT_DIRECTORY_SEGMENTS, owner.taskId],
    modes: [0o755, 0o755, 0o700, 0o700],
  });
  if (state === undefined) {
    return {
      entries: [validationEntry({
        hookId: "artifact-collection",
        status: "unavailable",
        taskId: owner.taskId,
        issues: [{ code: "artifact_archive_path_rejected" }],
      }, "Artifact collection could not create a safe project archive directory.")],
    };
  }

  const issues = [];
  const patch = await collectPatch(owner.cwd, state.directory, projectRoot, owner.hookSignal);
  if (patch.status !== "collected" && patch.status !== "empty") {
    issues.push({ code: "artifact_patch_unavailable", status: patch.status });
  }
  const configured = options.artifactPaths === undefined
    ? []
    : Array.isArray(options.artifactPaths)
      ? options.artifactPaths
      : [options.artifactPaths];
  if (configured.length > MAX_ARTIFACT_COUNT) issues.push({ code: "artifact_path_count_exceeded" });
  const artifacts = [];
  let totalBytes = 0;
  for (const value of configured.slice(0, MAX_ARTIFACT_COUNT)) {
    const source = artifactPath(value);
    if (source === undefined) {
      artifacts.push({ source: displayPath(String(value)), status: "rejected" });
      issues.push({ code: "artifact_source_path_rejected" });
      continue;
    }
    const result = await readArtifact(owner.cwd, source, Math.min(
      MAX_ARTIFACT_FILE_BYTES,
      MAX_ARTIFACT_TOTAL_BYTES - totalBytes,
    ));
    if (result.status !== "read") {
      artifacts.push({ source: displayPath(source), status: result.status });
      issues.push({ code: `artifact_source_${result.status}`, path: displayPath(source) });
      continue;
    }
    totalBytes += result.content.length;
    const archived = await archiveFile(
      state.directory,
      projectRoot,
      source,
      result.content,
      MAX_ARTIFACT_FILE_BYTES,
    );
    artifacts.push({
      source: displayPath(source),
      ...archived,
    });
    if (archived.status !== "collected") issues.push({ code: `artifact_archive_${archived.status}` });
  }
  const manifest = {
    version: 1,
    taskId: owner.taskId,
    rootSessionId: owner.rootSessionId,
    collectedAt: new Date().toISOString(),
    patch,
    artifacts,
    issues,
  };
  const manifestPath = join(state.directory, "manifest.json");
  await writeAtomic(manifestPath, Buffer.from(JSON.stringify(manifest, null, 2), "utf8"));
  const details = {
    hookId: "artifact-collection",
    status: issues.length === 0 ? "collected" : "partial",
    taskId: owner.taskId,
    patch: {
      status: patch.status,
      ...(patch.path === undefined ? {} : { path: patch.path }),
      ...(patch.size === undefined ? {} : { size: patch.size }),
      ...(patch.truncated === undefined ? {} : { truncated: patch.truncated }),
    },
    artifacts: artifacts.map(({ source, status, path, size, sha256 }) => ({
      source,
      status,
      ...(path === undefined ? {} : { path }),
      ...(size === undefined ? {} : { size }),
      ...(sha256 === undefined ? {} : { sha256 }),
    })),
    manifestPath: relative(projectRoot, manifestPath).replaceAll("\\", "/"),
    issues,
  };
  return {
    entries: [validationEntry(
      details,
      `Artifact collection ${details.status}: ${artifacts.filter((item) => item.status === "collected").length} configured artifact(s); patch ${patch.status}.`,
    )],
  };
}

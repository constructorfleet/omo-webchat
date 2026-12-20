import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const EXPORT_DIRECTORY_SEGMENTS = [".omo", "webchat", "exports"];
const HANDOFF_DIRECTORY_SEGMENTS = [".omo", "webchat", "handoffs"];
const DECISION_DIRECTORY_SEGMENTS = [".omo", "webchat", "decisions"];
const ARTIFACT_DIRECTORY_SEGMENTS = [".omo", "webchat", "artifacts"];
const MAX_HANDOFFS = 256;
const MAX_RECORD_BYTES = 64 * 1024;
const MAX_TRANSCRIPT_ENTRIES = 10_000;
const MAX_TRANSCRIPT_BYTES = 8 * 1024 * 1024;
const MAX_TRANSCRIPT_LINE_BYTES = 64 * 1024;
const MAX_ARTIFACT_FILES = 128;
const MAX_ARTIFACT_BYTES = 16 * 1024 * 1024;
const MAX_ARTIFACT_FILE_BYTES = 4 * 1024 * 1024;
const MAX_EXPORTED_TEXT = 32 * 1024;
const TEXT_EXTENSIONS = new Set([".diff", ".json", ".log", ".md", ".patch", ".text", ".toml", ".txt", ".yaml", ".yml"]);
const TASK_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function safeTaskId(value) {
  return typeof value === "string" && TASK_ID_PATTERN.test(value) ? value : undefined;
}

function safeRelativePath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 512
    || isAbsolute(value) || /^[a-z]:/i.test(value) || value.includes("\\")) return undefined;
  const segments = value.split("/");
  return segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")
    ? undefined
    : segments.join("/");
}

async function readProjectFile(root, path, maxBytes = MAX_RECORD_BYTES) {
  const safePath = safeRelativePath(path);
  if (safePath === undefined) return { status: "rejected" };
  let current = root;
  const segments = safePath.split("/");
  for (const [index, segment] of segments.entries()) {
    const candidate = join(current, segment);
    let info;
    try {
      info = await lstat(candidate);
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) {
        return { status: error.code === "ENOENT" ? "missing" : "unavailable" };
      }
      throw error;
    }
    if (info.isSymbolicLink() || (index < segments.length - 1 ? !info.isDirectory() : !info.isFile())) {
      return { status: "rejected" };
    }
    current = await realpath(candidate);
    if (!within(root, current)) return { status: "rejected" };
  }
  let file;
  try {
    file = await open(current, "r");
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) {
      return { status: error.code === "ENOENT" ? "missing" : "unavailable" };
    }
    throw error;
  }
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBytes) return { status: "too_large" };
    const content = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await file.read(content, 0, content.length, 0);
    if (bytesRead > maxBytes) return { status: "too_large" };
    return { status: "read", content: content.subarray(0, bytesRead) };
  } finally {
    await file.close();
  }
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

async function ensureExportParent(exportRoot, path) {
  let current = exportRoot;
  const segments = path.split("/").slice(0, -1);
  for (const segment of segments) {
    const candidate = join(current, segment);
    try {
      await mkdir(candidate, { mode: 0o700 });
    } catch (error) {
      if (!isRecord(error) || error.code !== "EEXIST") throw error;
    }
    const info = await lstat(candidate);
    if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
    current = await realpath(candidate);
    if (!within(exportRoot, current)) return undefined;
  }
  return current;
}

async function writeExportFile(exportRoot, path, content, files) {
  const safePath = safeRelativePath(path);
  if (safePath === undefined) return { status: "rejected" };
  const parent = await ensureExportParent(exportRoot, safePath);
  if (parent === undefined) return { status: "rejected" };
  const destination = join(exportRoot, safePath);
  if (!within(exportRoot, destination)) return { status: "rejected" };
  const output = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  await writeAtomic(destination, output);
  files.push({
    path: safePath,
    size: output.length,
    sha256: createHash("sha256").update(output).digest("hex"),
  });
  return { status: "exported" };
}

async function readSessionHandoffs(root, rootSessionId) {
  const directory = join(root, ...HANDOFF_DIRECTORY_SEGMENTS);
  let entries;
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) return [];
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) return [];
    throw error;
  }
  const handoffs = [];
  for (const entry of entries.slice(0, MAX_HANDOFFS)) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const taskId = safeTaskId(entry.name.slice(0, -5));
    if (taskId === undefined) continue;
    const result = await readProjectFile(root, [...HANDOFF_DIRECTORY_SEGMENTS, entry.name].join("/"));
    if (result.status !== "read") continue;
    let record;
    try {
      record = JSON.parse(result.content.toString("utf8"));
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
    if (!isRecord(record) || record.rootSessionId !== rootSessionId || record.taskId !== taskId) continue;
    handoffs.push({
      taskId,
      ...(typeof record.sessionId === "string" ? { sessionId: record.sessionId } : {}),
      ...(typeof record.outcome === "string" ? { outcome: record.outcome } : {}),
      ...(typeof record.status === "string" ? { status: record.status } : {}),
      ...(typeof record.summary === "string" ? { summary: redactContext(record.summary).slice(0, 1000) } : {}),
    });
  }
  return handoffs.sort((left, right) => left.taskId.localeCompare(right.taskId));
}

function contentText(content) {
  if (typeof content === "string") return redactContext(content).slice(0, MAX_EXPORTED_TEXT);
  if (!Array.isArray(content)) return "";
  return content.map((part) => {
    if (!isRecord(part)) return "";
    if (part.type === "text" && typeof part.text === "string") {
      return redactContext(part.text).slice(0, MAX_EXPORTED_TEXT);
    }
    if (part.type === "toolCall" && typeof part.name === "string") return `[tool call: ${part.name}]`;
    if (part.type === "image") return "[image omitted]";
    if (part.type === "thinking") return "[thinking omitted]";
    return "";
  }).filter(Boolean).join("\n").slice(0, MAX_EXPORTED_TEXT);
}

function projectTranscriptEntry(entry) {
  if (!isRecord(entry) || typeof entry.type !== "string") return undefined;
  const base = {
    type: entry.type.slice(0, 80),
    ...(typeof entry.id === "string" ? { id: entry.id.slice(0, 128) } : {}),
    ...(typeof entry.parentId === "string" || entry.parentId === null ? { parentId: entry.parentId } : {}),
    ...(typeof entry.timestamp === "string" ? { timestamp: entry.timestamp.slice(0, 64) } : {}),
  };
  if (entry.type === "message" && isRecord(entry.message)) {
    return {
      ...base,
      role: typeof entry.message.role === "string" ? entry.message.role.slice(0, 32) : "unknown",
      content: contentText(entry.message.content),
    };
  }
  if (entry.type === "compaction" && typeof entry.summary === "string") {
    return { ...base, summary: redactContext(entry.summary).slice(0, MAX_EXPORTED_TEXT) };
  }
  return base;
}

async function exportTranscript(owner, exportRoot, files, policy) {
  const manager = owner.sessionManager;
  if (typeof manager?.entries !== "function") return { status: "unavailable", entries: 0, truncated: false };
  const maxEntries = Number.isSafeInteger(policy.maxEntries)
    ? Math.max(1, Math.min(policy.maxEntries, MAX_TRANSCRIPT_ENTRIES))
    : MAX_TRANSCRIPT_ENTRIES;
  const maxBytes = Number.isSafeInteger(policy.maxTranscriptBytes)
    ? Math.max(1024, Math.min(policy.maxTranscriptBytes, MAX_TRANSCRIPT_BYTES))
    : MAX_TRANSCRIPT_BYTES;
  const lines = [];
  let bytes = 0;
  let entries = 0;
  let truncated = false;
  for await (const entry of manager.entries()) {
    if (entries >= maxEntries) {
      truncated = true;
      break;
    }
    const projected = projectTranscriptEntry(entry);
    if (projected === undefined) continue;
    let line = JSON.stringify(projected);
    if (Buffer.byteLength(line) > MAX_TRANSCRIPT_LINE_BYTES) {
      line = JSON.stringify({ type: "omitted", reason: "entry_too_large" });
      truncated = true;
    }
    const lineBytes = Buffer.byteLength(line) + 1;
    if (bytes + lineBytes > maxBytes) {
      truncated = true;
      break;
    }
    lines.push(line);
    bytes += lineBytes;
    entries++;
  }
  if (truncated && bytes + 64 <= maxBytes) {
    const line = JSON.stringify({ type: "omitted", reason: "transcript_limit_reached" });
    lines.push(line);
  }
  const result = await writeExportFile(exportRoot, "transcript.jsonl", `${lines.join("\n")}${lines.length > 0 ? "\n" : ""}`, files);
  return { status: result.status, entries, bytes, truncated };
}

async function exportDecisions(root, rootSessionId, exportRoot, taskIds, files, issues) {
  const output = [];
  for (const taskId of taskIds) {
    const result = await readProjectFile(root, [...DECISION_DIRECTORY_SEGMENTS, `${taskId}.json`].join("/"));
    if (result.status === "missing") continue;
    if (result.status !== "read") {
      issues.push({ code: `decision_export_${result.status}`, taskId });
      continue;
    }
    let record;
    try {
      record = JSON.parse(result.content.toString("utf8"));
    } catch (error) {
      if (error instanceof SyntaxError) {
        issues.push({ code: "decision_export_invalid", taskId });
        continue;
      }
      throw error;
    }
    if (!isRecord(record) || record.rootSessionId !== rootSessionId
      || !Array.isArray(record.decisions)) continue;
    for (const decision of record.decisions) {
      if (!isRecord(decision)) continue;
      output.push({
        taskId,
        ...(typeof record.sessionId === "string" ? { sessionId: record.sessionId } : {}),
        decision: typeof decision.decision === "string" ? redactContext(decision.decision).slice(0, 1200) : "",
        rationale: typeof decision.rationale === "string" ? redactContext(decision.rationale).slice(0, 1200) : "",
        sources: Array.isArray(decision.sources)
          ? decision.sources.filter((source) => isRecord(source) && source.status === "verified")
            .map((source) => source.path).filter((path) => typeof path === "string").slice(0, 8)
          : [],
      });
    }
  }
  return writeExportFile(exportRoot, "decisions.json", JSON.stringify({ decisions: output }, null, 2), files);
}

async function exportTaskArtifacts(root, exportRoot, taskId, files, issues, state) {
  if (state.files >= MAX_ARTIFACT_FILES || state.bytes >= MAX_ARTIFACT_BYTES) {
    issues.push({ code: "artifact_export_limit_reached", taskId });
    return;
  }
  const sourceRoot = join(root, ...ARTIFACT_DIRECTORY_SEGMENTS, taskId);
  let rootInfo;
  try {
    rootInfo = await lstat(sourceRoot);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return;
    throw error;
  }
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    issues.push({ code: "artifact_export_root_rejected", taskId });
    return;
  }
  const canonicalRoot = await realpath(sourceRoot);
  if (!within(root, canonicalRoot)) {
    issues.push({ code: "artifact_export_root_rejected", taskId });
    return;
  }
  const walk = async (directory, prefix, depth = 0) => {
    if (depth >= 8 || state.directories >= 256) {
      issues.push({ code: "artifact_export_directory_limit_reached", taskId });
      return;
    }
    state.directories++;
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (state.files >= MAX_ARTIFACT_FILES || state.bytes >= MAX_ARTIFACT_BYTES) {
        issues.push({ code: "artifact_export_limit_reached", taskId });
        return;
      }
      const sourcePath = join(directory, entry.name);
      const relativePath = `${prefix}/${entry.name}`;
      const info = await lstat(sourcePath);
      if (info.isSymbolicLink()) {
        issues.push({ code: "artifact_export_symlink_skipped", taskId });
        continue;
      }
      if (info.isDirectory()) {
        await walk(sourcePath, relativePath, depth + 1);
        continue;
      }
      if (!info.isFile()) continue;
      const budget = Math.min(MAX_ARTIFACT_FILE_BYTES, MAX_ARTIFACT_BYTES - state.bytes);
      const result = await readProjectFile(root, relative(root, sourcePath).split(sep).join("/"), budget);
      if (result.status !== "read") {
        issues.push({ code: `artifact_export_${result.status}`, taskId });
        continue;
      }
      let content = result.content;
      if (TEXT_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        content = Buffer.from(redactContext(content.toString("utf8")), "utf8");
      }
      const outputPath = `artifacts/${relativePath}`;
      const exported = await writeExportFile(exportRoot, outputPath, content, files);
      if (exported.status === "exported") {
        state.files++;
        state.bytes += content.length;
      }
    }
  };
  await walk(canonicalRoot, taskId);
}

export async function sessionExportBeforeShutdown(owner) {
  if (owner.sessionExportOptions === undefined || owner.parentSessionId !== undefined
    || typeof owner.sessionId !== "string" || typeof owner.cwd !== "string") return undefined;
  const projectRoot = projectRootForTaskSession(owner.cwd);
  const rootSessionId = owner.rootSessionId ?? owner.sessionId;
  const policy = isRecord(owner.sessionExportOptions.exportPolicy)
    ? owner.sessionExportOptions.exportPolicy
    : {};
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: [...EXPORT_DIRECTORY_SEGMENTS, owner.sessionId],
    modes: [0o755, 0o755, 0o700, 0o700],
  });
  if (state === undefined) {
    owner.sessionExport = { status: "rejected", issues: [{ code: "export_directory_rejected" }] };
    return owner.sessionExport;
  }
  const files = [];
  const issues = [];
  const handoffs = await readSessionHandoffs(state.root, rootSessionId);
  const taskIds = handoffs.map((handoff) => handoff.taskId);
  const transcript = policy.includeTranscript === false
    ? { status: "omitted", entries: 0, truncated: false }
    : await exportTranscript(owner, state.directory, files, policy);
  if (transcript.status === "unavailable") issues.push({ code: "session_transcript_unavailable" });

  if (policy.includeTraces !== false) {
    const trace = {
      version: 1,
      sessionId: owner.sessionId,
      rootSessionId,
      ...(owner.parentSessionId === undefined ? {} : { parentSessionId: owner.parentSessionId }),
      ...(owner.taskId === undefined ? {} : { taskId: owner.taskId }),
      correlationId: `${rootSessionId}/${owner.taskId ?? owner.sessionId}`,
      tracePropagation: "runtime-managed",
      childTasks: handoffs,
    };
    await writeExportFile(state.directory, "traces.json", JSON.stringify(trace, null, 2), files);
  }
  if (policy.includeDecisions !== false) {
    await exportDecisions(state.root, rootSessionId, state.directory, taskIds, files, issues);
  }
  if (policy.includeArtifacts !== false) {
    const artifactState = { files: 0, bytes: 0, directories: 0 };
    for (const taskId of taskIds) {
      await exportTaskArtifacts(state.root, state.directory, taskId, files, issues, artifactState);
    }
  }
  files.sort((left, right) => left.path.localeCompare(right.path));
  const manifest = {
    version: 1,
    sessionId: owner.sessionId,
    rootSessionId,
    exportedAt: new Date().toISOString(),
    transcript,
    taskIds,
    files: files.map((file) => file.path),
    fileRecords: files,
    issues,
  };
  await writeExportFile(state.directory, "manifest.json", JSON.stringify(manifest, null, 2), []);
  owner.sessionExport = {
    status: issues.length === 0 ? "exported" : "partial",
    path: relative(state.root, state.directory).split(sep).join("/"),
    fileCount: files.length,
    taskCount: taskIds.length,
    issues,
  };
  return owner.sessionExport;
}

import { createHash, randomUUID } from "node:crypto";
import { lstat, open, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  redactContext,
} from "./omo-webchat-project-hooks-utils.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const INDEX_DIRECTORY_SEGMENTS = [".omo", "webchat"];
const SOURCES = [
  { directory: ".omo/memory", kind: "memory" },
  { directory: "docs/decisions", kind: "decision" },
];
const MAX_FILES_PER_DIRECTORY = 128;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function documentTitle(path, content) {
  const heading = content.toString("utf8", 0, Math.min(content.length, 4096))
    .split(/\r?\n/)
    .find((line) => /^#\s+\S/.test(line.trim()));
  return redactContext((heading?.replace(/^#\s+/, "") ?? basename(path, extname(path))).trim()).slice(0, 256);
}

async function indexDirectory(root, source, remainingBytes, issues) {
  const candidate = resolve(root, source.directory);
  if (!within(root, candidate)) {
    issues.push({ code: "knowledge_index_source_rejected", directory: source.directory });
    return { entries: [], bytes: 0 };
  }
  let directory;
  try {
    directory = await realpath(candidate);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { entries: [], bytes: 0 };
    if (isRecord(error) && error.code === "EACCES") {
      issues.push({ code: "knowledge_index_source_unreadable", directory: source.directory });
      return { entries: [], bytes: 0 };
    }
    throw error;
  }
  if (!within(root, directory)) {
    issues.push({ code: "knowledge_index_source_rejected", directory: source.directory });
    return { entries: [], bytes: 0 };
  }
  const directoryInfo = await lstat(candidate);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    issues.push({ code: "knowledge_index_source_rejected", directory: source.directory });
    return { entries: [], bytes: 0 };
  }
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES" || error.code === "ENOTDIR")) {
      issues.push({ code: "knowledge_index_source_unreadable", directory: source.directory });
      return { entries: [], bytes: 0 };
    }
    throw error;
  }
  const documents = entries
    .filter((entry) => entry.isFile() && extname(entry.name).toLowerCase() === ".md")
    .sort((left, right) => left.name.localeCompare(right.name));
  if (documents.length > MAX_FILES_PER_DIRECTORY) {
    issues.push({ code: "knowledge_index_scan_limited", directory: source.directory });
  }
  const indexed = [];
  let bytes = 0;
  for (const entry of documents.slice(0, MAX_FILES_PER_DIRECTORY)) {
    const path = join(directory, entry.name);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      if (isRecord(error) && error.code === "EACCES") {
        issues.push({ code: "knowledge_index_file_unreadable", path: `${source.directory}/${entry.name}` });
        continue;
      }
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink()) continue;
    const readLimit = Math.min(MAX_FILE_BYTES, remainingBytes - bytes);
    if (info.size > readLimit || readLimit <= 0) {
      issues.push({ code: "knowledge_index_byte_limit", path: `${source.directory}/${entry.name}` });
      continue;
    }
    let file;
    try {
      file = await open(path, "r");
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) {
        issues.push({ code: "knowledge_index_file_unreadable", path: `${source.directory}/${entry.name}` });
        continue;
      }
      throw error;
    }
    try {
      const current = await file.stat();
      if (!current.isFile() || current.size > readLimit) {
        issues.push({ code: "knowledge_index_byte_limit", path: `${source.directory}/${entry.name}` });
        continue;
      }
      const content = Buffer.alloc(readLimit + 1);
      const { bytesRead } = await file.read(content, 0, content.length, 0);
      if (bytesRead > readLimit) {
        issues.push({ code: "knowledge_index_byte_limit", path: `${source.directory}/${entry.name}` });
        continue;
      }
      const actualPath = `${source.directory}/${entry.name}`;
      indexed.push({
        path: actualPath,
        kind: source.kind,
        title: documentTitle(actualPath, content.subarray(0, bytesRead)),
        sha256: createHash("sha256").update(content.subarray(0, bytesRead)).digest("hex"),
        size: bytesRead,
      });
      bytes += bytesRead;
    } finally {
      await file.close();
    }
  }
  return { entries: indexed, bytes };
}

async function writeIndex(projectRoot, sessionId, index) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: INDEX_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, "knowledge-index.json");
  const temporary = join(state.directory, `.knowledge-index.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(index, null, 2), { flag: "wx", mode: 0o600 });
    await rename(temporary, destination);
    return {
      status: "saved",
      path: relative(state.root, destination).replaceAll("\\", "/"),
    };
  } finally {
    try {
      await unlink(temporary);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") throw error;
    }
  }
}

export async function knowledgeIndexBeforeShutdown(owner) {
  if (owner.knowledgeIndexOptions === undefined || owner.parentSessionId !== undefined
    || typeof owner.sessionId !== "string" || !/^chat-[a-f0-9]{32}$/.test(owner.sessionId)
    || typeof owner.cwd !== "string") return undefined;
  const root = await realpath(projectRootForTaskSession(owner.cwd));
  const issues = [];
  const entries = [];
  let bytes = 0;
  for (const source of SOURCES) {
    const result = await indexDirectory(root, source, MAX_TOTAL_BYTES - bytes, issues);
    entries.push(...result.entries);
    bytes += result.bytes;
  }
  entries.sort((left, right) => left.path.localeCompare(right.path));
  const index = {
    version: 1,
    sessionId: owner.sessionId,
    updatedAt: new Date().toISOString(),
    entries,
    issues,
  };
  let saved;
  try {
    saved = await writeIndex(root, owner.sessionId, index);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  const status = saved.status !== "saved"
    ? "unavailable"
    : issues.length > 0 ? "partial" : entries.length > 0 ? "indexed" : "empty";
  owner.knowledgeIndex = {
    status,
    entryCount: entries.length,
    ...(saved.path === undefined ? {} : { path: saved.path }),
    issues,
  };
  return owner.knowledgeIndex;
}

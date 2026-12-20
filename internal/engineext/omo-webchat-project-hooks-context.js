import { open, readdir, realpath } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isRecord, redactContext, stringValues } from "./omo-webchat-project-hooks-utils.js";

const DEFAULT_CONTEXT_FILES = ["AGENTS.md", "DESIGN.md", "README.md"];
const CONTEXT_EXTENSIONS = new Set([".md", ".mdx", ".rst", ".txt"]);
const CONTEXT_FILE_LIMIT = 8 * 1024;
const CONTEXT_TOTAL_LIMIT = 24 * 1024;
const DEFAULT_MEMORY_DIRECTORIES = [".omo/memory", "docs/decisions"];
const MEMORY_SCAN_LIMIT = 128;
const MEMORY_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "check", "do", "does", "for", "from", "have",
  "how", "in", "into", "is", "it", "me", "of", "on", "or", "our", "please", "project", "session", "the",
  "this", "to", "was", "we", "what", "when", "where", "which", "with",
]);

export async function contextBootstrap(projectRoot, options, includeDefaults = true) {
  const canonicalRoot = await realpath(projectRoot);
  const configuredFiles = stringValues(options.files);
  const files = [...new Set([...(includeDefaults ? DEFAULT_CONTEXT_FILES : []), ...configuredFiles])];
  const totalLimit = Number.isInteger(options.maxBytes)
    ? Math.max(1024, Math.min(options.maxBytes, CONTEXT_TOTAL_LIMIT))
    : CONTEXT_TOTAL_LIMIT;
  const loaded = [];
  const truncatedFiles = [];
  const issues = [];
  let totalBytes = 0;

  for (const name of files) {
    const normalized = name.replaceAll("\\", "/");
    if (isAbsolute(name) || /^[a-z]:/i.test(name) || !CONTEXT_EXTENSIONS.has(extname(normalized).toLowerCase())
      || /(^|\/)(?:\.env(?:\..*)?|[^/]*(?:secret|credential)[^/]*|id_(?:rsa|ed25519))$/i.test(normalized)) {
      issues.push({ code: "context_file_path_rejected", name });
      continue;
    }
    const candidate = resolve(canonicalRoot, normalized);
    const candidateRelative = relative(canonicalRoot, candidate);
    if (candidateRelative === ".." || candidateRelative.startsWith(`..${sep}`) || isAbsolute(candidateRelative)) {
      issues.push({ code: "context_file_path_rejected", name });
      continue;
    }

    let path;
    try {
      path = await realpath(candidate);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") {
        if (configuredFiles.includes(name)) issues.push({ code: "context_file_missing", name });
        continue;
      }
      if (isRecord(error) && error.code === "EACCES") {
        issues.push({ code: "context_file_unreadable", name });
        continue;
      }
      throw error;
    }
    const actualRelative = relative(canonicalRoot, path);
    if (actualRelative === ".." || actualRelative.startsWith(`..${sep}`) || isAbsolute(actualRelative)) {
      issues.push({ code: "context_file_path_rejected", name });
      continue;
    }
    const remaining = totalLimit - totalBytes;
    if (remaining <= 0) {
      issues.push({ code: "context_budget_exhausted" });
      break;
    }

    let file;
    try {
      file = await open(path, "r");
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) {
        issues.push({ code: error.code === "ENOENT" ? "context_file_missing" : "context_file_unreadable", name });
        continue;
      }
      throw error;
    }
    try {
      const info = await file.stat();
      if (!info.isFile()) {
        issues.push({ code: "context_file_not_regular", name });
        continue;
      }
      const limit = Math.min(CONTEXT_FILE_LIMIT, remaining);
      const buffer = Buffer.alloc(limit + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      const visibleBytes = Math.min(bytesRead, limit);
      const content = redactContext(buffer.subarray(0, visibleBytes).toString("utf8"));
      const truncated = info.size > visibleBytes;
      loaded.push({ name, content, truncated });
      totalBytes += Buffer.byteLength(content);
      if (truncated) truncatedFiles.push(name);
    } finally {
      await file.close();
    }
  }

  const details = {
    hookId: "context-bootstrap",
    status: loaded.length === 0 ? "empty" : issues.length > 0 || truncatedFiles.length > 0 ? "partial" : "enriched",
    files: loaded.map((file) => file.name),
    truncatedFiles,
    issues,
  };
  return {
    details,
    documents: loaded,
    content: loaded.map((file) => `--- ${file.name} ---\n${file.content}${file.truncated ? "\n[truncated]" : ""}`).join("\n\n"),
  };
}

export function projectDocumentTerms(value) {
  return new Set((value.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])
    .filter((token) => !MEMORY_STOP_WORDS.has(token)));
}

export async function memoryHydrate(projectRoot, prompt, options) {
  // Only project-scoped notes are hydrated so shared chats never inherit an owner's private memory.
  const issues = [];
  const root = await realpath(projectRoot);
  const directories = [...new Set([...DEFAULT_MEMORY_DIRECTORIES, ...stringValues(options.directories)])];
  const files = new Set(stringValues(options.files));
  for (const name of directories) {
    const normalized = name.replaceAll("\\", "/");
    if (isAbsolute(name) || /^[a-z]:/i.test(name)) {
      issues.push({ code: "memory_directory_path_rejected", name });
      continue;
    }
    const candidate = resolve(root, normalized);
    const candidateRelative = relative(root, candidate);
    if (candidateRelative === ".." || candidateRelative.startsWith(`..${sep}`) || isAbsolute(candidateRelative)) {
      issues.push({ code: "memory_directory_path_rejected", name });
      continue;
    }
    let directory;
    try {
      directory = await realpath(candidate);
    } catch (error) {
      if (isRecord(error) && error.code === "ENOENT") continue;
      if (isRecord(error) && error.code === "EACCES") {
        issues.push({ code: "memory_directory_unreadable", name });
        continue;
      }
      throw error;
    }
    const actualRelative = relative(root, directory);
    if (actualRelative === ".." || actualRelative.startsWith(`..${sep}`) || isAbsolute(actualRelative)) {
      issues.push({ code: "memory_directory_path_rejected", name });
      continue;
    }
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES" || error.code === "ENOTDIR")) {
        issues.push({ code: "memory_directory_unreadable", name });
        continue;
      }
      throw error;
    }
    const documents = entries
      .filter((entry) => entry.isFile() && CONTEXT_EXTENSIONS.has(extname(entry.name).toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const document of documents.slice(0, MEMORY_SCAN_LIMIT)) {
      files.add(relative(root, join(directory, document.name)));
    }
    if (documents.length > MEMORY_SCAN_LIMIT) {
      issues.push({ code: "memory_scan_limited", directory: name, limit: MEMORY_SCAN_LIMIT });
    }
  }

  const query = projectDocumentTerms(typeof prompt === "string" ? prompt : "");
  if (query.size === 0) {
    return { details: { hookId: "memory-hydrate", status: "empty", memories: [], issues }, content: "" };
  }
  const maxItems = Number.isInteger(options.maxItems)
    ? Math.max(1, Math.min(options.maxItems, 10))
    : 5;
  const hydrated = await contextBootstrap(root, {
    files: [...files],
    maxBytes: Number.isInteger(options.maxBytes) ? options.maxBytes : 12 * 1024,
  }, false);
  issues.push(...hydrated.details.issues);
  const memories = hydrated.documents
    .map((document) => {
      const words = projectDocumentTerms(document.content);
      const matchedTerms = [...query].filter((term) => words.has(term));
      return { ...document, matchedTerms, score: matchedTerms.length / query.size };
    })
    .filter((memory) => memory.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, maxItems);
  const details = {
    hookId: "memory-hydrate",
    status: memories.length === 0 ? issues.length > 0 ? "partial" : "empty" : issues.length > 0 ? "partial" : "hydrated",
    memories: memories.map(({ name, matchedTerms, score, truncated }) => ({
      path: name, matchedTerms, score, truncated,
    })),
    issues,
  };
  return {
    details,
    content: memories.length === 0
      ? ""
      : `Relevant project memories and decisions for this session (verify before relying on them):\n${memories.map((memory) =>
        `--- ${memory.name} ---\n${memory.content}`,
      ).join("\n\n")}`,
  };
}

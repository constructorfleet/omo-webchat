import { readdir, realpath } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { contextBootstrap, projectDocumentTerms } from "./omo-webchat-project-hooks-context.js";
import { isRecord, stringValues } from "./omo-webchat-project-hooks-utils.js";

const DEFAULT_DIRECTORIES = [".omo/memory", "docs/api", "docs/reference", "docs/decisions", "examples", "docs/examples"];
const CONTEXT_EXTENSIONS = new Set([".md", ".mdx", ".rst", ".txt"]);
const SCAN_LIMIT = 128;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function scanDirectory(root, name, files, issues) {
  const normalized = name.replaceAll("\\", "/");
  if (isAbsolute(name) || /^[a-z]:/i.test(name) || normalized.split("/").includes("..")) {
    issues.push({ code: "knowledge_directory_path_rejected", name });
    return;
  }
  const candidate = resolve(root, normalized);
  if (!within(root, candidate)) {
    issues.push({ code: "knowledge_directory_path_rejected", name });
    return;
  }
  let directory;
  try {
    directory = await realpath(candidate);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return;
    issues.push({ code: "knowledge_directory_unavailable", name });
    return;
  }
  if (!within(root, directory)) {
    issues.push({ code: "knowledge_directory_path_rejected", name });
    return;
  }

  let limited = false;
  const walk = async (path, depth) => {
    if (files.size >= SCAN_LIMIT) {
      limited = true;
      return;
    }
    let entries;
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      issues.push({ code: "knowledge_directory_unavailable", name });
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.size >= SCAN_LIMIT) {
        limited = true;
        break;
      }
      const filePath = join(path, entry.name);
      if (entry.isFile() && CONTEXT_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        files.add(relative(root, filePath));
      } else if (entry.isDirectory() && depth < 2) {
        await walk(filePath, depth + 1);
      }
    }
  };
  await walk(directory, 0);
  return limited;
}

export async function knowledgePrefetch(projectRoot, prompt, options) {
  const root = await realpath(projectRoot);
  const issues = [];
  const files = new Set(stringValues(options.files));
  const directories = Array.isArray(options.directories)
    ? stringValues(options.directories)
    : DEFAULT_DIRECTORIES;
  let limited = files.size > SCAN_LIMIT;
  for (const directory of [...new Set(directories)]) {
    limited = await scanDirectory(root, directory, files, issues) || limited;
  }
  if (limited) issues.push({ code: "knowledge_scan_limited", limit: SCAN_LIMIT });
  const query = projectDocumentTerms(typeof prompt === "string" ? prompt : "");
  if (query.size === 0) {
    return { details: { hookId: "knowledge-prefetch", status: "empty", files: [], issues }, content: "" };
  }
  const maxItems = Number.isInteger(options.maxItems) ? Math.max(1, Math.min(options.maxItems, 10)) : 5;
  const hydrated = await contextBootstrap(root, {
    files: [...files].slice(0, SCAN_LIMIT),
    maxBytes: Number.isInteger(options.maxBytes) ? options.maxBytes : 12 * 1024,
  }, false);
  issues.push(...hydrated.details.issues);
  const documents = hydrated.documents
    .map((document) => {
      const terms = projectDocumentTerms(document.content);
      const matchedTerms = [...query].filter((term) => terms.has(term));
      return { ...document, matchedTerms, score: matchedTerms.length / query.size };
    })
    .filter((document) => document.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, maxItems);
  const details = {
    hookId: "knowledge-prefetch",
    status: documents.length === 0 ? issues.length > 0 ? "partial" : "empty" : issues.length > 0 ? "partial" : "prefetched",
    files: documents.map(({ name, matchedTerms, score, truncated }) => ({
      path: name,
      matchedTerms,
      score,
      truncated,
    })),
    issues,
  };
  return {
    details,
    content: documents.length === 0
      ? ""
      : `Relevant local API documentation, implementation examples, and prior decisions (verify against current source):\n${documents.map((document) =>
        `--- ${document.name} ---\n${document.content}`,
      ).join("\n\n")}`,
  };
}

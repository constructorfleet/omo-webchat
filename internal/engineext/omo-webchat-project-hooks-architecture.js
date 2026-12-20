import { randomUUID } from "node:crypto";
import { lstat, open, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  ensureProjectStateDirectory,
  isRecord,
  parseProjectCommands,
  stringValues,
} from "./omo-webchat-project-hooks-utils.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";

const DRIFT_DIRECTORY_SEGMENTS = [".omo", "webchat", "architecture-drift"];
const DEFAULT_ARCHITECTURE_FILES = ["DESIGN.md"];
const REFERENCE_ROOTS = ["cmd", "docs", "frontend", "internal", "test"];
const SOURCE_EXTENSIONS = new Set([".css", ".go", ".html", ".js", ".json", ".md", ".mdx", ".mjs", ".py", ".sh", ".ts", ".tsx", ".yaml", ".yml"]);
const MAX_DOCUMENTS = 32;
const MAX_DOCUMENT_BYTES = 64 * 1024;
const MAX_REFERENCES = 256;
const MAX_COMMANDS = 8;
const COMMAND_TIMEOUT_MS = 60_000;
const COMMAND_OUTPUT_BYTES = 4 * 1024;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function sourceReference(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 512
    || value.startsWith("http://") || value.startsWith("https://") || value.includes("*")) return undefined;
  let path = value.replace(/:\d+(?::\d+)?$/, "").split("#")[0].split("?")[0];
  if (path.startsWith("./")) path = path.slice(2);
  if (isAbsolute(path) || /^[a-z]:/i.test(path) || path.includes("\\")) return undefined;
  const segments = path.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) return undefined;
  if (!REFERENCE_ROOTS.some((root) => path.startsWith(`${root}/`))) return undefined;
  if (!SOURCE_EXTENSIONS.has(extname(path).toLowerCase())) return undefined;
  return path;
}

async function readArchitectureDocument(root, value) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 512
    || isAbsolute(value) || /^[a-z]:/i.test(value) || value.includes("\\")) {
    return { status: "rejected" };
  }
  const path = resolve(root, value);
  if (!within(root, path)) return { status: "rejected" };
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { status: "missing" };
    if (isRecord(error) && error.code === "EACCES") return { status: "unavailable" };
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_DOCUMENT_BYTES) return { status: "rejected" };
  const canonical = await realpath(path);
  if (!within(root, canonical)) return { status: "rejected" };
  const file = await open(canonical, "r");
  try {
    const content = Buffer.alloc(MAX_DOCUMENT_BYTES + 1);
    const { bytesRead } = await file.read(content, 0, content.length, 0);
    if (bytesRead > MAX_DOCUMENT_BYTES) return { status: "too_large" };
    return {
      status: "read",
      path: value,
      content: content.subarray(0, bytesRead).toString("utf8"),
    };
  } finally {
    await file.close();
  }
}

function documentationReferences(content) {
  const references = new Set();
  const patterns = [/`([^`]+)`/g, /\]\(([^)]+)\)/g];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      const path = sourceReference(match[1].trim());
      if (path !== undefined) references.add(path);
    }
  }
  return [...references];
}

async function verifySource(root, value) {
  const candidate = resolve(root, value);
  if (!within(root, candidate)) return false;
  const relativePath = relative(root, candidate);
  let current = root;
  for (const segment of relativePath.split(sep)) {
    const path = join(current, segment);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) return false;
      throw error;
    }
    if (info.isSymbolicLink()) return false;
    current = await realpath(path);
    if (!within(root, current)) return false;
  }
  return true;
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

async function writeDriftReport(projectRoot, sessionId, report) {
  const state = await ensureProjectStateDirectory({
    projectRoot,
    segments: DRIFT_DIRECTORY_SEGMENTS,
    modes: [0o755, 0o755, 0o700],
  });
  if (state === undefined) return { status: "rejected" };
  const destination = join(state.directory, `${sessionId}.json`);
  const temporary = join(state.directory, `.${sessionId}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
    await rename(temporary, destination);
    return { status: "saved", path: relative(state.root, destination).replaceAll("\\", "/") };
  } finally {
    try {
      await unlink(temporary);
    } catch (error) {
      if (!isRecord(error) || error.code !== "ENOENT") throw error;
    }
  }
}

export async function architectureDriftBeforeShutdown(owner) {
  const options = owner.architectureDriftOptions;
  if (options === undefined || owner.parentSessionId !== undefined || owner.cwd === undefined
    || typeof owner.sessionId !== "string") return undefined;
  const projectRoot = projectRootForTaskSession(owner.cwd);
  const architectureFiles = [...new Set([
    ...DEFAULT_ARCHITECTURE_FILES,
    ...stringValues(options.architectureFiles),
  ])].slice(0, MAX_DOCUMENTS);
  const issues = [];
  const documents = [];
  const references = [];
  for (const file of architectureFiles) {
    const result = await readArchitectureDocument(projectRoot, file);
    if (result.status !== "read") {
      if (result.status !== "missing") issues.push({ code: `architecture_document_${result.status}`, path: file });
      continue;
    }
    documents.push(file);
    for (const path of documentationReferences(result.content)) {
      if (references.length >= MAX_REFERENCES) {
        issues.push({ code: "architecture_reference_limit_reached", limit: MAX_REFERENCES });
        break;
      }
      references.push({
        document: file,
        path,
        status: await verifySource(projectRoot, path) ? "present" : "missing",
      });
    }
  }

  const configured = parseProjectCommands({
    cwd: owner.cwd,
    field: "architectureCommands",
    value: options.architectureCommands,
  });
  issues.push(...configured.issues);
  const commands = [];
  for (const command of (configured.commands ?? []).slice(0, MAX_COMMANDS)) {
    const result = await runProjectCommand({
      ...command,
      timeoutMs: Number.isInteger(options.timeoutMs)
        ? Math.max(1000, Math.min(options.timeoutMs, 300_000))
        : COMMAND_TIMEOUT_MS,
      maxOutputBytes: Number.isInteger(options.maxOutputBytes)
        ? Math.max(1024, Math.min(options.maxOutputBytes, 16 * 1024))
        : COMMAND_OUTPUT_BYTES,
      signal: owner.hookSignal,
    });
    commands.push({
      command: command.command,
      status: result.status,
      ...(Number.isSafeInteger(result.exitCode) ? { exitCode: result.exitCode } : {}),
      output: result.output,
      truncated: result.truncated,
    });
  }
  const missingReferences = references.filter((reference) => reference.status === "missing");
  const failedCommands = commands.filter((command) => command.status !== "passed");
  const status = missingReferences.length > 0 || failedCommands.length > 0 || issues.length > 0
    ? "drift"
    : documents.length > 0 || commands.length > 0 ? "consistent" : "unavailable";
  const report = {
    version: 1,
    sessionId: owner.sessionId,
    status,
    documents,
    references,
    missingReferences,
    commands,
    issues,
    checkedAt: new Date().toISOString(),
  };
  let saved;
  try {
    saved = await writeDriftReport(projectRoot, owner.sessionId, report);
  } catch (error) {
    if (!isRecord(error) || typeof error.code !== "string") throw error;
    saved = { status: "failed" };
  }
  owner.architectureDrift = {
    status: saved.status === "saved" ? status : "partial",
    ...(saved.path === undefined ? {} : { path: saved.path }),
    missingReferences: missingReferences.length,
    failedCommands: failedCommands.length,
    issues: [
      ...issues,
      ...(saved.status === "saved" ? [] : [{ code: `architecture_drift_report_${saved.status}` }]),
    ],
  };
  return owner.architectureDrift;
}

import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { projectRootForSession } from "./omo-webchat-project-hooks-utils.js";

const RULE_FILE_LIMIT = 256;
const RULE_BYTE_LIMIT = 4 * 1024 * 1024;
const RULE_DEPTH_LIMIT = 8;

function within(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

export function projectRootForTaskSession(cwd) {
  const root = resolve(cwd);
  const sessionRoot = projectRootForSession(root);
  if (sessionRoot !== root) return sessionRoot;
  try {
    const gitFile = join(root, ".git");
    const info = lstatSync(gitFile);
    if (!info.isFile() || info.isSymbolicLink()) return root;
    const match = /^gitdir:\s*(.+)$/i.exec(readFileSync(gitFile, "utf8").trim());
    if (match === null) return root;
    const gitDirectory = realpathSync(resolve(root, match[1]));
    const worktreesDirectory = dirname(gitDirectory);
    if (basename(worktreesDirectory) !== "worktrees") return root;
    const commonDirectory = realpathSync(dirname(worktreesDirectory));
    return basename(commonDirectory) === ".git" ? realpathSync(dirname(commonDirectory)) : root;
  } catch {
    return root;
  }
}

function ensureDirectory(path, mode) {
  try {
    mkdirSync(path, { mode });
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
  }
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("task_context_directory_rejected");
}

function copyHookConfig(projectRoot, worktreeRoot) {
  const sourceDirectory = join(projectRoot, ".senpi");
  const source = join(sourceDirectory, "hooks.json");
  if (!existsSync(source)) return;
  const directoryInfo = lstatSync(sourceDirectory);
  const fileInfo = lstatSync(source);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || !fileInfo.isFile() || fileInfo.isSymbolicLink()) {
    throw new Error("task_context_hooks_path_rejected");
  }
  const destinationDirectory = join(worktreeRoot, ".senpi");
  ensureDirectory(destinationDirectory, 0o700);
  const destination = join(destinationDirectory, "hooks.json");
  if (existsSync(destination)) return;
  copyFileSync(source, destination);
  chmodSync(destination, 0o600);
}

function copyRules(projectRoot, worktreeRoot) {
  const source = join(projectRoot, ".omo", "rules");
  if (!existsSync(source)) return;
  const sourceInfo = lstatSync(source);
  if (!sourceInfo.isDirectory() || sourceInfo.isSymbolicLink()) throw new Error("task_context_rules_path_rejected");
  const destinationOmo = join(worktreeRoot, ".omo");
  ensureDirectory(destinationOmo, 0o755);
  const destination = join(destinationOmo, "rules");
  if (existsSync(destination)) return;

  const state = { bytes: 0, files: 0, visited: new Set() };
  const copyDirectory = (sourceDirectory, destinationDirectory, depth) => {
    const canonical = realpathSync(sourceDirectory);
    if (!within(projectRoot, canonical)) throw new Error("task_context_rules_path_rejected");
    if (depth > RULE_DEPTH_LIMIT || state.visited.has(canonical)) return;
    state.visited.add(canonical);
    if (!statSync(canonical).isDirectory()) return;
    ensureDirectory(destinationDirectory, 0o755);
    const entries = readdirSync(canonical, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const sourceEntry = join(canonical, entry.name);
      const destinationEntry = join(destinationDirectory, entry.name);
      const entryPath = entry.isSymbolicLink() ? realpathSync(sourceEntry) : sourceEntry;
      if (!within(projectRoot, entryPath)) throw new Error("task_context_rules_path_rejected");
      const info = statSync(entryPath);
      if (info.isDirectory()) {
        copyDirectory(entryPath, destinationEntry, depth + 1);
        continue;
      }
      if (!info.isFile() || extname(entry.name).toLowerCase() !== ".md") continue;
      state.files++;
      state.bytes += info.size;
      if (state.files > RULE_FILE_LIMIT || state.bytes > RULE_BYTE_LIMIT) {
        throw new Error("task_context_rules_copy_limit_exceeded");
      }
      copyFileSync(entryPath, destinationEntry);
      chmodSync(destinationEntry, 0o644);
    }
  };
  copyDirectory(source, destination, 0);
}

export function prepareTaskProjectContext(cwd) {
  const worktreeRoot = realpathSync(resolve(cwd));
  const projectRoot = projectRootForTaskSession(worktreeRoot);
  if (projectRoot === worktreeRoot) return projectRoot;
  copyHookConfig(projectRoot, worktreeRoot);
  copyRules(projectRoot, worktreeRoot);
  return projectRoot;
}

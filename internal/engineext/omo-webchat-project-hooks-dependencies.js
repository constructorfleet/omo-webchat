import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  MAX_PROJECT_COMMANDS,
  isRecord,
  parseProjectCommands,
} from "./omo-webchat-project-hooks-utils.js";
import { runProjectCommand } from "./omo-webchat-project-command.js";

const INSTALL_TIMEOUT_MS = 60_000;

async function projectFileExists(cwd, name) {
  try {
    await access(join(cwd, name));
    return true;
  } catch (error) {
    if (isRecord(error) && (error.code === "ENOENT" || error.code === "EACCES")) return false;
    throw error;
  }
}

async function automaticInstallCommands(cwd) {
  const commands = [];
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"));
  } catch (error) {
    if (!isRecord(error) || error.code !== "ENOENT") throw error;
  }
  if (isRecord(manifest)) {
    const packageManager = typeof manifest.packageManager === "string" ? manifest.packageManager : "";
    const requestedManager = packageManager.split("@")[0];
    const bunLock = await projectFileExists(cwd, "bun.lock") || await projectFileExists(cwd, "bun.lockb");
    const pnpmLock = await projectFileExists(cwd, "pnpm-lock.yaml");
    const npmLock = await projectFileExists(cwd, "package-lock.json");
    const yarnLock = await projectFileExists(cwd, "yarn.lock");
    const manager = ["bun", "pnpm", "npm", "yarn"].includes(requestedManager)
      ? requestedManager
      : bunLock ? "bun" : pnpmLock ? "pnpm" : npmLock ? "npm" : yarnLock ? "yarn" : undefined;
    if (manager !== undefined) {
      const locked = manager === "bun" ? bunLock
        : manager === "pnpm" ? pnpmLock
          : manager === "npm" ? npmLock
            : yarnLock;
      const yarnMajor = Number(packageManager.match(/^yarn@(\d+)/)?.[1] ?? 1);
      const args = manager === "npm"
        ? locked ? ["ci"] : ["install"]
        : manager === "yarn"
          ? locked ? yarnMajor >= 2 ? ["install", "--immutable"] : ["install", "--frozen-lockfile"] : ["install"]
          : locked ? ["install", "--frozen-lockfile"] : ["install"];
      commands.push({ command: manager, args, cwd });
    }
  }
  for (const [file, command, args] of [
    ["go.mod", "go", ["mod", "download"]],
    ["Cargo.lock", "cargo", ["fetch", "--locked"]],
    ["uv.lock", "uv", ["sync", "--frozen"]],
    ["poetry.lock", "poetry", ["install", "--sync"]],
    ["Gemfile.lock", "bundle", ["install"]],
    ["composer.lock", "composer", ["install", "--no-interaction"]],
  ]) {
    if (await projectFileExists(cwd, file)) commands.push({ command, args, cwd });
  }
  return commands;
}

export async function dependencyBootstrap(cwd, options, signal) {
  const configured = parseProjectCommands({
    cwd,
    field: "installCommands",
    value: options.installCommands,
  });
  const issues = configured.issues;
  let commands = configured.commands;
  if (commands === undefined) {
    try {
      commands = await automaticInstallCommands(cwd);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      issues.push({ code: "package_manifest_invalid" });
      commands = [];
    }
  }
  if (commands.length > MAX_PROJECT_COMMANDS) {
    issues.push({ code: "project_command_limit_exceeded", limit: MAX_PROJECT_COMMANDS });
    commands = commands.slice(0, MAX_PROJECT_COMMANDS);
  }
  const timeoutMs = Number.isInteger(options.timeoutMs)
    ? Math.max(1000, Math.min(options.timeoutMs, 120_000))
    : INSTALL_TIMEOUT_MS;
  const results = [];
  for (const install of commands) {
    const result = await runProjectCommand({
      ...install,
      timeoutMs,
      maxOutputBytes: 0,
      signal,
    });
    const status = result.status === "passed" ? "installed" : result.status;
    results.push({
      command: install.command,
      status,
      ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
    });
    if (status !== "installed") {
      issues.push({ code: `install_${status}`, command: install.command });
    }
  }
  const details = {
    hookId: "dependency-bootstrap",
    status: commands.length === 0 ? issues.length > 0 ? "partial" : "skipped" : issues.length > 0 ? "partial" : "installed",
    commands: results,
    issues,
  };
  return {
    details,
    content: issues.length === 0
      ? ""
      : "Dependency bootstrap could not complete every install command. Environment preflight will check the required dependencies.",
  };
}

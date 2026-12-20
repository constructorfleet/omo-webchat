import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";
import { isRecord, stringValues } from "./omo-webchat-project-hooks-utils.js";

export async function loadProjectHookConfig(cwd) {
  const projectRoot = projectRootForTaskSession(cwd);
  const agentDir = process.env.OMO_CODING_AGENT_DIR;
  if (typeof agentDir !== "string" || agentDir.length === 0) return { enabledHooks: new Set(), options: {} };
  const configPath = join(
    agentDir,
    `webchat-project-hooks-${createHash("sha256").update(projectRoot).digest("hex")}.json`,
  );
  let contents;
  try {
    contents = await readFile(configPath, "utf8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { enabledHooks: new Set(), options: {} };
    throw error;
  }
  const config = JSON.parse(contents);
  if (!isRecord(config) || config.version !== 1 || config.projectRoot !== projectRoot) {
    return { enabledHooks: new Set(), options: {} };
  }
  return {
    enabledHooks: new Set(stringValues(config.enabledHooks)),
    options: isRecord(config.options) ? config.options : {},
  };
}

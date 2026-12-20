import { isRecord } from "./omo-webchat-project-hooks-utils.js";

const DEFAULT_CATEGORIES = {
  simple: "quick",
  standard: "unspecified-low",
  complex: "deep",
};
const COMPLEX_TASK = /\b(architecture|auth|concurrency|database|distributed|integration|migration|performance|protocol|refactor|security|system)\b/i;
const SIMPLE_TASK = /\b(comment|documentation|docs|format|rename|spell|typo)\b/i;

function categoryFor(prompt, categories) {
  const text = typeof prompt === "string" ? prompt.slice(0, 4000) : "";
  const complexity = COMPLEX_TASK.test(text) || text.length > 600
    ? "complex"
    : SIMPLE_TASK.test(text) || text.length < 80
      ? "simple"
      : "standard";
  const category = categories[complexity];
  return typeof category === "string" && category.trim().length > 0 ? category.trim() : undefined;
}

function hasExplicitTarget(task) {
  return task.category !== undefined || task.subagent_type !== undefined || task.model !== undefined;
}

export function routeSubagentTasks(owner, event) {
  if (event.toolName !== "task" || !isRecord(event.input)) return;
  const config = owner.projectHookConfig;
  if (!config?.enabledHooks.has("model-routing")) return;
  if (event.input.category !== undefined || event.input.subagent_type !== undefined || event.input.model !== undefined) return;
  const configured = config.options["model-routing"]?.categories;
  const categories = isRecord(configured) ? { ...DEFAULT_CATEGORIES, ...configured } : DEFAULT_CATEGORIES;
  if (Array.isArray(event.input.tasks)) {
    for (const task of event.input.tasks) {
      if (!isRecord(task) || hasExplicitTarget(task)) continue;
      const category = categoryFor(
        [task.prompt, task.task_summary, task.description].filter((value) => typeof value === "string").join("\n"),
        categories,
      );
      if (category !== undefined) task.category = category;
    }
    return;
  }
  const category = categoryFor(
    [event.input.prompt, event.input.task_summary, event.input.description]
      .filter((value) => typeof value === "string")
      .join("\n"),
    categories,
  );
  if (category !== undefined) event.input.category = category;
}

import { budgetInit } from "./omo-webchat-project-hooks-budget.js";
import { isRecord } from "./omo-webchat-project-hooks-utils.js";

const DEFAULT_MAX_CONCURRENT_CHILDREN = 4;
const MAX_CONCURRENT_CHILDREN = 64;

function maxConcurrentChildren(options) {
  const value = options.maxConcurrentChildren;
  if (value === undefined) return { value: DEFAULT_MAX_CONCURRENT_CHILDREN };
  if (Number.isSafeInteger(value) && value >= 0 && value <= MAX_CONCURRENT_CHILDREN) return { value };
  return { value: 0, issue: { code: "resource_concurrency_limit_invalid" } };
}

function taskCount(event) {
  if (!isRecord(event.input)) return 0;
  if (Array.isArray(event.input.tasks)) return event.input.tasks.length;
  return typeof event.input.prompt === "string" ? 1 : 0;
}

export function reserveResourceSlots(owner, event, activeChildren) {
  if (event.toolName !== "task" || !owner.projectHookConfig?.enabledHooks.has("resource-reservation")) return undefined;
  const options = owner.projectHookConfig.options.resourceReservation ?? owner.projectHookConfig.options["resource-reservation"];
  const configured = isRecord(options) ? options : {};
  const limit = maxConcurrentChildren(configured);
  const count = taskCount(event);
  const pending = owner.pendingResourceSlots ?? 0;
  if (limit.issue !== undefined || activeChildren + pending + count > limit.value) {
    return {
      block: true,
      reason: limit.issue === undefined
        ? `resource-reservation allows at most ${limit.value} concurrent child task(s)`
        : "resource-reservation concurrency configuration is invalid",
    };
  }
  if (count > 0) {
    owner.pendingResourceSlots = pending + count;
    owner.pendingResourceCalls ??= new Map();
    owner.pendingResourceCalls.set(event.toolCallId, count);
  }
  return undefined;
}

export function claimResourceSlot(owner) {
  if (owner.pendingResourceSlots === undefined || owner.pendingResourceSlots === 0) return;
  owner.pendingResourceSlots--;
  for (const [toolCallId, count] of owner.pendingResourceCalls ?? []) {
    if (count === 1) owner.pendingResourceCalls.delete(toolCallId);
    else owner.pendingResourceCalls.set(toolCallId, count - 1);
    return;
  }
}

export function settleResourceSlots(owner, event) {
  if (event.toolName !== "task" || event.isError !== true) return;
  const count = owner.pendingResourceCalls?.get(event.toolCallId) ?? 0;
  owner.pendingResourceSlots = Math.max(0, (owner.pendingResourceSlots ?? 0) - count);
  owner.pendingResourceCalls?.delete(event.toolCallId);
}

export function resetResourceSlots(owner) {
  const released = owner.pendingResourceSlots ?? 0;
  owner.pendingResourceSlots = 0;
  owner.pendingResourceCalls?.clear();
  return released;
}

export function startResourceReservation(owner, sessionId, options) {
  const configured = isRecord(options) ? options : {};
  const limit = maxConcurrentChildren(configured);
  const budget = configured.limits === undefined
    ? undefined
    : budgetInit(owner, sessionId, { limits: configured.limits });
  const budgetInvalid = budget !== undefined && budget.details.issues.length > 0
    && Object.keys(budget.details.limits).length === 0;
  const issues = [
    ...limit.issue === undefined ? [] : [limit.issue],
    ...budget?.details.issues ?? [],
  ];
  const blocked = limit.issue !== undefined || budgetInvalid;
  const state = {
    maxConcurrentChildren: limit.value,
    blocked,
    limits: budget?.details.limits ?? {},
  };
  const details = {
    hookId: "resource-reservation",
    status: blocked ? "blocked" : issues.length > 0 ? "partial" : "reserved",
    sessionId,
    maxConcurrentChildren: limit.value,
    limits: state.limits,
    issues,
  };
  return {
    state,
    details,
    content: blocked
      ? "Resource reservation configuration is invalid; correct the child concurrency and budget limits before starting work."
      : `Resource reservation: at most ${limit.value} concurrent child task(s). ${budget?.content ?? "Per-child usage budgets are not configured."}`,
  };
}

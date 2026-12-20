import { isRecord } from "./omo-webchat-project-hooks-utils.js";

const LIMITS = [
  ["tokenLimit", 1_000_000_000, true],
  ["costLimitUsd", 1_000_000, false],
  ["timeLimitMs", 86_400_000, true],
  ["toolCallLimit", 100_000, true],
];

const budgets = new WeakMap();

export function resetBudget(owner) {
  const hadBudget = budgets.has(owner);
  budgets.delete(owner);
  return hadBudget;
}

export function budgetInit(owner, sessionId, options) {
  const issues = [];
  if (!isRecord(options.limits)) {
    return {
      details: {
        hookId: "budget-init",
        status: options.limits === undefined ? "skipped" : "partial",
        sessionId,
        limits: {},
        usage: { tokens: 0, costUsd: 0, toolCalls: 0 },
        issues: options.limits === undefined ? [] : [{ code: "budget_limits_invalid" }],
      },
      content: options.limits === undefined ? "" : "Budget limits are invalid; configure numeric token, cost, time, and tool-call limits.",
    };
  }
  const limits = {};
  for (const [name, maximum, integer] of LIMITS) {
    const value = options.limits[name];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > maximum
      || integer && !Number.isSafeInteger(value)) {
      issues.push({ code: "budget_limit_invalid", name });
      continue;
    }
    limits[name] = value;
  }
  if (Object.keys(limits).length === 0) {
    return {
      details: {
        hookId: "budget-init",
        status: issues.length > 0 ? "partial" : "skipped",
        sessionId,
        limits,
        usage: { tokens: 0, costUsd: 0, toolCalls: 0 },
        issues,
      },
      content: issues.length > 0 ? "Budget limits are invalid; no usable limits were initialized." : "",
    };
  }
  const usage = { tokens: 0, costUsd: 0, toolCalls: 0 };
  budgets.set(owner, { startedAtMs: Date.now(), limits, usage: { ...usage } });
  const details = {
    hookId: "budget-init",
    status: issues.length > 0 ? "partial" : "active",
    sessionId,
    limits,
    usage,
    issues,
  };
  const summary = [
    limits.tokenLimit === undefined ? undefined : `${limits.tokenLimit} tokens`,
    limits.costLimitUsd === undefined ? undefined : `$${limits.costLimitUsd} USD`,
    limits.timeLimitMs === undefined ? undefined : `${limits.timeLimitMs} ms`,
    limits.toolCallLimit === undefined ? undefined : `${limits.toolCallLimit} tool calls`,
  ].filter((part) => part !== undefined).join(", ");
  return {
    details,
    content: `Session budget initialized: ${summary}. New tool calls will stop when a configured limit is reached.`,
  };
}

export function recordBudgetUsage(owner, event) {
  const budget = budgets.get(owner);
  const message = isRecord(event) && isRecord(event.message) ? event.message : undefined;
  const usage = message !== undefined && isRecord(message.usage) ? message.usage : undefined;
  if (budget === undefined || usage === undefined) return;
  if (typeof usage.totalTokens === "number" && Number.isFinite(usage.totalTokens) && usage.totalTokens >= 0) {
    budget.usage.tokens += usage.totalTokens;
  }
  const cost = isRecord(usage.cost) ? usage.cost.total : undefined;
  if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) budget.usage.costUsd += cost;
}

export function budgetToolCall(owner) {
  const budget = budgets.get(owner);
  if (budget === undefined) return undefined;
  const { limits, usage, startedAtMs } = budget;
  if (limits.timeLimitMs !== undefined && Math.max(0, Date.now() - startedAtMs) >= limits.timeLimitMs) {
    return { block: true, reason: "budget-init time limit reached" };
  }
  if (limits.tokenLimit !== undefined && usage.tokens >= limits.tokenLimit) {
    return { block: true, reason: "budget-init token limit reached" };
  }
  if (limits.costLimitUsd !== undefined && usage.costUsd >= limits.costLimitUsd) {
    return { block: true, reason: "budget-init cost limit reached" };
  }
  if (limits.toolCallLimit !== undefined && usage.toolCalls >= limits.toolCallLimit) {
    return { block: true, reason: "budget-init tool-call limit reached" };
  }
  usage.toolCalls += 1;
  return undefined;
}

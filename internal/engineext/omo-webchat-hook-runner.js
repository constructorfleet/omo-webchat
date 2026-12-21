export function orderHookPlan(plan) {
  if (!Array.isArray(plan)) throw new TypeError("hook_plan_not_array");

  const hooks = new Map();
  for (const entry of plan) {
    if (entry === null || typeof entry !== "object" || typeof entry.id !== "string" || entry.id.trim() === "") {
      throw new TypeError("hook_id_invalid");
    }
    if (hooks.has(entry.id)) throw new Error(`hook_id_duplicate:${entry.id}`);
    if (entry.after !== undefined
      && (!Array.isArray(entry.after) || entry.after.some((dependency) => typeof dependency !== "string"))) {
      throw new TypeError(`hook_dependency_invalid:${entry.id}`);
    }
    hooks.set(entry.id, {
      ...entry,
      after: [...new Set(entry.after ?? [])],
    });
  }

  for (const hook of hooks.values()) {
    for (const dependency of hook.after) {
      if (!hooks.has(dependency)) throw new Error(`hook_dependency_unknown:${hook.id}:${dependency}`);
    }
  }

  const ordered = [];
  const completed = new Set();
  while (ordered.length < hooks.size) {
    const next = [...hooks.values()].find((hook) =>
      !completed.has(hook.id) && hook.after.every((dependency) => completed.has(dependency)),
    );
    if (next === undefined) throw new Error("hook_dependency_cycle");
    completed.add(next.id);
    ordered.push(next);
  }
  return ordered;
}

export async function runHookPlan(plan, enabledHookIds, runHook, { signal, onAudit } = {}) {
  if (!(enabledHookIds instanceof Set)) throw new TypeError("enabled_hook_ids_not_set");
  if (typeof runHook !== "function") throw new TypeError("hook_runner_not_function");
  const audit = [];
  const record = (entry) => {
    audit.push(entry);
    onAudit?.(entry);
  };
  const ordered = orderHookPlan(plan);
  for (let index = 0; index < ordered.length; index += 1) {
    const hook = ordered[index];
    if (!enabledHookIds.has(hook.id)) continue;
    if (signal?.aborted) {
      for (const skipped of ordered.slice(index).filter((entry) => enabledHookIds.has(entry.id))) {
        record({ hookId: skipped.id, status: "cancelled", reason: "host_signal" });
      }
      break;
    }
    const startedAt = Date.now();
    try {
      const outcome = await runHook(hook.id, hook, signal);
      record({
        hookId: hook.id,
        status: signal?.aborted ? "cancelled" : outcome?.auditStatus === "failed" ? "failed" : "completed",
        durationMs: Math.max(0, Date.now() - startedAt),
        ...(signal?.aborted ? { reason: "host_signal" } : {}),
      });
    } catch (error) {
      record({
        hookId: hook.id,
        status: "failed",
        durationMs: Math.max(0, Date.now() - startedAt),
      });
      throw error;
    }
  }
  return audit;
}

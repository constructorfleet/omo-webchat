const MAX_ESCALATION_ATTEMPTS = 2;
const MODEL_CATEGORIES = new Set(["architect", "deep", "quick", "unspecified-high", "unspecified-low"]);

function canonicalModel(model) {
  return typeof model?.provider === "string" && typeof model?.id === "string"
    ? `${model.provider}/${model.id}`
    : undefined;
}

function configuredTarget(context, reference) {
  if (typeof reference !== "string" || reference.trim().length === 0) return undefined;
  const target = reference.trim();
  const matches = context?.getScopedModels?.()
    ?.map((entry) => entry?.model)
    .filter((model) => {
      const canonical = canonicalModel(model);
      return canonical !== undefined && (target.includes("/") ? canonical === target : model.id === target);
    }) ?? [];
  return matches.length === 1 ? matches[0] : undefined;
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

function reassignCategory(options, failureCategory) {
  const configured = options.reassignCategory;
  if (typeof configured === "string" && MODEL_CATEGORIES.has(configured)) return configured;
  return failureCategory === "planning" ? "architect" : "deep";
}

export async function retryEscalationBeforeSettle(owner, event, previousResult, { extension, context }) {
  const options = owner.retryEscalationOptions;
  if (options === undefined || owner.parentSessionId === undefined) return undefined;
  const failure = owner.failureClassification ?? previousResult?.entries
    ?.find((entry) => entry?.details?.hookId === "failure-classification")?.details;
  if (failure === undefined || failure.category === "none") return undefined;
  const attempts = owner.retryEscalationAttempts ?? 0;
  const maxAttempts = Number.isSafeInteger(options.maxAttempts)
    ? Math.max(0, Math.min(options.maxAttempts, MAX_ESCALATION_ATTEMPTS))
    : 1;
  const base = {
    hookId: "retry-escalation",
    status: "requested",
    taskId: owner.taskId,
    category: failure.category,
    failureReason: failure.reason,
    attempts,
  };
  if (failure.category === "environmental") {
    const details = { ...base, action: "environmental-recovery" };
    return {
      entries: [validationEntry(details, "Retry escalation requests environmental recovery before this task is retried.")],
    };
  }

  if (failure.category === "transient" && attempts < maxAttempts) {
    owner.retryEscalationAttempts = attempts + 1;
    const details = { ...base, action: "retry", attempts: owner.retryEscalationAttempts };
    return {
      continue: true,
      entries: [validationEntry(
        details,
        "Retry escalation requests one bounded retry after the observed transient failure.",
      )],
    };
  }

  if (failure.category === "implementation" && attempts < maxAttempts
    && typeof options.escalationModel === "string") {
    const targetModel = configuredTarget(context, options.escalationModel);
    const currentModel = canonicalModel(context?.getModel?.());
    const target = canonicalModel(targetModel);
    if (targetModel !== undefined && target !== currentModel && typeof extension?.setSessionModel === "function") {
      const changed = await extension.setSessionModel(targetModel);
      if (changed) {
        owner.retryEscalationAttempts = attempts + 1;
        const details = {
          ...base,
          status: "requested",
          action: "model-escalation",
          from: currentModel,
          to: target,
          attempts: owner.retryEscalationAttempts,
        };
        return {
          continue: true,
          entries: [validationEntry(
            details,
            `Retry escalation switched this session to ${target} for one bounded implementation retry.`,
          )],
        };
      }
    }
  }

  const targetCategory = reassignCategory(options, failure.category);
  const details = {
    ...base,
    action: "reassign",
    targetCategory,
    ...(failure.category === "implementation" && typeof options.escalationModel === "string"
      ? { issue: "escalation_model_unavailable" }
      : {}),
  };
  return {
    entries: [validationEntry(
      details,
      `Retry escalation requests parent reassignment to the ${targetCategory} category based on the classified ${failure.category} failure.`,
    )],
  };
}

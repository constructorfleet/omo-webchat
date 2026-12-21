import { isRecord, redactContext } from "./omo-webchat-project-hooks-utils.js";

function quotaView(record) {
  const windows = Array.isArray(record.windows)
    ? record.windows.filter(isRecord).map((window) => ({
      ...(typeof window.id === "string" ? { id: window.id } : {}),
      ...(typeof window.label === "string" ? { label: window.label } : {}),
      ...(typeof window.usedPercent === "number" ? { usedPercent: window.usedPercent } : {}),
      ...(typeof window.windowMinutes === "number" ? { windowMinutes: window.windowMinutes } : {}),
      ...(typeof window.resetsAt === "string" ? { resetsAt: window.resetsAt } : {}),
    }))
    : [];
  return {
    provider: record.provider,
    account: redactContext(record.account).slice(0, 128),
    ...(typeof record.plan === "string" ? { plan: redactContext(record.plan).slice(0, 128) } : {}),
    reportedAt: record.reportedAt,
    ...(typeof record.error === "string" ? { error: redactContext(record.error).slice(0, 512) } : {}),
    windows,
  };
}

export function providerHealthcheck({ context, extension }) {
  const model = context.getModel();
  const provider = isRecord(model) && typeof model.provider === "string" ? model.provider : undefined;
  const quotaRecords = provider === undefined
    ? []
    : extension.getSubscriptionLimits()
      .filter((record) => isRecord(record) && record.provider === provider)
      .map(quotaView);
  const quotaStatus = quotaRecords.some((record) => record.error !== undefined)
    ? "error"
    : quotaRecords.some((record) => record.windows.length > 0)
      ? "reported"
      : "unreported";
  const details = {
    hookId: "provider-healthcheck",
    status: provider === undefined ? "unavailable" : "observed",
    availability: provider === undefined ? "unconfigured" : "configured",
    reachability: "not-probed",
    ...(provider === undefined ? {} : { provider }),
    ...(isRecord(model) && typeof model.id === "string" ? { model: model.id } : {}),
    ...(isRecord(model) && typeof model.api === "string" ? { api: model.api } : {}),
    quotaStatus,
    quotas: quotaRecords,
  };
  return {
    details,
    content: provider === undefined
      ? "No model is selected for this session; provider availability and quota data are unavailable."
      : `Provider ${provider} is configured for this session. Live reachability was not probed; cached subscription limits are ${quotaStatus}.`,
  };
}

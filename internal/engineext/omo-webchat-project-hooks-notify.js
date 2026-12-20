import { basename } from "node:path";
import { isRecord, projectRootForSession, redactContext } from "./omo-webchat-project-hooks-utils.js";
import { sendProjectNotification } from "./omo-webchat-project-hooks-announce.js";
import { sessionOutcome } from "./omo-webchat-project-hooks-digest.js";

const SHUTDOWN_REASONS = new Set(["quit", "reload", "new", "resume", "fork"]);
const DEFAULT_NOTIFY_REASONS = ["quit"];

function completionStatus(owner) {
  if (owner.finalQualityGate?.status === "failed") return "failed";
  const outcome = sessionOutcome(owner.lastAssistantResponse ?? "", owner);
  if (outcome === "unreported" && owner.unfinishedWork?.status === "saved") return "partial";
  return outcome;
}

function notificationPayload(kind, owner, reason, outcome, projectName) {
  const model = owner.currentModel;
  const text = `OmO session ${owner.sessionId} ${outcome} in ${projectName} (${reason}).`;
  if (kind === "slack") return { text };
  if (kind === "discord") return { content: text };
  return {
    event: "SessionEnd",
    sessionId: owner.sessionId,
    rootSessionId: owner.rootSessionId ?? owner.sessionId,
    projectName,
    outcome,
    shutdownReason: reason,
    endedAt: new Date().toISOString(),
    ...(Number.isFinite(owner.sessionStartedAtMs)
      ? { elapsedMs: Math.max(0, Date.now() - owner.sessionStartedAtMs) }
      : {}),
    ...(isRecord(model) && typeof model.provider === "string" ? { provider: model.provider } : {}),
    ...(isRecord(model) && typeof model.id === "string" ? { model: model.id } : {}),
    ...(isRecord(owner.costReport) ? {
      usage: {
        ...(Number.isFinite(owner.costReport.totalTokens) ? { totalTokens: owner.costReport.totalTokens } : {}),
        ...(Number.isFinite(owner.costReport.reportedCostUsd)
          ? { reportedCostUsd: owner.costReport.reportedCostUsd }
          : {}),
      },
    } : {}),
    checks: {
      ...(typeof owner.finalQualityGate?.status === "string" ? { quality: owner.finalQualityGate.status } : {}),
      ...(typeof owner.architectureDrift?.status === "string" ? { architectureDrift: owner.architectureDrift.status } : {}),
      ...(typeof owner.gitFinalize?.status === "string" ? { git: owner.gitFinalize.status } : {}),
      ...(typeof owner.issueSync?.status === "string" ? { issue: owner.issueSync.status } : {}),
      ...(typeof owner.retrospective?.status === "string" ? { retrospective: owner.retrospective.status } : {}),
      ...(typeof owner.approvalGate?.status === "string" ? { approval: owner.approvalGate.status } : {}),
    },
  };
}

export async function completionNotifyBeforeShutdown(owner, event) {
  const options = owner.completionNotifyOptions;
  if (options === undefined || owner.parentSessionId !== undefined
    || typeof owner.sessionId !== "string" || typeof owner.cwd !== "string") return undefined;
  const reason = typeof event?.reason === "string" && SHUTDOWN_REASONS.has(event.reason)
    ? event.reason
    : "unknown";
  const notifyReasons = Array.isArray(options.notifyReasons)
    ? options.notifyReasons.filter((value) => typeof value === "string" && SHUTDOWN_REASONS.has(value)).slice(0, 5)
    : DEFAULT_NOTIFY_REASONS;
  if (!notifyReasons.includes(reason)) {
    owner.completionNotify = {
      status: "skipped",
      reason,
      issues: [{ code: "shutdown_reason_not_selected" }],
    };
    return owner.completionNotify;
  }

  const outcome = completionStatus(owner);
  const projectName = basename(projectRootForSession(owner.cwd));
  const result = await sendProjectNotification({
    hookId: "completion-notify",
    cwd: owner.cwd,
    sessionId: owner.sessionId,
    options,
    event: "SessionEnd",
    signal: owner.hookSignal,
    payload: notificationPayload(
      options.notificationTarget?.kind,
      owner,
      reason,
      outcome,
      redactContext(projectName).slice(0, 128),
    ),
  });
  owner.completionNotify = {
    ...result.details,
    outcome,
    shutdownReason: reason,
  };
  return owner.completionNotify;
}

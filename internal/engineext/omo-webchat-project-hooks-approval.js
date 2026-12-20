import { isRecord } from "./omo-webchat-project-hooks-utils.js";

function configuredOperations(owner) {
  const operations = [];
  const gitPolicy = owner.gitFinalizeOptions?.gitPolicy;
  if (isRecord(gitPolicy)) {
    const actions = [
      ...(gitPolicy.commit === true ? ["commit"] : []),
      ...(gitPolicy.push === true ? ["push"] : []),
      ...(gitPolicy.openPullRequest === true ? ["open a pull request"] : []),
    ];
    if (actions.length > 0) operations.push({ id: "git-finalize", actions });
  }
  const issueOptions = owner.issueSyncOptions;
  if (isRecord(issueOptions) && typeof issueOptions.issueProvider === "string"
    && typeof issueOptions.issueId === "string" && issueOptions.issueId.trim().length > 0
    && typeof issueOptions.repository === "string" && issueOptions.repository.trim().length > 0) {
    operations.push({ id: "issue-sync", actions: ["update the configured issue"] });
  }
  return operations;
}

function saveApproval(owner, status, reason, operations, shutdownReason) {
  owner.approvalGate = {
    hookId: "approval-gate",
    status,
    approved: status === "approved" || status === "not-required",
    ...(reason === undefined ? {} : { reason }),
    shutdownReason,
    operations,
    checkedAt: new Date().toISOString(),
  };
  return owner.approvalGate;
}

export async function approvalGateBeforeShutdown(owner, event, context) {
  if (owner.approvalGateOptions === undefined || owner.parentSessionId !== undefined) return undefined;
  const shutdownReason = typeof event?.reason === "string" ? event.reason : "unknown";
  const operations = configuredOperations(owner);
  if (operations.length === 0) {
    return saveApproval(owner, "not-required", undefined, operations, shutdownReason);
  }
  if (owner.finalQualityGateOptions !== undefined && owner.finalQualityGate?.status !== "passed") {
    return saveApproval(owner, "blocked", "final_quality_gate_not_passed", operations, shutdownReason);
  }
  if (shutdownReason !== "quit") {
    return saveApproval(owner, "skipped", "shutdown_reason_not_interactive", operations, shutdownReason);
  }
  if (context?.hasUI === false || typeof context?.ui?.confirm !== "function") {
    return saveApproval(owner, "unavailable", "approval_ui_unavailable", operations, shutdownReason);
  }
  const operationText = operations
    .map((operation) => `${operation.id}: ${operation.actions.join(", ")}`)
    .join("\n");
  try {
    const approved = await context.ui.confirm(
      "Approve configured enterprise actions",
      `Allow these configured session-end actions for ${owner.sessionId}?\n${operationText}`,
      {
        timeout: 8000,
        audience: "session",
        ...(event?.signal === undefined ? {} : { signal: event.signal }),
      },
    );
    if (event?.signal?.aborted) {
      return saveApproval(owner, "unavailable", "approval_prompt_cancelled", operations, shutdownReason);
    }
    return saveApproval(
      owner,
      approved ? "approved" : "denied",
      approved ? undefined : "approval_declined",
      operations,
      shutdownReason,
    );
  } catch {
    return saveApproval(owner, "unavailable", "approval_prompt_failed", operations, shutdownReason);
  }
}

export function approvalGateAllows(owner, operationId) {
  if (owner.approvalGateOptions === undefined) return true;
  const gate = owner.approvalGate;
  if (!isRecord(gate)) return false;
  if (!Array.isArray(gate.operations)
    || !gate.operations.some((operation) => isRecord(operation) && operation.id === operationId)) return true;
  return gate.approved === true;
}

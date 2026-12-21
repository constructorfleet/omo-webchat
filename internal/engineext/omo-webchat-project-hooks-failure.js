import { isRecord, redactContext } from "./omo-webchat-project-hooks-utils.js";

const MAX_FAILURE_EVIDENCE = 16;
const MAX_EVIDENCE_TEXT = 512;
const CATEGORY_PRIORITY = {
  transient: 0,
  environmental: 1,
  implementation: 2,
  planning: 3,
};

function safeText(value) {
  return typeof value === "string" ? redactContext(value).slice(0, MAX_EVIDENCE_TEXT) : "";
}

function messageCategory(message) {
  if (/\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAGAIN|429|rate.?limit|timed?\s*out|temporar(?:y|ily)|network|provider.{0,24}unavailable)\b/i.test(message)) {
    return { category: "transient", reason: "transient_network_or_provider_failure" };
  }
  if (/\b(ENOENT|EACCES|not found|missing (?:required )?(?:environment|credential|dependency|command)|permission denied|service unavailable|invalid credentials)\b/i.test(message)) {
    return { category: "environmental", reason: "required_environment_or_service_unavailable" };
  }
  if (/\b(syntax error|type error|compile error|assertion failed|test failed|check failed|build failed)\b/i.test(message)) {
    return { category: "implementation", reason: "implementation_check_failed" };
  }
  if (/\b(scope|acceptance criteria|task contract|configuration required|no qualitycommands|planning)\b/i.test(message)) {
    return { category: "planning", reason: "task_contract_or_scope_incomplete" };
  }
  return undefined;
}

function failureEvidenceFrom(owner, event, previousResult) {
  const candidates = [];
  const evidence = [];
  const add = (category, reason, record) => {
    candidates.push({ category, reason });
    evidence.push(record);
  };
  for (const failure of owner.toolFailureEvidence ?? []) {
    const classified = messageCategory(failure.message ?? "");
    const category = classified?.category ?? (event.outcome === "error" ? "transient" : "implementation");
    add(category, classified?.reason ?? "tool_result_error", {
      source: "tool-result",
      toolName: failure.toolName,
      ...(failure.code === undefined ? {} : { code: failure.code }),
      ...(failure.message.length === 0 ? {} : { message: failure.message }),
    });
  }

  for (const entry of previousResult?.entries ?? []) {
    if (!isRecord(entry.details)) continue;
    const details = entry.details;
    const hookId = details.hookId;
    if (hookId === "contract-validation" && details.status === "invalid") {
      const implementationIssue = (details.issues ?? []).some((issue) =>
        issue.code === "acceptance_criterion_not_passed",
      );
      add(implementationIssue ? "implementation" : "planning",
        implementationIssue ? "acceptance_criterion_failed" : "task_contract_report_incomplete", {
          source: hookId,
          status: details.status,
          issues: (details.issues ?? []).slice(0, MAX_FAILURE_EVIDENCE).map((issue) => issue.code),
        });
    }
    if (hookId === "quality-gate" || hookId === "completion-verification" || hookId === "regression-detection") {
      for (const command of details.commands ?? []) {
        if (!isRecord(command) || command.status === "passed") continue;
        const classified = messageCategory(command.output ?? "");
        const category = command.status === "timeout"
          ? "transient"
          : command.status === "unavailable"
            ? "environmental"
            : classified?.category ?? (hookId === "regression-detection" ? "implementation" : "implementation");
        add(category, classified?.reason ?? `${hookId}_command_${command.status}`, {
          source: hookId,
          command: command.command,
          status: command.status,
          ...(Number.isSafeInteger(command.exitCode) ? { exitCode: command.exitCode } : {}),
        });
      }
      for (const issue of details.issues ?? []) {
        if (!isRecord(issue)) continue;
        const planning = /(?:missing|invalid|rejected|unconfigured|configuration)/.test(issue.code ?? "");
        add(planning ? "planning" : "environmental", issue.code ?? `${hookId}_issue`, {
          source: hookId,
          code: issue.code,
        });
      }
      if (Array.isArray(details.regressions) && details.regressions.length > 0) {
        add("implementation", "new_regression_detected", {
          source: hookId,
          status: details.status,
          regressions: details.regressions.slice(0, MAX_FAILURE_EVIDENCE).map((item) => ({
            command: item.command,
            initialStatus: item.initialStatus,
            currentStatus: item.currentStatus,
          })),
        });
      }
      if (Array.isArray(details.deliverables)) {
        const missing = details.deliverables.filter((item) => item.status !== "present");
        if (missing.length > 0) {
          add("implementation", "declared_deliverable_missing", {
            source: hookId,
            deliverables: missing.slice(0, MAX_FAILURE_EVIDENCE).map((item) => ({
              path: item.path,
              status: item.status,
            })),
          });
        }
      }
    }
    if (hookId === "diff-scope-validation" && details.status === "failed") {
      add("planning", "out_of_scope_changes_detected", {
        source: hookId,
        paths: (details.outOfScope ?? []).slice(0, MAX_FAILURE_EVIDENCE).map((item) => item.path),
      });
    }
    if (hookId === "decision-extraction" && ["needs-correction", "unvalidated"].includes(details.status)) {
      add("planning", "architectural_decision_evidence_incomplete", {
        source: hookId,
        issues: (details.issues ?? []).slice(0, MAX_FAILURE_EVIDENCE).map((issue) => issue.code),
      });
    }
  }

  if (owner.preflight?.status === "blocked") {
    add("environmental", "environment_preflight_blocked", {
      source: "environment-preflight",
      issues: (owner.preflight.issues ?? []).slice(0, MAX_FAILURE_EVIDENCE).map((issue) => issue.code),
    });
  }
  if (owner.resourceReservation?.blocked === true) {
    add("planning", "resource_reservation_blocked", { source: "resource-reservation" });
  }

  const agentEnd = owner.lastAgentEnd;
  if (agentEnd?.deadline !== undefined) {
    add("transient", "agent_deadline_reached", {
      source: "agent-end",
      deadlineKind: agentEnd.deadline.kind,
      elapsedMs: agentEnd.deadline.elapsedMs,
    });
  } else if (agentEnd?.abortSource === "provider") {
    add("transient", "provider_aborted_agent_run", { source: "agent-end", abortSource: "provider" });
  } else if (agentEnd?.abortSource === "system") {
    add("environmental", "system_aborted_agent_run", { source: "agent-end", abortSource: "system" });
  } else if (agentEnd?.abortSource === "user") {
    add("planning", "user_aborted_agent_run", { source: "agent-end", abortSource: "user" });
  }
  if (event.outcome === "error" && candidates.length === 0) {
    add("transient", "agent_run_error_without_specific_failure_evidence", { source: "agent-outcome", outcome: "error" });
  } else if (event.outcome === "aborted" && candidates.length === 0) {
    add("planning", "agent_run_aborted_without_specific_failure_evidence", { source: "agent-outcome", outcome: "aborted" });
  }
  return { candidates, evidence };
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

export function failureClassificationBeforeSettle(owner, event, previousResult) {
  if (owner.failureClassificationOptions === undefined || owner.parentSessionId === undefined) return undefined;
  const { candidates, evidence } = failureEvidenceFrom(owner, event, previousResult);
  if (candidates.length === 0) {
    const details = {
      hookId: "failure-classification",
      status: "no-failure",
      category: "none",
      taskId: owner.taskId,
      outcome: event.outcome,
      evidence: [],
    };
    owner.failureClassification = details;
    return { entries: [validationEntry(details, "Failure classification found no observed failure evidence.")] };
  }
  candidates.sort((left, right) => CATEGORY_PRIORITY[left.category] - CATEGORY_PRIORITY[right.category]);
  const primary = candidates[0];
  const details = {
    hookId: "failure-classification",
    status: "classified",
    category: primary.category,
    reason: primary.reason,
    taskId: owner.taskId,
    outcome: event.outcome,
    evidence: evidence.slice(0, MAX_FAILURE_EVIDENCE),
  };
  owner.failureClassification = details;
  return {
    entries: [validationEntry(
      details,
      `Failure classification: ${details.category} (${details.reason}); based on ${details.evidence.length} observed evidence item(s).`,
    )],
  };
}

export function captureToolFailure(owner, event) {
  if (event.isError !== true) return;
  const text = Array.isArray(event.content)
    ? event.content
      .filter((block) => isRecord(block) && block.type === "text" && typeof block.text === "string")
      .map((block) => block.text)
      .join("\n")
    : "";
  const failure = {
    toolName: event.toolName,
    message: safeText(text),
    ...(isRecord(event.details) && typeof event.details.code === "string" ? { code: event.details.code } : {}),
    ...(isRecord(event.details) && typeof event.details.status === "string" ? { status: event.details.status } : {}),
  };
  owner.toolFailureEvidence = [...(owner.toolFailureEvidence ?? []), failure].slice(-MAX_FAILURE_EVIDENCE);
}

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { baselineValidation } from "./omo-webchat-project-hooks-baseline.js";
import { budgetInit, budgetToolCall, recordBudgetUsage, resetBudget } from "./omo-webchat-project-hooks-budget.js";
import { contextBootstrap, memoryHydrate } from "./omo-webchat-project-hooks-context.js";
import { dependencyBootstrap } from "./omo-webchat-project-hooks-dependencies.js";
import { environmentPreflight } from "./omo-webchat-project-hooks-environment.js";
import { resetTaskLease, taskLease, taskLeaseToolCall } from "./omo-webchat-project-hooks-lease.js";
import { providerHealthcheck } from "./omo-webchat-project-hooks-provider.js";
import { sessionRecovery } from "./omo-webchat-project-hooks-recovery.js";
import { contextSlice } from "./omo-webchat-project-hooks-slice.js";
import { sessionAnnounce } from "./omo-webchat-project-hooks-announce.js";
import { contractValidationBeforeSettle, taskContract } from "./omo-webchat-project-hooks-contract.js";
import { createPermissionScope } from "./omo-webchat-project-hooks-permissions.js";
import { startResourceReservation } from "./omo-webchat-project-hooks-reservations.js";
import { knowledgePrefetch } from "./omo-webchat-project-hooks-knowledge.js";
import { claimAgentAssignment } from "./omo-webchat-project-hooks-dedup.js";
import { traceInit } from "./omo-webchat-project-hooks-trace.js";
import { qualityGateBeforeSettle } from "./omo-webchat-project-hooks-quality.js";
import { completionVerificationBeforeSettle } from "./omo-webchat-project-hooks-verification.js";
import { diffScopeValidationBeforeSettle, initializeDiffScope } from "./omo-webchat-project-hooks-scope.js";
import { regressionDetectionBeforeSettle } from "./omo-webchat-project-hooks-regression.js";
import { artifactCollectionBeforeSettle } from "./omo-webchat-project-hooks-artifacts.js";
import { contextDistillationBeforeSettle } from "./omo-webchat-project-hooks-distill.js";
import { decisionExtractionBeforeSettle } from "./omo-webchat-project-hooks-decisions.js";
import { failureClassificationBeforeSettle } from "./omo-webchat-project-hooks-failure.js";
import { retryEscalationBeforeSettle } from "./omo-webchat-project-hooks-retry.js";
import { checkpointSaveBeforeSettle } from "./omo-webchat-project-hooks-checkpoint.js";
import { resourceReleaseBeforeSettle } from "./omo-webchat-project-hooks-release.js";
import { workspaceSnapshot } from "./omo-webchat-project-hooks-snapshot.js";
import { recordSessionUsage } from "./omo-webchat-project-hooks-cost.js";
import { unfinishedWorkBeforeShutdown } from "./omo-webchat-project-hooks-unfinished.js";
import { projectRootForTaskSession } from "./omo-webchat-project-hooks-task-context.js";
import { runHookPlan } from "./omo-webchat-hook-runner.js";
import { isRecord, projectRootForSession, stringValues } from "./omo-webchat-project-hooks-utils.js";

const HOOK_CONFIG_PATH = ".senpi/hooks.json";
const PREFLIGHT_BLOCKED_TOOLS = new Set(["bash", "powershell", "edit", "write", "task"]);
const SESSION_START_HOOK_PLAN = [
  { id: "dependency-bootstrap" },
  { id: "environment-preflight", after: ["dependency-bootstrap"] },
  { id: "baseline-validation", after: ["environment-preflight"] },
  { id: "budget-init", after: ["baseline-validation"] },
  { id: "provider-healthcheck", after: ["budget-init"] },
  { id: "task-lease", after: ["provider-healthcheck"] },
  { id: "workspace-snapshot", after: ["task-lease"] },
  { id: "session-recovery", after: ["workspace-snapshot"] },
  { id: "memory-hydrate", after: ["session-recovery"] },
  { id: "context-bootstrap", after: ["memory-hydrate"] },
  { id: "session-announce", after: ["context-bootstrap"] },
];
const SUBAGENT_START_HOOK_PLAN = [
  { id: "trace-init" },
  { id: "conflict-detection", after: ["trace-init"] },
  { id: "resource-reservation", after: ["conflict-detection"] },
  { id: "permission-scope", after: ["resource-reservation"] },
  { id: "context-slice", after: ["permission-scope"] },
  { id: "task-contract", after: ["context-slice"] },
  { id: "quality-gate", after: ["task-contract"] },
  { id: "completion-verification", after: ["quality-gate"] },
  { id: "regression-detection", after: ["completion-verification"] },
  { id: "decision-extraction", after: ["regression-detection"] },
  { id: "failure-classification", after: ["decision-extraction"] },
  { id: "retry-escalation", after: ["failure-classification"] },
  { id: "checkpoint-save", after: ["retry-escalation"] },
  { id: "resource-release", after: ["checkpoint-save"] },
  { id: "artifact-collection", after: ["resource-release"] },
  { id: "context-distillation", after: ["artifact-collection"] },
  { id: "knowledge-prefetch", after: ["context-distillation"] },
  { id: "diff-scope-validation", after: ["knowledge-prefetch"] },
];

async function projectHookConfig(cwd) {
  let contents;
  try {
    contents = await readFile(join(projectRootForTaskSession(cwd), HOOK_CONFIG_PATH), "utf8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { enabledHooks: new Set(), options: {} };
    throw error;
  }
  const config = JSON.parse(contents);
  if (!isRecord(config) || !isRecord(config.webchat)) return { enabledHooks: new Set(), options: {} };
  return {
    enabledHooks: new Set(stringValues(config.webchat.enabledHooks)),
    options: isRecord(config.webchat.options) ? config.webchat.options : {},
  };
}

function hookOptions(config, hookId) {
  return isRecord(config.options[hookId]) ? config.options[hookId] : {};
}

export async function runProjectHooks({ owner, event, cwd, context, extension }) {
  resetBudget(owner);
  resetTaskLease(owner);
  const config = await projectHookConfig(cwd);
  owner.projectHookConfig = config;
  owner.sessionObjective = typeof event.prompt === "string" ? event.prompt : "";
  owner.finalQualityGateOptions = config.enabledHooks.has("final-quality-gate")
    ? hookOptions(config, "final-quality-gate")
    : undefined;
  owner.approvalGateOptions = config.enabledHooks.has("approval-gate")
    ? hookOptions(config, "approval-gate")
    : undefined;
  owner.gitFinalizeOptions = config.enabledHooks.has("git-finalize")
    ? hookOptions(config, "git-finalize")
    : undefined;
  owner.gitFinalizeInitialPaths = [];
  owner.gitFinalizeSnapshotStatus = undefined;
  owner.gitFinalize = undefined;
  owner.issueSyncOptions = config.enabledHooks.has("issue-sync")
    ? hookOptions(config, "issue-sync")
    : undefined;
  owner.sessionDigestOptions = config.enabledHooks.has("session-digest")
    ? hookOptions(config, "session-digest")
    : undefined;
  owner.memoryConsolidationOptions = config.enabledHooks.has("memory-consolidation")
    ? hookOptions(config, "memory-consolidation")
    : undefined;
  owner.knowledgeIndexOptions = config.enabledHooks.has("knowledge-index")
    ? hookOptions(config, "knowledge-index")
    : undefined;
  owner.costReportOptions = config.enabledHooks.has("cost-report")
    ? hookOptions(config, "cost-report")
    : undefined;
  owner.unfinishedWorkOptions = config.enabledHooks.has("unfinished-work")
    ? hookOptions(config, "unfinished-work")
    : undefined;
  owner.architectureDriftOptions = config.enabledHooks.has("architecture-drift")
    ? hookOptions(config, "architecture-drift")
    : undefined;
  owner.sessionExportOptions = config.enabledHooks.has("session-export")
    ? hookOptions(config, "session-export")
    : undefined;
  owner.completionNotifyOptions = config.enabledHooks.has("completion-notify")
    ? hookOptions(config, "completion-notify")
    : undefined;
  owner.retrospectiveOptions = config.enabledHooks.has("retrospective")
    ? hookOptions(config, "retrospective")
    : undefined;
  const messages = [];
  const results = [];
  const captureGitFinalizeBaseline = owner.gitFinalizeOptions?.gitPolicy?.commit === true;
  const snapshotForWorkspace = config.enabledHooks.has("workspace-snapshot");
  const enabledHooks = new Set(config.enabledHooks);
  if (snapshotForWorkspace || captureGitFinalizeBaseline) enabledHooks.add("workspace-snapshot");
  if (!config.enabledHooks.has("environment-preflight")) owner.preflight = undefined;
  await runHookPlan(SESSION_START_HOOK_PLAN, enabledHooks, async (hookId, _hook, signal) => {
    switch (hookId) {
      case "dependency-bootstrap": {
        const result = await dependencyBootstrap(cwd, hookOptions(config, hookId), signal);
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push(result.details);
        }
        break;
      }
      case "environment-preflight": {
        const result = await environmentPreflight(cwd, hookOptions(config, hookId), signal);
        owner.preflight = result;
        if (result.issues.length > 0) {
          messages.push("Environment preflight found required settings that are missing. Resolve them before changing project files or starting subagents.");
          results.push(result);
        }
        break;
      }
      case "baseline-validation": {
        const result = await baselineValidation({
          cwd,
          sessionId: owner.sessionId,
          options: hookOptions(config, hookId),
          signal,
        });
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push(result.details);
        }
        break;
      }
      case "budget-init": {
        const result = budgetInit(owner, owner.sessionId, hookOptions(config, hookId));
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push(result.details);
        }
        break;
      }
      case "provider-healthcheck": {
        const result = providerHealthcheck({ context, extension });
        messages.push(result.content);
        results.push(result.details);
        break;
      }
      case "task-lease": {
        const result = await taskLease({ owner, cwd, sessionId: owner.sessionId, options: hookOptions(config, hookId) });
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push(result.details);
        }
        break;
      }
      case "workspace-snapshot": {
        const result = await workspaceSnapshot({
          cwd,
          sessionId: owner.sessionId,
          options: hookOptions(config, hookId),
          signal,
        });
        if (captureGitFinalizeBaseline) {
          owner.gitFinalizeInitialPaths = Array.isArray(result.details.paths) ? result.details.paths : [];
          owner.gitFinalizeSnapshotStatus = result.details.status;
        }
        if (snapshotForWorkspace && result.content.length > 0) {
          messages.push(result.content);
          results.push(result.details);
        }
        break;
      }
      case "session-recovery": {
        const result = await sessionRecovery(projectRootForSession(cwd), hookOptions(config, hookId));
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push(result.details);
        }
        break;
      }
      case "memory-hydrate": {
        const result = await memoryHydrate(projectRootForSession(cwd), event.prompt, hookOptions(config, hookId));
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push(result.details);
        }
        break;
      }
      case "context-bootstrap": {
        const result = await contextBootstrap(projectRootForSession(cwd), hookOptions(config, hookId));
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push(result.details);
        }
        break;
      }
      case "session-announce": {
        const result = await sessionAnnounce({
          cwd,
          sessionId: owner.sessionId,
          context,
          options: hookOptions(config, hookId),
          signal,
        });
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push(result.details);
        }
        break;
      }
      default:
        throw new Error(`hook_runner_dispatch_missing:${hookId}`);
    }
  }, {
    signal: context?.signal,
    onAudit: (entry) => owner.hookRunAudit.push({ event: "SessionStart", ...entry }),
  });
  owner.sessionStartHooksChecked = true;
  if (messages.length === 0) return undefined;
  return {
    message: {
      customType: "omo-webchat.hook",
      content: messages.join("\n\n"),
      display: false,
      details: results.length === 1 ? results[0] : { hooks: results },
    },
  };
}

export async function runSubagentStartHooks({ owner, event, cwd, context }) {
  resetBudget(owner);
  const config = await projectHookConfig(cwd);
  owner.cwd = cwd;
  owner.projectHookConfig = config;
  owner.taskPrompt = event.prompt;
  const projectRoot = projectRootForTaskSession(cwd);
  const results = [];
  const messages = [];
  owner.duplicateAssignment = false;
  owner.taskContract = undefined;
  owner.contractValidationOptions = undefined;
  owner.contractValidationAttempts = 0;
  owner.qualityGateOptions = undefined;
  owner.qualityGateAttempts = 0;
  owner.completionVerificationOptions = undefined;
  owner.completionVerificationAttempts = 0;
  owner.diffScopeOptions = undefined;
  owner.diffScopeBaseline = undefined;
  owner.diffScopeAttempts = 0;
  owner.regressionDetectionOptions = undefined;
  owner.regressionDetectionAttempts = 0;
  owner.artifactCollectionOptions = undefined;
  owner.contextDistillationOptions = undefined;
  owner.contextDistillationAttempts = 0;
  owner.decisionExtractionOptions = undefined;
  owner.decisionExtractionAttempts = 0;
  owner.failureClassificationOptions = undefined;
  owner.retryEscalationOptions = undefined;
  owner.retryEscalationAttempts = 0;
  owner.checkpointSaveOptions = undefined;
  owner.resourceReleaseOptions = undefined;
  owner.costReportOptions = config.enabledHooks.has("cost-report")
    ? hookOptions(config, "cost-report")
    : undefined;
  if (config.enabledHooks.has("agent-deduplication")) {
    const assignment = await claimAgentAssignment(
      owner,
      event.prompt,
      cwd,
      hookOptions(config, "agent-deduplication"),
    );
    owner.duplicateAssignment = assignment.duplicate === true;
    if (assignment.content.length > 0) {
      messages.push(assignment.content);
      results.push({
        ...assignment.details,
        taskId: owner.taskId,
        parentSessionId: owner.parentSessionId,
      });
    }
    if (owner.duplicateAssignment) {
      owner.subagentStartHooksChecked = true;
      return {
        message: {
          customType: "omo-webchat.hook",
          content: messages.join("\n\n"),
          display: false,
          details: results.length === 1 ? results[0] : { hooks: results },
        },
      };
    }
  }
  owner.traceContext = undefined;
  owner.permissionScope = undefined;
  owner.resourceReservation = undefined;
  owner.conflictDetection = config.enabledHooks.has("conflict-detection");
  const contractValidationEnabled = config.enabledHooks.has("contract-validation");
  if (contractValidationEnabled) owner.contractValidationOptions = hookOptions(config, "contract-validation");
  const enabledStartHooks = new Set(config.enabledHooks);
  if (contractValidationEnabled) enabledStartHooks.add("task-contract");
  await runHookPlan(SUBAGENT_START_HOOK_PLAN, enabledStartHooks, async (hookId, _hook, signal) => {
    switch (hookId) {
      case "trace-init": {
        const trace = traceInit(owner);
        owner.traceContext = trace.details;
        messages.push(trace.content);
        results.push(trace.details);
        break;
      }
      case "conflict-detection":
        messages.push("Conflict detection is active. File and resource claims stay with this subagent until its session ends; overlapping claims are blocked.");
        results.push({
          hookId,
          status: "active",
          taskId: owner.taskId,
          parentSessionId: owner.parentSessionId,
        });
        break;
      case "resource-reservation": {
        const reservation = startResourceReservation(owner, owner.sessionId, hookOptions(config, hookId));
        owner.resourceReservation = reservation.state;
        messages.push(reservation.content);
        results.push({
          ...reservation.details,
          taskId: owner.taskId,
          parentSessionId: owner.parentSessionId,
        });
        break;
      }
      case "permission-scope": {
        const scope = await createPermissionScope(cwd, hookOptions(config, hookId));
        owner.permissionScope = scope;
        messages.push(scope.content);
        results.push({
          ...scope.details,
          taskId: owner.taskId,
          parentSessionId: owner.parentSessionId,
        });
        break;
      }
      case "context-slice": {
        const result = await contextSlice(projectRoot, event.prompt, hookOptions(config, hookId));
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push({
            ...result.details,
            taskId: owner.taskId,
            parentSessionId: owner.parentSessionId,
          });
        }
        break;
      }
      case "task-contract": {
        const result = taskContract(event.prompt, hookOptions(config, "task-contract"));
        owner.taskContract = result.details;
        messages.push(result.content);
        results.push({
          ...result.details,
          ...!config.enabledHooks.has("task-contract") ? { hookId: "contract-validation" } : {},
          taskId: owner.taskId,
          parentSessionId: owner.parentSessionId,
        });
        break;
      }
      case "quality-gate": {
        owner.qualityGateOptions = hookOptions(config, hookId);
        const commandCount = Array.isArray(owner.qualityGateOptions.qualityCommands)
          ? owner.qualityGateOptions.qualityCommands.length
          : 0;
        messages.push(`Quality gate armed for ${commandCount} configured command(s); checks run before this subagent settles.`);
        results.push({
          hookId,
          status: commandCount > 0 ? "armed" : "configuration-required",
          taskId: owner.taskId,
          parentSessionId: owner.parentSessionId,
        });
        break;
      }
      case "completion-verification":
        owner.completionVerificationOptions = hookOptions(config, hookId);
        messages.push("Completion verification is armed to check configured commands and deliverable paths independently.");
        results.push({ hookId, status: "armed", taskId: owner.taskId, parentSessionId: owner.parentSessionId });
        break;
      case "regression-detection":
        owner.regressionDetectionOptions = hookOptions(config, hookId);
        messages.push("Regression detection will compare configured test commands against the initial session baseline.");
        results.push({ hookId, status: "armed", taskId: owner.taskId, parentSessionId: owner.parentSessionId });
        break;
      case "decision-extraction":
        owner.decisionExtractionOptions = hookOptions(config, hookId);
        messages.push("Decision extraction records architectural choices with rationale and source evidence; it does not promote them to project memory.");
        results.push({ hookId, status: "armed", taskId: owner.taskId, parentSessionId: owner.parentSessionId });
        break;
      case "failure-classification":
        owner.failureClassificationOptions = hookOptions(config, hookId);
        messages.push("Failure classification will use observed agent, command, and validation evidence to classify terminal failures.");
        results.push({ hookId, status: "armed", taskId: owner.taskId, parentSessionId: owner.parentSessionId });
        break;
      case "retry-escalation":
        owner.retryEscalationOptions = hookOptions(config, hookId);
        messages.push("Retry escalation will use the observed failure classification to request a bounded retry, scoped model escalation, or parent reassignment.");
        results.push({ hookId, status: "armed", taskId: owner.taskId, parentSessionId: owner.parentSessionId });
        break;
      case "checkpoint-save":
        owner.checkpointSaveOptions = hookOptions(config, hookId);
        messages.push("Checkpoint save will persist unfinished task progress for the project's next session recovery.");
        results.push({ hookId, status: "armed", taskId: owner.taskId, parentSessionId: owner.parentSessionId });
        break;
      case "resource-release":
        owner.resourceReleaseOptions = hookOptions(config, hookId);
        messages.push("Resource release will clear this child session's unused budgets, pending slots, conflict claims, and owned leases at final settlement.");
        results.push({ hookId, status: "armed", taskId: owner.taskId, parentSessionId: owner.parentSessionId });
        break;
      case "artifact-collection":
        owner.artifactCollectionOptions = hookOptions(config, hookId);
        messages.push("Artifact collection will archive the child Git patch and configured report, screenshot, or generated-file paths before settlement.");
        results.push({ hookId, status: "armed", taskId: owner.taskId, parentSessionId: owner.parentSessionId });
        break;
      case "context-distillation":
        owner.contextDistillationOptions = hookOptions(config, hookId);
        messages.push("Context distillation will return a compact, structured parent handoff after completion checks.");
        results.push({ hookId, status: "armed", taskId: owner.taskId, parentSessionId: owner.parentSessionId });
        break;
      case "knowledge-prefetch": {
        const result = await knowledgePrefetch(projectRoot, event.prompt, hookOptions(config, hookId));
        if (result.content.length > 0) {
          messages.push(result.content);
          results.push({
            ...result.details,
            taskId: owner.taskId,
            parentSessionId: owner.parentSessionId,
          });
        }
        break;
      }
      case "diff-scope-validation": {
        const result = await initializeDiffScope(owner, cwd, hookOptions(config, hookId), signal);
        messages.push(result.content);
        results.push({
          ...result.details,
          taskId: owner.taskId,
          parentSessionId: owner.parentSessionId,
        });
        break;
      }
      default:
        throw new Error(`hook_runner_dispatch_missing:${hookId}`);
    }
  }, {
    signal: context?.signal,
    onAudit: (entry) => owner.hookRunAudit.push({ event: "SubagentStart", ...entry }),
  });
  owner.subagentStartHooksChecked = true;
  if (messages.length === 0) return undefined;
  return {
    message: {
      customType: "omo-webchat.hook",
      content: messages.join("\n\n"),
      display: false,
      details: results.length === 1 ? results[0] : { hooks: results },
    },
  };
}

export async function prepareSubagentTask(owner, event) {
  if (event.toolName !== "task" || owner.cwd === undefined || !isRecord(event.input)) return;
  const config = await projectHookConfig(owner.cwd);
  if (!config.enabledHooks.has("subagent-worktree")) return;
  if (Array.isArray(event.input.tasks)) {
    for (const task of event.input.tasks) {
      if (isRecord(task)) task.isolated = true;
    }
    return;
  }
  event.input.isolated = true;
}

export function projectToolCallGuard(owner, event) {
  if (owner.duplicateAssignment === true) {
    return {
      block: true,
      reason: "agent-deduplication found an equivalent active or completed assignment",
    };
  }
  if (owner.resourceReservation?.blocked === true) {
    return { block: true, reason: "resource-reservation rejected this child session's configuration" };
  }
  if (owner.preflight?.status === "blocked" && PREFLIGHT_BLOCKED_TOOLS.has(event.toolName)) {
    const missing = owner.preflight.issues
      .map((issue) => issue.name ?? issue.manifest ?? issue.code)
      .join(", ");
    return {
      block: true,
      reason: `environment-preflight requires configured environment values: ${missing}`,
    };
  }
  const leaseBlocked = taskLeaseToolCall(owner);
  if (leaseBlocked !== undefined) return leaseBlocked;
  return budgetToolCall(owner);
}

export function registerProjectHookObservers(pi, owner) {
  pi.on("message_end", (event) => {
    recordBudgetUsage(owner, event);
    recordSessionUsage(owner, event);
    const message = isRecord(event.message) ? event.message : undefined;
    if (message?.role !== "assistant") return;
    const text = typeof message.content === "string"
      ? message.content
      : Array.isArray(message.content)
        ? message.content
          .filter((block) => isRecord(block) && block.type === "text" && typeof block.text === "string")
          .map((block) => block.text)
          .join("\n")
        : "";
    if (text.trim().length > 0) owner.lastAssistantResponse = text.slice(0, 16 * 1024);
  });
  pi.on("agent_start", () => {
    owner.toolFailureEvidence = [];
    owner.lastAgentEnd = undefined;
    owner.failureClassification = undefined;
  });
  pi.on("agent_end", (event) => {
    owner.lastAgentEnd = {
      ...(typeof event.aborted === "boolean" ? { aborted: event.aborted } : {}),
      ...(typeof event.willRetry === "boolean" ? { willRetry: event.willRetry } : {}),
      ...(typeof event.abortSource === "string" ? { abortSource: event.abortSource } : {}),
      ...(isRecord(event.deadline) ? { deadline: event.deadline } : {}),
    };
  });
  pi.on("model_select", (event) => {
    if (isRecord(event.model)) owner.currentModel = {
      ...(typeof event.model.provider === "string" ? { provider: event.model.provider } : {}),
      ...(typeof event.model.id === "string" ? { id: event.model.id } : {}),
    };
  });
}

function runSubagentValidationHooks(owner, event) {
  const contract = contractValidationBeforeSettle(owner, event);
  const contractDetails = contract?.entries?.find((entry) =>
    isRecord(entry.details) && entry.details.hookId === "contract-validation",
  )?.details;
  if (contract?.continue === true || contractDetails?.status === "invalid") return contract;
  const combine = (...results) => {
    const entries = results.flatMap((result) => result?.entries ?? []);
    if (entries.length === 0) return undefined;
    const boundary = { entries };
    const resultWithContinuation = results.find((result) => result?.continue !== undefined);
    if (resultWithContinuation !== undefined) boundary.continue = resultWithContinuation.continue;
    return boundary;
  };
  const verifyScope = (...results) => {
    const failed = results.some((result) => result?.entries?.some((entry) =>
      isRecord(entry.details) && ["failed", "blocked"].includes(entry.details.status),
    ));
    const verifyRegression = (...verified) => {
      const hasFailure = verified.some((result) => result?.entries?.some((entry) =>
        isRecord(entry.details) && ["failed", "blocked"].includes(entry.details.status),
      ));
      const verifyDecisions = (...checked) => {
        const blocked = checked.some((result) => result?.entries?.some((entry) =>
          isRecord(entry.details) && ["failed", "blocked"].includes(entry.details.status),
        ));
        if (blocked || owner.decisionExtractionOptions === undefined) return combine(...checked);
        return decisionExtractionBeforeSettle(owner, event, combine(...checked)).then((decisions) =>
          combine(...checked, decisions),
        );
      };
      if (hasFailure || owner.regressionDetectionOptions === undefined) return verifyDecisions(...verified);
      return regressionDetectionBeforeSettle(owner, event).then((regression) =>
        verifyDecisions(...verified, regression),
      );
    };
    if (failed) return combine(...results);
    if (owner.diffScopeOptions === undefined) return verifyRegression(...results);
    return diffScopeValidationBeforeSettle(owner, event).then((scope) =>
      verifyRegression(...results, scope),
    );
  };
  const verifyCompletion = (quality) => {
    const failedQuality = quality?.entries?.some((entry) =>
      isRecord(entry.details) && entry.details.hookId === "quality-gate" && entry.details.status !== "passed",
    );
    if (failedQuality || owner.completionVerificationOptions === undefined) return verifyScope(contract, quality);
    return completionVerificationBeforeSettle(owner, event).then((verification) =>
      verifyScope(contract, quality, verification),
    );
  };
  if (owner.qualityGateOptions === undefined) return verifyCompletion(undefined);
  return qualityGateBeforeSettle(owner, event).then(verifyCompletion);
}

export function runSubagentStopHooks(owner, event, runtime = {}) {
  const previousSignal = owner.hookSignal;
  owner.hookSignal = runtime.context?.signal;
  const restoreSignal = () => {
    owner.hookSignal = previousSignal;
  };
  let validation;
  try {
    validation = runSubagentValidationHooks(owner, event);
  } catch (error) {
    restoreSignal();
    throw error;
  }
  if (owner.artifactCollectionOptions === undefined
    && owner.failureClassificationOptions === undefined
    && owner.retryEscalationOptions === undefined
    && owner.checkpointSaveOptions === undefined
    && owner.resourceReleaseOptions === undefined
    && owner.contextDistillationOptions === undefined) return Promise.resolve(validation).finally(restoreSignal);
  return Promise.resolve(validation).then((result) => {
    const collectArtifacts = owner.artifactCollectionOptions === undefined
      ? Promise.resolve(undefined)
      : artifactCollectionBeforeSettle(owner, event);
    return collectArtifacts.then((artifacts) => {
      const combineFinalization = (...results) => {
        const entries = results.flatMap((item) => item?.entries ?? []);
        if (entries.length === 0) return undefined;
        const boundary = { entries };
        const continued = [...results].reverse().find((item) => item?.continue !== undefined);
        if (continued !== undefined) boundary.continue = continued.continue;
        return boundary;
      };
      const combined = combineFinalization(result, artifacts);
      const classify = combined?.continue === true && event.outcome === "completed"
        ? undefined
        : failureClassificationBeforeSettle(owner, event, combined);
      const classified = combineFinalization(combined, classify);
      const escalate = classified?.continue === true && event.outcome === "completed"
        ? undefined
        : retryEscalationBeforeSettle(owner, event, classified, runtime);
      return Promise.resolve(escalate).then((retry) => {
        const escalated = combineFinalization(classified, retry);
        const saveCheckpoint = escalated?.continue === true || owner.checkpointSaveOptions === undefined
          ? undefined
          : checkpointSaveBeforeSettle(owner, event, escalated);
        return Promise.resolve(saveCheckpoint).then((checkpoint) => {
          const checkpointed = combineFinalization(escalated, checkpoint);
          const releaseResources = (finalized) => {
            if (finalized?.continue === true || owner.resourceReleaseOptions === undefined) return finalized;
            return resourceReleaseBeforeSettle(owner).then((released) =>
              combineFinalization(finalized, released),
            );
          };
          if (checkpointed?.continue === true || owner.contextDistillationOptions === undefined) {
            return releaseResources(checkpointed);
          }
          return contextDistillationBeforeSettle(owner, event, checkpointed).then((distillation) =>
            releaseResources(combineFinalization(checkpointed, distillation)),
          );
        });
      });
    });
  }).finally(restoreSignal);
}

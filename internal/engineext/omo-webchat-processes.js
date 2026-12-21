// allow: SIZE_OK - one process-tree RPC state machine owns the shared per-session process snapshots.
// Engine extension contract (consumed by internal/session/processes.go), answered on the chat's routing session:
//   omo-webchat.processes.list                        -> process tree of this session and its task children
//   omo-webchat.processes.peek {sessionId, id}        -> rendered screen (view:"screen" never consumes the
//                                                        agent's bash_output read cursor)
//   omo-webchat.processes.terminate {sessionId, id?}  -> kill_bash one process, or every running one of an owner
// Changes push the extension event `omo-webchat.processes` on every ancestor session. Security: a request only
// reaches owners inside the requesting session's own spawnedBy tree.

import { isRecord } from "./omo-webchat-project-hooks-utils.js";
import { prepareTaskProjectContext } from "./omo-webchat-project-hooks-task-context.js";
import {
  claimResourceSlot,
  resetResourceSlots,
  reserveResourceSlots,
  settleResourceSlots,
} from "./omo-webchat-project-hooks-reservations.js";
import { conflictDetectionToolCall, releaseConflictLocks } from "./omo-webchat-project-hooks-conflicts.js";
import { routeSubagentTasks } from "./omo-webchat-project-hooks-routing.js";
import {
  agentDeduplicationTaskCall,
  finishAgentDeduplicationSession,
  settleAgentDeduplicationTaskCall,
} from "./omo-webchat-project-hooks-dedup.js";
import {
  prepareSubagentTask,
  projectToolCallGuard,
  registerProjectHookObservers,
  runProjectHooks,
  runSubagentStopHooks,
  runSubagentStartHooks,
} from "./omo-webchat-project-hooks.js";
import { permissionScopeToolCall } from "./omo-webchat-project-hooks-permissions.js";
import { captureToolFailure } from "./omo-webchat-project-hooks-failure.js";
import { releaseTaskLease } from "./omo-webchat-project-hooks-lease.js";
import { dependencyUnblockToolResult } from "./omo-webchat-project-hooks-dependency.js";
import { worktreeReconcileToolResult } from "./omo-webchat-project-hooks-worktree.js";
import { sessionDigestBeforeShutdown } from "./omo-webchat-project-hooks-digest.js";
import { finalQualityGateBeforeShutdown } from "./omo-webchat-project-hooks-final-quality.js";
import { gitFinalizeBeforeShutdown } from "./omo-webchat-project-hooks-git.js";
import { issueSyncBeforeShutdown } from "./omo-webchat-project-hooks-issue.js";
import { memoryConsolidationBeforeShutdown } from "./omo-webchat-project-hooks-memory.js";
import { knowledgeIndexBeforeShutdown } from "./omo-webchat-project-hooks-knowledge-index.js";
import { costReportBeforeShutdown } from "./omo-webchat-project-hooks-cost.js";
import { unfinishedWorkBeforeShutdown } from "./omo-webchat-project-hooks-unfinished.js";
import { architectureDriftBeforeShutdown } from "./omo-webchat-project-hooks-architecture.js";
import { sessionExportBeforeShutdown } from "./omo-webchat-project-hooks-export.js";
import { completionNotifyBeforeShutdown } from "./omo-webchat-project-hooks-notify.js";
import { retrospectiveBeforeShutdown } from "./omo-webchat-project-hooks-retrospective.js";
import { approvalGateBeforeShutdown } from "./omo-webchat-project-hooks-approval.js";
import { runHookPlan } from "./omo-webchat-hook-runner.js";

const REGISTRY_KEY = Symbol.for("omo-webchat.processes.registry.v1");
const EVENT_NAME = "omo-webchat.processes";
const REQUEST_LIST = "omo-webchat.processes.list";
const REQUEST_PEEK = "omo-webchat.processes.peek";
const REQUEST_TERMINATE = "omo-webchat.processes.terminate";
const SNAPSHOT_VERSION = 1;
const RECENT_LIMIT = 64; // maxProcessesPerOwner in internal/session/processes.go
const TEXT_LIMIT = 4096;
const PEEK_LIMIT = 16 * 1024;
const BACKGROUND_SOURCE = "terminal-background-sessions";
const SESSION_END_HOOK_PLAN = [
  { id: "final-quality-gate" },
  { id: "approval-gate", after: ["final-quality-gate"] },
  { id: "git-finalize", after: ["approval-gate"] },
  { id: "issue-sync", after: ["git-finalize"] },
  { id: "memory-consolidation", after: ["issue-sync"] },
  { id: "knowledge-index", after: ["memory-consolidation"] },
  { id: "cost-report", after: ["knowledge-index"] },
  { id: "unfinished-work", after: ["cost-report"] },
  { id: "architecture-drift", after: ["unfinished-work"] },
  { id: "session-export", after: ["architecture-drift"] },
  { id: "retrospective", after: ["session-export"] },
  { id: "completion-notify", after: ["retrospective"] },
  { id: "session-digest", after: ["completion-notify"] },
];

function registry() {
  const existing = globalThis[REGISTRY_KEY];
  if (existing instanceof Map) return existing;
  const created = new Map();
  globalThis[REGISTRY_KEY] = created;
  return created;
}

function text(value) {
  return typeof value === "string" && value.length > 0 ? value.slice(0, TEXT_LIMIT) : undefined;
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function resultText(result) {
  const content = isRecord(result) && Array.isArray(result.content) ? result.content : [];
  return content
    .filter((block) => isRecord(block) && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
}

function createOwner(pi) {
  // Keep live and recent screens out of tree snapshots sent to every ancestor.
  const screens = new Map();
  const owner = {
    sessionId: undefined,
    parentSessionId: undefined,
    rootSessionId: undefined,
    taskId: undefined,
    preflight: undefined,
    permissionScope: undefined,
    resourceReservation: undefined,
    conflictDetection: false,
    conflictKeys: new Set(),
    duplicateAssignment: false,
    agentSettled: false,
    taskContract: undefined,
    contractValidationOptions: undefined,
    contractValidationAttempts: 0,
    toolFailureEvidence: [],
    lastAgentEnd: undefined,
    failureClassification: undefined,
    assignmentRecordPath: undefined,
    assignmentFingerprint: undefined,
    pendingAssignmentCalls: new Map(),
    projectHookConfig: undefined,
    sessionObjective: "",
    hookRunAudit: [],
    hookSignal: undefined,
    finalQualityGateOptions: undefined,
    finalQualityGate: undefined,
    approvalGateOptions: undefined,
    approvalGate: undefined,
    gitFinalizeOptions: undefined,
    gitFinalizeInitialPaths: [],
    gitFinalizeSnapshotStatus: undefined,
    gitFinalize: undefined,
    issueSyncOptions: undefined,
    issueSync: undefined,
    sessionDigestOptions: undefined,
    lastAssistantResponse: "",
    sessionDigest: undefined,
    memoryConsolidationOptions: undefined,
    memoryConsolidation: undefined,
    knowledgeIndexOptions: undefined,
    knowledgeIndex: undefined,
    costReportOptions: undefined,
    costReport: undefined,
    unfinishedWorkOptions: undefined,
    unfinishedWork: undefined,
    architectureDriftOptions: undefined,
    architectureDrift: undefined,
    sessionManager: undefined,
    sessionExportOptions: undefined,
    sessionExport: undefined,
    completionNotifyOptions: undefined,
    completionNotify: undefined,
    retrospectiveOptions: undefined,
    retrospective: undefined,
    sessionStartedAtMs: undefined,
    currentModel: undefined,
    sessionUsage: undefined,
    sessionStartHooksChecked: false,
    subagentStartHooksChecked: false,
    pendingResourceSlots: 0,
    pendingResourceCalls: new Map(),
    shells: new Map(),
    monitors: new Map(),
    recent: [],
    commands: new Map(),
    interactive: new Set(),
    terminating: new Set(),
    pendingCalls: new Map(),
    emitQueued: false,
  };

  const remember = (entry) => {
    owner.recent = [entry, ...owner.recent.filter((old) => old.id !== entry.id)];
    for (const evicted of owner.recent.splice(RECENT_LIMIT)) screens.delete(evicted.id);
  };

  const ended = (previous, kind, fields) => {
    const now = Date.now();
    const terminated = owner.terminating.delete(previous.id);
    remember({
      ...previous,
      kind,
      status: terminated ? "terminated" : "exited",
      endedAtMs: fields.endedAtMs ?? now,
      ...(fields.exitCode === undefined ? {} : { exitCode: fields.exitCode }),
    });
  };

  owner.applyBackground = (items) => {
    const next = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      if (!isRecord(item) || text(item.id) === undefined) continue;
      next.set(item.id, {
        id: item.id,
        description: text(item.description),
        startedAtMs: finiteNumber(item.startedAtMs),
      });
    }
    for (const [id, previous] of owner.shells) {
      if (next.has(id)) continue;
      ended({ ...previous, command: owner.commands.get(id) ?? previous.description }, owner.interactive.has(id) ? "terminal" : "shell", {});
    }
    owner.shells = next;
  };

  owner.applyMonitors = (monitors) => {
    const next = new Map();
    for (const item of Array.isArray(monitors) ? monitors : []) {
      if (!isRecord(item) || text(item.id) === undefined) continue;
      next.set(item.id, {
        id: item.id,
        description: text(item.description),
        command: text(item.command),
        startedAtMs: finiteNumber(item.startedAtMs),
        paused: item.paused === true,
        persistent: item.persistent === true,
      });
    }
    owner.monitors = next;
  };

  owner.monitorEnded = (event) => {
    if (!isRecord(event) || text(event.id) === undefined) return;
    const previous = owner.monitors.get(event.id) ?? {
      id: event.id,
      description: text(event.description),
      startedAtMs: finiteNumber(event.startedAtMs),
    };
    owner.monitors.delete(event.id);
    const exitCode = typeof event.exitCode === "number" && Number.isInteger(event.exitCode) ? event.exitCode : undefined;
    ended(previous, "monitor", { endedAtMs: finiteNumber(event.endedAtMs), exitCode });
  };

  owner.processes = () => {
    const running = [];
    for (const shell of owner.shells.values()) {
      running.push({
        ...shell,
        kind: owner.interactive.has(shell.id) ? "terminal" : "shell",
        command: owner.commands.get(shell.id) ?? shell.description,
        status: owner.terminating.has(shell.id) ? "terminating" : "running",
      });
    }
    for (const monitor of owner.monitors.values()) {
      running.push({
        ...monitor,
        kind: "monitor",
        command: monitor.command ?? owner.commands.get(monitor.id) ?? monitor.description,
        status: owner.terminating.has(monitor.id) ? "terminating" : "running",
      });
    }
    return [...running, ...owner.recent];
  };

  owner.isRunning = (id) => owner.shells.has(id) || owner.monitors.has(id);

  owner.kill = async (id) => {
    if (!owner.isRunning(id)) return { id, ok: false, error: "not_running" };
    owner.terminating.add(id);
    owner.changed();
    try {
      const result = await pi.executeTool("kill_bash", { bash_id: id });
      if (isRecord(result) && result.isError === true) {
        owner.terminating.delete(id);
        owner.changed();
        return { id, ok: false, error: resultText(result) || "kill_failed" };
      }
      return { id, ok: true };
    } catch (error) {
      owner.terminating.delete(id);
      owner.changed();
      return { id, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };

  owner.peek = async (id) => {
    const running = owner.isRunning(id);
    const previous = screens.get(id);
    const isRecent = () => owner.recent.some((entry) => entry.id === id);
    if (!running) {
      if (previous?.running === false) return previous;
      if (!isRecent()) return { id, running, output: "" };
    }
    // The terminal can still supply a final frame after it leaves the live
    // roster. If it has already been reaped, retain the last readable frame.
    let result;
    try {
      result = await pi.executeTool("bash_output", { bash_id: id, view: "screen" });
    } catch (error) {
      if (!previous) throw error;
      return { ...previous, running: owner.isRunning(id) };
    }
    const output = result?.isError ? "" : resultText(result).slice(-PEEK_LIMIT);
    const screen = { id, running, output: output || previous?.output || "" };
    if (screens.get(id) === previous && screen.output && (owner.isRunning(id) || isRecent())) screens.set(id, screen);
    return screen;
  };
  owner.clearScreens = () => screens.clear();

  return owner;
}

function ancestry(owners, sessionId) {
  const chain = [];
  const seen = new Set();
  let current = owners.get(sessionId);
  while (current !== undefined && !seen.has(current.sessionId)) {
    seen.add(current.sessionId);
    chain.push(current);
    current = current.parentSessionId === undefined ? undefined : owners.get(current.parentSessionId);
  }
  return chain;
}

function inTree(owners, rootSessionId, candidate) {
  if (candidate.sessionId === rootSessionId || candidate.rootSessionId === rootSessionId) return true;
  return ancestry(owners, candidate.sessionId).some((owner) => owner.sessionId === rootSessionId);
}

function treeOwners(owners, rootSessionId) {
  const members = [...owners.values()].filter((owner) => inTree(owners, rootSessionId, owner));
  const ordered = [];
  const visit = (owner, depth, seen) => {
    if (seen.has(owner.sessionId)) return;
    seen.add(owner.sessionId);
    ordered.push({ owner, depth });
    for (const child of members) {
      if (child.parentSessionId === owner.sessionId) visit(child, depth + 1, seen);
    }
  };
  const seen = new Set();
  const root = owners.get(rootSessionId);
  if (root !== undefined) visit(root, 0, seen);
  for (const orphan of members) visit(orphan, 1, seen);
  return ordered;
}

function snapshot(owners, rootSessionId) {
  const now = Date.now();
  return {
    v: SNAPSHOT_VERSION,
    sessionId: rootSessionId,
    at: now,
    owners: treeOwners(owners, rootSessionId).map(({ owner, depth }) => ({
      sessionId: owner.sessionId,
      ...(owner.parentSessionId === undefined ? {} : { parentSessionId: owner.parentSessionId }),
      ...(owner.taskId === undefined ? {} : { taskId: owner.taskId }),
      depth,
      processes: owner.processes(),
    })),
  };
}

export default function omoWebchatProcesses(pi) {
  const owners = registry();
  const owner = createOwner(pi);
  registerProjectHookObservers(pi, owner);

  const emitFor = (target) => {
    if (target.emitQueued) return;
    target.emitQueued = true;
    queueMicrotask(() => {
      target.emitQueued = false;
      if (target.sessionId === undefined || owners.get(target.sessionId) !== target) return;
      target.emit(snapshot(owners, target.sessionId));
    });
  };
  owner.emit = (data) => pi.rpc?.emit(EVENT_NAME, data);
  owner.changed = () => {
    if (owner.sessionId === undefined) return;
    for (const ancestor of ancestry(owners, owner.sessionId)) emitFor(ancestor);
  };

  pi.events.on("wake_source_state", (data) => {
    if (!isRecord(data) || data.source !== BACKGROUND_SOURCE) return;
    owner.applyBackground(data.items);
    owner.changed();
  });
  pi.events.on("terminal_monitor_state", (data) => {
    if (!isRecord(data)) return;
    owner.applyMonitors(data.monitors);
    owner.changed();
  });
  pi.events.on("terminal_monitor_ended", (data) => {
    owner.monitorEnded(data);
    owner.changed();
  });

  pi.on("tool_call", (event) => {
    const blocked = projectToolCallGuard(owner, event);
    if (blocked !== undefined) return blocked;
    const trackProcessCall = () => {
      if (event.toolName === "bash_input" && text(event.input?.bash_id) !== undefined) {
        owner.interactive.add(event.input.bash_id);
        owner.changed();
        return undefined;
      }
      if ((event.toolName === "bash" || event.toolName === "monitor") && text(event.input?.command) !== undefined) {
        owner.pendingCalls.set(event.toolCallId, event.input.command);
      }
      return undefined;
    };
    const continueCall = () => {
      const startCall = () => {
        if (event.toolName !== "task") return trackProcessCall();
        const activeChildren = [...owners.values()]
          .filter((child) => child.parentSessionId === owner.sessionId).length;
        const reservationBlocked = reserveResourceSlots(owner, event, activeChildren);
        if (reservationBlocked !== undefined) return reservationBlocked;
        return agentDeduplicationTaskCall(owner, event).then((duplicate) => {
          if (duplicate !== undefined) {
            settleResourceSlots(owner, { ...event, isError: true });
            return duplicate;
          }
          routeSubagentTasks(owner, event);
          return prepareSubagentTask(owner, event).then(trackProcessCall);
        });
      };
      if (!owner.conflictDetection) return startCall();
      return conflictDetectionToolCall(owner, event).then((conflict) => conflict ?? startCall());
    };
    if (owner.permissionScope === undefined) return continueCall();
    return permissionScopeToolCall(owner, event).then((scopeBlocked) => scopeBlocked ?? continueCall());
  });
  pi.on("tool_result", (event) => {
    captureToolFailure(owner, event);
    settleResourceSlots(owner, event);
    const result = event.toolName === "workflow"
      ? dependencyUnblockToolResult(owner, event)
      : event.toolName === "task"
        ? worktreeReconcileToolResult(owner, event)
        : undefined;
    const trackProcessResult = () => {
      const command = owner.pendingCalls.get(event.toolCallId);
      owner.pendingCalls.delete(event.toolCallId);
      const id = isRecord(event.details) ? text(event.details.bash_id) : undefined;
      if (command !== undefined && id !== undefined) {
        owner.commands.set(id, command.slice(0, TEXT_LIMIT));
        owner.changed();
      }
      return result;
    };
    if (event.toolName === "task" && event.isError === true) {
      return settleAgentDeduplicationTaskCall(owner, event).then(trackProcessResult);
    }
    return trackProcessResult();
  });

  pi.on("session_start", (_event, ctx) => {
    const manager = ctx?.sessionManager;
    const sessionId = text(manager?.getSessionId?.());
    if (sessionId === undefined) return;
    const spawnedBy = manager?.getHeader?.()?.spawnedBy;
    releaseConflictLocks(owner);
    owner.sessionId = sessionId;
    owner.sessionManager = manager;
    owner.cwd = text(ctx?.cwd);
    owner.preflight = undefined;
    owner.permissionScope = undefined;
    owner.resourceReservation = undefined;
    owner.conflictDetection = false;
    owner.conflictKeys = new Set();
    owner.duplicateAssignment = false;
    owner.agentSettled = false;
    owner.taskContract = undefined;
    owner.contractValidationOptions = undefined;
    owner.contractValidationAttempts = 0;
    owner.toolFailureEvidence = [];
    owner.lastAgentEnd = undefined;
    owner.failureClassification = undefined;
    owner.assignmentRecordPath = undefined;
    owner.assignmentFingerprint = undefined;
    owner.pendingAssignmentCalls = new Map();
    owner.projectHookConfig = undefined;
    owner.sessionObjective = "";
    owner.hookRunAudit = [];
    owner.hookSignal = undefined;
    owner.finalQualityGateOptions = undefined;
    owner.finalQualityGate = undefined;
    owner.approvalGateOptions = undefined;
    owner.approvalGate = undefined;
    owner.gitFinalizeOptions = undefined;
    owner.gitFinalizeInitialPaths = [];
    owner.gitFinalizeSnapshotStatus = undefined;
    owner.gitFinalize = undefined;
    owner.issueSyncOptions = undefined;
    owner.issueSync = undefined;
    owner.sessionDigestOptions = undefined;
    owner.lastAssistantResponse = "";
    owner.sessionDigest = undefined;
    owner.memoryConsolidationOptions = undefined;
    owner.memoryConsolidation = undefined;
    owner.knowledgeIndexOptions = undefined;
    owner.knowledgeIndex = undefined;
    owner.costReportOptions = undefined;
    owner.costReport = undefined;
    owner.unfinishedWorkOptions = undefined;
    owner.unfinishedWork = undefined;
    owner.architectureDriftOptions = undefined;
    owner.architectureDrift = undefined;
    owner.sessionExportOptions = undefined;
    owner.sessionExport = undefined;
    owner.completionNotifyOptions = undefined;
    owner.completionNotify = undefined;
    owner.retrospectiveOptions = undefined;
    owner.retrospective = undefined;
    owner.sessionUsage = undefined;
    owner.sessionStartedAtMs = Date.now();
    const model = ctx?.getModel?.();
    owner.currentModel = isRecord(model)
      ? {
        ...(typeof model.provider === "string" ? { provider: model.provider } : {}),
        ...(typeof model.id === "string" ? { id: model.id } : {}),
      }
      : undefined;
    resetResourceSlots(owner);
    owner.sessionStartHooksChecked = false;
    owner.subagentStartHooksChecked = false;
    owner.parentSessionId = isRecord(spawnedBy) ? text(spawnedBy.parentSessionId) : undefined;
    owner.rootSessionId = isRecord(spawnedBy) ? text(spawnedBy.rootSessionId) : undefined;
    owner.taskId = isRecord(spawnedBy) ? text(spawnedBy.taskId) : undefined;
    if (owner.parentSessionId !== undefined) {
      if (owner.cwd !== undefined) prepareTaskProjectContext(owner.cwd);
      const parent = owners.get(owner.parentSessionId);
      if (parent !== undefined) claimResourceSlot(parent);
    }
    owners.set(sessionId, owner);
    owner.changed();
  });
  pi.on("before_agent_start", async (event, ctx) => {
    if (event.preview === true) return undefined;
    const cwd = text(ctx?.cwd) ?? owner.cwd;
    if (cwd === undefined) return undefined;
    if (owner.parentSessionId !== undefined) {
      if (owner.subagentStartHooksChecked) return undefined;
      return runSubagentStartHooks({ owner, event, cwd, context: ctx });
    }
    if (owner.sessionStartHooksChecked) return undefined;
    return runProjectHooks({ owner, event, cwd, context: ctx, extension: pi });
  });
  pi.on("agent_settled", () => {
    owner.agentSettled = true;
  });
  pi.on("agent_before_settle", (event, context) =>
    runSubagentStopHooks(owner, event, { extension: pi, context }),
  );
  pi.on("session_shutdown", (event, context) => {
    if (owner.sessionId === undefined || owners.get(owner.sessionId) !== owner) return;
    const ancestors = ancestry(owners, owner.sessionId).slice(1);
    const cleanup = async () => {
      let finalizerError;
      const finalizers = new Map([
        ["final-quality-gate", finalQualityGateBeforeShutdown],
        ["approval-gate", (currentOwner) => approvalGateBeforeShutdown(currentOwner, event, context)],
        ["git-finalize", gitFinalizeBeforeShutdown],
        ["issue-sync", issueSyncBeforeShutdown],
        ["memory-consolidation", memoryConsolidationBeforeShutdown],
        ["knowledge-index", knowledgeIndexBeforeShutdown],
        ["cost-report", costReportBeforeShutdown],
        ["unfinished-work", unfinishedWorkBeforeShutdown],
        ["architecture-drift", architectureDriftBeforeShutdown],
        ["session-export", sessionExportBeforeShutdown],
        ["retrospective", retrospectiveBeforeShutdown],
        ["completion-notify", (currentOwner) => completionNotifyBeforeShutdown(currentOwner, event)],
        ["session-digest", sessionDigestBeforeShutdown],
      ]);
      const enabledFinalizers = new Set([
        ["final-quality-gate", owner.finalQualityGateOptions],
        ["approval-gate", owner.approvalGateOptions],
        ["git-finalize", owner.gitFinalizeOptions],
        ["issue-sync", owner.issueSyncOptions],
        ["memory-consolidation", owner.memoryConsolidationOptions],
        ["knowledge-index", owner.knowledgeIndexOptions],
        ["cost-report", owner.costReportOptions],
        ["unfinished-work", owner.unfinishedWorkOptions],
        ["architecture-drift", owner.architectureDriftOptions],
        ["session-export", owner.sessionExportOptions],
        ["retrospective", owner.retrospectiveOptions],
        ["completion-notify", owner.completionNotifyOptions],
        ["session-digest", owner.sessionDigestOptions],
      ].filter(([, options]) => options !== undefined).map(([hookId]) => hookId));
      await runHookPlan(SESSION_END_HOOK_PLAN, enabledFinalizers, async (hookId, _hook, signal) => {
        const previousSignal = owner.hookSignal;
        owner.hookSignal = signal;
        try {
          await finalizers.get(hookId)(owner);
        } catch (error) {
          finalizerError ??= error;
          return { auditStatus: "failed" };
        } finally {
          owner.hookSignal = previousSignal;
        }
      }, {
        signal: event?.signal,
        onAudit: (entry) => owner.hookRunAudit.push({ event: "SessionEnd", ...entry }),
      });
      if (event?.signal?.aborted && owner.sessionDigestOptions !== undefined && owner.sessionDigest === undefined) {
        try {
          await sessionDigestBeforeShutdown(owner);
        } catch (error) {
          finalizerError ??= error;
        }
      }
      try {
        await releaseTaskLease(owner);
      } finally {
        releaseConflictLocks(owner);
        resetResourceSlots(owner);
        owner.clearScreens();
        owner.sessionManager = undefined;
        owners.delete(owner.sessionId);
        for (const ancestor of ancestors) emitFor(ancestor);
      }
      if (finalizerError !== undefined) throw finalizerError;
    };
    if (owner.assignmentRecordPath !== undefined || owner.pendingAssignmentCalls.size > 0) {
      return finishAgentDeduplicationSession(owner).then(cleanup);
    }
    return cleanup();
  });

  const ownerInTree = (data) => {
    if (owner.sessionId === undefined) throw new Error("session_not_started");
    const target = isRecord(data) ? owners.get(text(data.sessionId) ?? "") : undefined;
    if (target === undefined || !inTree(owners, owner.sessionId, target)) throw new Error("owner_not_found");
    return target;
  };

  pi.rpc?.handle(REQUEST_LIST, () => {
    if (owner.sessionId === undefined) throw new Error("session_not_started");
    return snapshot(owners, owner.sessionId);
  });
  pi.rpc?.handle(REQUEST_PEEK, async (data) => {
    const target = ownerInTree(data);
    const id = text(data.id);
    if (id === undefined) throw new Error("process_not_found");
    return target.peek(id);
  });
  pi.rpc?.handle(REQUEST_TERMINATE, async (data) => {
    const target = ownerInTree(data);
    const id = text(data.id);
    const ids = id === undefined ? [...target.shells.keys(), ...target.monitors.keys()] : [id];
    const results = [];
    for (const each of ids) results.push(await target.kill(each));
    return { sessionId: target.sessionId, results };
  });
}

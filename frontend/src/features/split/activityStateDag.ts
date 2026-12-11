import { parseDagUpdated, parseDagUpdatedAt, type ParsedDagUpdated } from "./activityParseDag";
import type { ActivityDagNode, ActivityDagRun, ActivityState } from "./activityTypes";
import { TERMINAL_DAG_STATUSES } from "./activityShelfModel";

function isTerminalDag(run: ActivityDagRun): boolean {
  return TERMINAL_DAG_STATUSES.has(run.status);
}

function mergePreservedNode(previous: ActivityDagNode | undefined, incoming: ActivityDagNode): ActivityDagNode {
  if (previous === undefined) return incoming;
  return {
    ...incoming,
    ...(incoming.taskId === undefined && incoming.taskIdPrefix === undefined && previous.taskId !== undefined
      ? { taskId: previous.taskId } : {}),
    ...(incoming.activity === undefined && previous.activity !== undefined ? { activity: previous.activity } : {}),
    ...(incoming.currentTool === undefined && previous.currentTool !== undefined
      ? { currentTool: previous.currentTool }
      : {}),
    ...(incoming.lastAssistantLine === undefined && previous.lastAssistantLine !== undefined
      ? { lastAssistantLine: previous.lastAssistantLine }
      : {}),
    ...(incoming.turns === undefined && previous.turns !== undefined ? { turns: previous.turns } : {}),
    ...(incoming.toolCalls === undefined && previous.toolCalls !== undefined ? { toolCalls: previous.toolCalls } : {}),
    ...(incoming.lastActivityAt === undefined && previous.lastActivityAt !== undefined
      ? { lastActivityAt: previous.lastActivityAt }
      : {}),
  };
}

function mergeDagRun(previous: ActivityDagRun | undefined, incoming: ActivityDagRun): ActivityDagRun {
  if (previous === undefined) return incoming;
  const prevNodes = new Map(previous.nodes.map((node) => [node.id, node]));
  return {
    ...incoming,
    nodes: incoming.nodes.map((node) => mergePreservedNode(prevNodes.get(node.id), node)),
    ...(incoming.lastActivityAt === undefined && previous.lastActivityAt !== undefined
      ? { lastActivityAt: previous.lastActivityAt }
      : {}),
  };
}

function reconcileDagSnapshot(
  state: ActivityState,
  parsed: ParsedDagUpdated,
  keepOmitted: (run: ActivityDagRun) => boolean,
): ActivityState {
  const present = new Set(parsed.runs.map(run => run.runId));
  const dags = new Map(state.dags);
  const dagFreshness = new Map(state.dagFreshness);
  // Row acceptance is not membership authority: an omission needs a newer
  // inventory high-water revision, and a mixed delivery is not a stale replay.
  let rowAccepted = false;
  let staleDelivery = false;
  for (const [id, run] of state.dags) {
    const revision = parseDagUpdatedAt(run.updatedAt);
    if (revision !== undefined && !dagFreshness.has(id)) dagFreshness.set(id, revision);
  }
  const membership = state.dagMembership;
  const acceptedIds = membership?.ids ?? new Set(state.dags.keys());
  const previousHighWater = Math.max(membership?.highWater ?? -Infinity, ...dagFreshness.values());
  const incomingHighWater = Math.max(-Infinity, ...parsed.runs.map(run => parseDagUpdatedAt(run.updatedAt) ?? -Infinity));
  const membershipChanged = present.size !== acceptedIds.size || [...present].some(id => !acceptedIds.has(id));
  for (const incoming of parsed.runs) {
    const revision = parseDagUpdatedAt(incoming.updatedAt);
    const currentRevision = dagFreshness.get(incoming.runId);
    // Equal known revisions keep the incumbent as a complete unit. Unknown
    // pairs remain arrival-ordered for legacy payloads, never terminal-latched.
    if (currentRevision !== undefined && (revision === undefined || revision < currentRevision)) staleDelivery = true;
    if (currentRevision !== undefined && (revision === undefined || revision <= currentRevision)) continue;
    rowAccepted = true;
    const graphTruncated = incoming.graphTruncated ?? incoming.truncated === true;
    dags.set(incoming.runId, mergeDagRun(dags.get(incoming.runId), {
      ...incoming, truncated: incoming.truncated === true || parsed.truncatedRuns === true,
      ...(graphTruncated || parsed.truncatedRuns === true ? { graphTruncated } : {}),
    }));
    if (revision !== undefined) dagFreshness.set(incoming.runId, revision);
  }
  const membershipAccepted = !parsed.truncatedRuns && !staleDelivery && (state.truncatedDagRuns === undefined
    || (rowAccepted && ((!membershipChanged && !membership?.unresolved) || incomingHighWater > previousHighWater)));
  const unresolved = staleDelivery && !rowAccepted
    ? membership?.unresolved ?? state.truncatedDagRuns ?? true
    : parsed.truncatedRuns === true || (staleDelivery && rowAccepted)
      ? true
      : membershipAccepted
        ? false
        : membershipChanged || (membership?.unresolved ?? state.truncatedDagRuns ?? true);
  // An accepted inventory can reintroduce an equal-revision row removed by
  // an earlier unaccepted omission; freshness alone cannot restore it.
  if (membershipAccepted) {
    for (const run of parsed.runs) {
      if (!dags.has(run.runId)) dags.set(run.runId, run);
    }
  }
  // Rich-row replacement preserves legacy arrival ordering and empty-list
  // clearing. Neither certifies exact count membership without the authority
  // above; an equal-row subset cannot even authorize row omission.
  if (!parsed.truncatedRuns && !staleDelivery && (rowAccepted || present.size === 0)) {
    for (const [id, run] of state.dags) {
      if (!present.has(id) && !keepOmitted(run)) dags.delete(id);
    }
  }
  return {
    ...state,
    dags,
    dagFreshness,
    dagMembership: {
      ids: membershipAccepted ? present : acceptedIds,
      // Admitted observations fence later omissions even when this delivery
      // cannot establish membership. Rejected rows never advance freshness.
      highWater: Math.max(previousHighWater, ...dagFreshness.values()),
      unresolved,
    },
    truncatedDags: parsed.truncatedRuns === true || [...dags.values()].some(run => run.truncated === true),
    // Membership completeness is tracked on its own signal: per-run graph/
    // node loss never reads as missing run membership.
    truncatedDagRuns: unresolved,
  };
}

export function applyDagSnapshot(state: ActivityState, data: unknown): ActivityState {
  const parsed = parseDagUpdated(data);
  return parsed === null ? state : reconcileDagSnapshot(state, parsed, isTerminalDag);
}

/** REST membership may remove terminal rows, except IDs changed during the request. */
export function applyDagHistorySnapshot(
  state: ActivityState,
  data: unknown,
  touched: ReadonlySet<string> = new Set(),
): ActivityState {
  const parsed = parseDagUpdated(data);
  return parsed === null ? state : reconcileDagSnapshot(state, parsed, run => touched.has(run.runId));
}

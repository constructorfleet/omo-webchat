import { isRecord } from "./omo-webchat-project-hooks-utils.js";

const WORKFLOW_ACTIONS = new Set(["attach", "resume", "snapshot", "start", "wait"]);
const READY_STATES = new Set(["pending", "scheduled"]);

export function dependencyUnblockToolResult(owner, event) {
  if (event.toolName !== "workflow" || !owner.projectHookConfig?.enabledHooks.has("dependency-unblock")
    || event.isError === true
    || !isRecord(event.input) || !WORKFLOW_ACTIONS.has(event.input.action)
    || !isRecord(event.details) || !isRecord(event.details.snapshot)
    || !Array.isArray(event.details.snapshot.nodes)) return undefined;
  const snapshot = event.details.snapshot;
  const nodes = snapshot.nodes.filter((node) => isRecord(node) && typeof node.id === "string");
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const eligible = [];
  const completedDependencyIds = new Set();
  for (const node of nodes) {
    if (!READY_STATES.has(node.state) || !Array.isArray(node.dependsOn) || node.dependsOn.length === 0) continue;
    const dependencies = node.dependsOn.filter((id) => typeof id === "string");
    if (dependencies.length === 0 || !dependencies.every((id) => nodeById.get(id)?.state === "completed")) continue;
    for (const id of dependencies) completedDependencyIds.add(id);
    eligible.push({
      id: node.id,
      ...(typeof node.label === "string" ? { label: node.label } : {}),
      state: node.state,
      dependsOn: dependencies,
    });
  }
  if (eligible.length === 0) return undefined;
  const runId = typeof event.details.run_id === "string"
    ? event.details.run_id
    : typeof snapshot.runId === "string"
      ? snapshot.runId
      : undefined;
  const dependencyUnblock = {
    status: "marked",
    ...(runId === undefined ? {} : { runId }),
    eligibleNodeIds: eligible.map((node) => node.id),
    completedDependencyIds: [...completedDependencyIds].sort(),
    nodes: eligible,
    scheduler: "omo-workflow",
  };
  const message = `OmO workflow marked downstream nodes eligible: ${eligible.map((node) =>
    `${node.id} after ${node.dependsOn.join(", ")}`,
  ).join("; ")}. The native workflow scheduler owns their dispatch.`;
  return {
    content: [
      ...(Array.isArray(event.content) ? event.content : []),
      { type: "text", text: message },
    ],
    details: {
      ...event.details,
      dependencyUnblock,
    },
    ...(event.structuredContent === undefined ? {} : { structuredContent: event.structuredContent }),
  };
}

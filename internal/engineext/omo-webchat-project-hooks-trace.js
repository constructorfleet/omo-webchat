export function traceInit(owner) {
  const rootSessionId = owner.rootSessionId ?? owner.sessionId;
  const correlationId = `${rootSessionId}/${owner.taskId ?? owner.sessionId}`;
  const correlated = owner.parentSessionId !== undefined && owner.taskId !== undefined;
  const details = {
    hookId: "trace-init",
    status: correlated ? "correlated" : "partial",
    sessionId: owner.sessionId,
    parentSessionId: owner.parentSessionId,
    rootSessionId,
    taskId: owner.taskId,
    correlationId,
    tracePropagation: "runtime-managed",
    startedAtMs: Date.now(),
  };
  return {
    details,
    content: [
      "Execution correlation initialized",
      `Correlation ID: ${correlationId}.`,
      `Root session: ${rootSessionId}; parent session: ${owner.parentSessionId ?? "unavailable"}; task: ${owner.taskId ?? "unavailable"}.`,
      "OmO manages any configured distributed trace propagation; use these session and task identifiers to join Webchat records.",
    ].join("\n"),
  };
}

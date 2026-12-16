// allow: SIZE_OK — engineext.Install and the supervisor ship this extension as one standalone file.
// Engine extension contract (consumed by internal/session/processes.go), answered on the chat's routing session:
//   omo-webchat.processes.list                        -> process tree of this session and its task children
//   omo-webchat.processes.peek {sessionId, id}        -> rendered screen (view:"screen" never consumes the
//                                                        agent's bash_output read cursor)
//   omo-webchat.processes.terminate {sessionId, id?}  -> kill_bash one process, or every running one of an owner
// Changes push the extension event `omo-webchat.processes` on every ancestor session. Security: a request only
// reaches owners inside the requesting session's own spawnedBy tree.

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

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
    if (event.toolName === "bash_input" && text(event.input?.bash_id) !== undefined) {
      owner.interactive.add(event.input.bash_id);
      owner.changed();
      return undefined;
    }
    if ((event.toolName === "bash" || event.toolName === "monitor") && text(event.input?.command) !== undefined) {
      owner.pendingCalls.set(event.toolCallId, event.input.command);
    }
    return undefined;
  });
  pi.on("tool_result", (event) => {
    const command = owner.pendingCalls.get(event.toolCallId);
    owner.pendingCalls.delete(event.toolCallId);
    const id = isRecord(event.details) ? text(event.details.bash_id) : undefined;
    if (command !== undefined && id !== undefined) {
      owner.commands.set(id, command.slice(0, TEXT_LIMIT));
      owner.changed();
    }
    return undefined;
  });

  pi.on("session_start", (_event, ctx) => {
    const manager = ctx?.sessionManager;
    const sessionId = text(manager?.getSessionId?.());
    if (sessionId === undefined) return;
    const spawnedBy = manager?.getHeader?.()?.spawnedBy;
    owner.sessionId = sessionId;
    owner.parentSessionId = isRecord(spawnedBy) ? text(spawnedBy.parentSessionId) : undefined;
    owner.rootSessionId = isRecord(spawnedBy) ? text(spawnedBy.rootSessionId) : undefined;
    owner.taskId = isRecord(spawnedBy) ? text(spawnedBy.taskId) : undefined;
    owners.set(sessionId, owner);
    owner.changed();
  });
  pi.on("session_shutdown", () => {
    if (owner.sessionId === undefined || owners.get(owner.sessionId) !== owner) return;
    const ancestors = ancestry(owners, owner.sessionId).slice(1);
    owner.clearScreens();
    owners.delete(owner.sessionId);
    for (const ancestor of ancestors) emitFor(ancestor);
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

import { afterEach, describe, expect, test } from "bun:test";
import omoWebchatProcesses from "./omo-webchat-processes.js";

const REGISTRY_KEY = Symbol.for("omo-webchat.processes.registry.v1");

function fakeSession(sessionId, spawnedBy) {
  const bus = new Map();
  const hooks = new Map();
  const handlers = new Map();
  const emitted = [];
  const executed = [];
  let background = [];
  const pi = {
    events: {
      on(channel, handler) { bus.set(channel, [...(bus.get(channel) ?? []), handler]); },
      emit(channel, data) { for (const handler of bus.get(channel) ?? []) handler(data); },
    },
    on(name, handler) { hooks.set(name, handler); },
    rpc: {
      handle(name, handler) { handlers.set(name, handler); },
      emit(name, data) { emitted.push({ name, data }); },
    },
    async executeTool(name, params) {
      executed.push({ name, params });
      if (name === "kill_bash") {
        background = background.filter((item) => item.id !== params.bash_id);
        pi.events.emit("wake_source_state", { source: "terminal-background-sessions", activeCount: background.length, items: background });
        return { content: [{ type: "text", text: `Killed ${params.bash_id}.` }] };
      }
      return { content: [{ type: "text", text: "status: running\nlistening on :3000" }] };
    },
  };
  omoWebchatProcesses(pi);
  hooks.get("session_start")({ type: "session_start", reason: "startup" }, {
    sessionManager: { getSessionId: () => sessionId, getHeader: () => (spawnedBy ? { spawnedBy } : {}) },
  });
  return {
    pi, emitted, executed,
    shutdown: () => hooks.get("session_shutdown")(),
    request: (name, data) => handlers.get(name)(data),
    startShell(id, command) {
      hooks.get("tool_call")({ toolName: "bash", toolCallId: `call-${id}`, input: { command, run_in_background: true } });
      background = [...background, { id, description: command, startedAtMs: 1000 }];
      pi.events.emit("wake_source_state", { source: "terminal-background-sessions", activeCount: background.length, items: background });
      hooks.get("tool_result")({ toolName: "bash", toolCallId: `call-${id}`, details: { bash_id: id, background: true } });
    },
    typeInto(id) { hooks.get("tool_call")({ toolName: "bash_input", toolCallId: `input-${id}`, input: { bash_id: id } }); },
  };
}

afterEach(() => { delete globalThis[REGISTRY_KEY]; });

describe("omo-webchat processes extension", () => {
  test("lists the root's shells and its task children's monitors as one tree", async () => {
    const root = fakeSession("root");
    const child = fakeSession("child", { parentSessionId: "root", rootSessionId: "root", taskId: "task-7" });
    root.startShell("bash_1", "npm run dev");
    child.pi.events.emit("terminal_monitor_state", { activeCount: 1, monitors: [{ id: "bash_2", description: "watch ci", command: "gh run watch", startedAtMs: 5, paused: false }] });
    child.startShell("bash_3", "bash");
    child.typeInto("bash_3");

    const snapshot = await root.request("omo-webchat.processes.list");
    expect(snapshot.v).toBe(1);
    expect(snapshot.owners.map((owner) => [owner.sessionId, owner.depth, owner.taskId])).toEqual([["root", 0, undefined], ["child", 1, "task-7"]]);
    expect(snapshot.owners[0].processes).toMatchObject([{ id: "bash_1", kind: "shell", status: "running", command: "npm run dev" }]);
    expect(snapshot.owners[1].processes).toMatchObject([
      { id: "bash_3", kind: "terminal", status: "running" },
      { id: "bash_2", kind: "monitor", status: "running", command: "gh run watch" },
    ]);
    await Promise.resolve();
    expect(root.emitted.at(-1).name).toBe("omo-webchat.processes");
    expect(root.emitted.at(-1).data.owners).toHaveLength(2);
  });

  test("terminates a child's process through the child's own kill_bash", async () => {
    const root = fakeSession("root");
    const child = fakeSession("child", { parentSessionId: "root", rootSessionId: "root", taskId: "task-7" });
    child.startShell("bash_4", "./replay.sh --events 5000");

    const result = await root.request("omo-webchat.processes.terminate", { sessionId: "child", id: "bash_4" });
    expect(result).toEqual({ sessionId: "child", results: [{ id: "bash_4", ok: true }] });
    expect(child.executed).toEqual([{ name: "kill_bash", params: { bash_id: "bash_4" } }]);
    expect(root.executed).toEqual([]);
    const snapshot = await root.request("omo-webchat.processes.list");
    expect(snapshot.owners[1].processes).toMatchObject([{ id: "bash_4", status: "terminated", command: "./replay.sh --events 5000" }]);
  });

  test("refuses owners outside the requesting session's tree", async () => {
    const mine = fakeSession("mine");
    const theirs = fakeSession("theirs");
    theirs.startShell("bash_5", "sleep 600");

    await expect(mine.request("omo-webchat.processes.terminate", { sessionId: "theirs", id: "bash_5" })).rejects.toThrow("owner_not_found");
    await expect(mine.request("omo-webchat.processes.peek", { sessionId: "theirs", id: "bash_5" })).rejects.toThrow("owner_not_found");
    expect(theirs.executed).toEqual([]);
    const snapshot = await mine.request("omo-webchat.processes.list");
    expect(snapshot.owners.map((owner) => owner.sessionId)).toEqual(["mine"]);
  });

  test("peeks the rendered screen without consuming the agent's read cursor", async () => {
    const root = fakeSession("root");
    root.startShell("bash_6", "npm run dev");
    const output = await root.request("omo-webchat.processes.peek", { sessionId: "root", id: "bash_6" });
    expect(output).toEqual({ id: "bash_6", running: true, output: "status: running\nlistening on :3000" });
    expect(root.executed).toEqual([{ name: "bash_output", params: { bash_id: "bash_6", view: "screen" } }]);
  });

  test("keeps a bounded shell screen after exit until its owning session shuts down", async () => {
    const root = fakeSession("root");
    const target = { sessionId: "root", id: "bash_7" };
    root.startShell(target.id, "make");
    const tail = "x".repeat(16 * 1024);
    root.pi.executeTool = async () => ({ content: [{ type: "text", text: "prefix" + tail }] });
    await root.request("omo-webchat.processes.peek", target);
    root.pi.events.emit("wake_source_state", { source: "terminal-background-sessions", items: [] });
    root.pi.executeTool = async () => ({ isError: true, content: [{ type: "text", text: "expired" }] });

    const result = await root.request("omo-webchat.processes.peek", target);
    expect(result.running).toBe(false);
    expect(result.output).toBe(tail);
    root.shutdown();
    const replacement = fakeSession("root");
    expect((await replacement.request("omo-webchat.processes.peek", target)).output).toBe("");
  });

  test("reads a monitor's final screen after exit until its recent row is evicted", async () => {
    const root = fakeSession("root");
    root.pi.events.emit("terminal_monitor_ended", { id: "bash_8", exitCode: 0 });
    const target = { sessionId: "root", id: "bash_8" };
    const result = await root.request("omo-webchat.processes.peek", target);
    expect(result).toEqual({ id: target.id, running: false, output: "status: running\nlistening on :3000" });
    for (let i = 0; i < 64; i++) {
      root.pi.events.emit("terminal_monitor_ended", { id: `newer_${i}`, exitCode: 0 });
    }
    expect(await root.request("omo-webchat.processes.peek", target)).toEqual({ id: target.id, running: false, output: "" });
  });
});

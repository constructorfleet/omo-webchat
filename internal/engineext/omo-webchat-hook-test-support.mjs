import { expect } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import omoWebchatProcesses from "./omo-webchat-processes.js";

const REGISTRY_KEY = Symbol.for("omo-webchat.processes.registry.v1");

export function fakeSession(sessionId, cwd, runtime = {}) {
  const hooks = new Map();
  const pi = {
    events: { on() {} },
    on(name, handler) { hooks.set(name, handler); },
    rpc: { handle() {}, emit() {} },
    getSubscriptionLimits: () => runtime.subscriptionLimits ?? [],
    setSessionModel: runtime.setSessionModel ?? (async () => false),
    async executeTool() { return { content: [] }; },
  };
  omoWebchatProcesses(pi);
  const context = {
    cwd,
    ...(runtime.ui === undefined ? {} : { ui: runtime.ui, hasUI: true, mode: "rpc" }),
    getModel: () => runtime.model,
    getScopedModels: () => runtime.scopedModels ?? [],
    sessionManager: {
      getSessionId: () => sessionId,
      getHeader: () => runtime.spawnedBy === undefined ? {} : { spawnedBy: runtime.spawnedBy },
    },
  };
  hooks.get("session_start")({ type: "session_start", reason: "startup" }, context);
  return {
    context,
    hook: (name) => hooks.get(name),
  };
}

export async function createProject(options, hookId = "environment-preflight") {
  const cwd = await mkdtemp(join(tmpdir(), "omo-webchat-preflight-"));
  await mkdir(join(cwd, ".senpi"), { recursive: true });
  await writeFile(join(cwd, ".senpi", "hooks.json"), JSON.stringify({
    hooks: {},
    webchat: {
      version: 1,
      enabledHooks: [hookId],
      options: { [hookId]: options },
    },
  }));
  return cwd;
}

export async function runBeforeAgentStart(session, prompt = "begin") {
  const handler = session.hook("before_agent_start");
  expect(handler).toBeDefined();
  if (handler === undefined) throw new Error("Missing OmO before_agent_start handler");
  return handler(
    { type: "before_agent_start", prompt, trigger: "prompt", systemPrompt: "", systemPromptOptions: {} },
    session.context,
  );
}

export function resetRegistry() {
  delete globalThis[REGISTRY_KEY];
}

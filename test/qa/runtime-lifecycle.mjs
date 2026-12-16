import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const { values } = parseArgs({ options: {
  scenario: { type: "string" },
  "base-url": { type: "string" },
  "evidence-dir": { type: "string" },
} });

assert.ok(["cleanup-matrix", "completion-auto-cleanup", "restart-and-reopen", "legacy-and-enrollment"].includes(values.scenario), "unsupported scenario");
assert.ok(values["base-url"] && values["evidence-dir"], "--base-url and --evidence-dir are required");
if (values.scenario === "legacy-and-enrollment") {
  const harness = fileURLToPath(new URL("./runtime-lifecycle-legacy.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [
    harness, "--base-url", values["base-url"], "--evidence-dir", values["evidence-dir"],
  ], { cwd: fileURLToPath(new URL("../..", import.meta.url)), env: process.env, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  assert.equal(result.status, 0, "legacy-and-enrollment real API scenario failed");
  process.stdout.write("PASS legacy-and-enrollment real API scenario\n");
  process.exit(0);
}
const base = new URL(values["base-url"]);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
const evidenceDir = resolve(values["evidence-dir"]);
const boundary = "/projects/omo-webchat/.omo";
const evidenceRel = relative(boundary, evidenceDir);
assert.ok(isAbsolute(evidenceDir) && evidenceRel && !evidenceRel.startsWith("../") && evidenceRel !== "..", "evidence must stay under .omo");
mkdirSync(evidenceDir, { recursive: true });
const runID = randomUUID();

if (values.scenario === "completion-auto-cleanup") {
  const cwd = fileURLToPath(new URL("../..", import.meta.url));
  const required = [
    "TestSessionLifecycleCompletionInvokesRuntimeCallbackButRunDoneDoesNot",
    "TestManagerChatHasActiveWorkIncludesRecoveryAndChildObligations",
    "TestRuntimeCleanup_completion_reclaims_only_clean_generation",
    "TestRuntimeCompletionMatchesExactSessionAndGeneration",
    "TestRuntimeCompletionLifecycleEventAutomaticallyRemovesCleanRuntime",
    "TestRuntimeCleanup_previewInvalidatedBySessionLifecycleSequence",
  ];
  const result = spawnSync("go", [
    "test", "./internal/session", "./internal/api", "-run",
    "^(TestSessionLifecycleCompletionInvokesRuntimeCallbackButRunDoneDoesNot|TestManagerChatHasActiveWorkIncludesRecoveryAndChildObligations|TestRuntimeCleanup_completion_reclaims_only_clean_generation|TestRuntimeCompletionMatchesExactSessionAndGeneration|TestRuntimeCompletionLifecycleEventAutomaticallyRemovesCleanRuntime|TestRuntimeCleanup_previewInvalidatedBySessionLifecycleSequence)$",
    "-count=1", "-v",
  ], {
    cwd,
    env: {
      ...process.env,
      TMPDIR: "/projects/omo-webchat/.omo/t",
      GOCACHE: "/projects/omo-webchat/.omo/cache/go",
      GOMODCACHE: "/projects/omo-webchat/.omo/cache/gomod",
      GOPATH: "/projects/omo-webchat/.omo/cache/gopath",
      HOME: "/projects/omo-webchat/.omo/tmp/issue-140-runtimeqa",
      GOMAXPROCS: "2",
    },
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
  const receipt = { scenario: values.scenario, status: result.status ?? 1, required, stdout: result.stdout, stderr: result.stderr };
  writeFileSync(resolve(evidenceDir, "completion-auto-cleanup.json"), `${JSON.stringify(receipt, null, 2)}\n`);
  if (result.error) throw result.error;
  assert.equal(receipt.status, 0, `${result.stdout}${result.stderr}`);
  assert.ok(required.every(name => result.stdout.includes(`--- PASS: ${name}`)), `required lifecycle test missing PASS: ${required.filter(name => !result.stdout.includes(`--- PASS: ${name}`)).join(", ")}`);
  process.stdout.write("PASS completion-auto-cleanup lifecycle gates\n");
} else {
const password = process.env.WORKSPACE_RUNTIME_QA_PASSWORD;
assert.ok(password, "WORKSPACE_RUNTIME_QA_PASSWORD is required");
const evidence = [];
let cookie;

async function request(path, options = {}) {
  const response = await fetch(new URL(path, base), {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(120_000),
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers,
    },
  });
  const body = await response.text();
  evidence.push({ method: options.method ?? "GET", path, status: response.status, body });
  return { response, body };
}

const login = await request("/api/login", {
  method: "POST",
  body: JSON.stringify({ password }),
});
assert.equal(login.response.status, 200, `login failed: ${login.body}`);
const setCookie = login.response.headers.get("set-cookie");
assert.ok(setCookie, "login response did not set a session cookie");
cookie = setCookie.split(";", 1)[0];

function bounded(promise, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), 120_000);
    }),
  ]).finally(() => clearTimeout(timer));
}

function awaitChatReady(socket, workspaceID, chatID, handshake) {
  return bounded(new Promise((resolve, reject) => {
    let helloSent = false;
    const cleanup = () => {
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("error", onError);
    };
    const onError = () => {
      cleanup();
      reject(new Error("WebSocket failed while opening the chat"));
    };
    const onMessage = event => {
      let frame;
      try {
        frame = JSON.parse(event.data);
      } catch (error) {
        cleanup();
        reject(error);
        return;
      }
      evidence.push({ surface: "ws", frame });
      if (frame.type === "hello" && handshake && !helloSent) {
        helloSent = true;
        socket.send(JSON.stringify({ type: "hello", version: 4 }));
        socket.send(JSON.stringify({ type: "chat.create", wsId: workspaceID, chatId: chatID }));
      } else if (frame.type === "ready") {
        cleanup();
        resolve(frame);
      } else if (frame.type === "error") {
        cleanup();
        reject(new Error(`chat open failed: ${JSON.stringify(frame)}`));
      }
    };
    socket.addEventListener("message", onMessage);
    socket.addEventListener("error", onError, { once: true });
    if (!handshake) socket.send(JSON.stringify({ type: "chat.create", wsId: workspaceID, chatId: chatID }));
  }), `chat ${chatID} open`);
}

function closeChat(socket, chatID) {
  return bounded(new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("error", onError);
    };
    const onError = () => {
      cleanup();
      reject(new Error(`WebSocket failed while closing chat ${chatID}`));
    };
    const onMessage = event => {
      let frame;
      try {
        frame = JSON.parse(event.data);
      } catch (error) {
        cleanup();
        reject(error);
        return;
      }
      evidence.push({ surface: "ws", frame });
      if (frame.type === "pong") {
        cleanup();
        resolve();
      } else if (frame.type === "error") {
        cleanup();
        reject(new Error(`chat close failed: ${JSON.stringify(frame)}`));
      }
    };
    socket.addEventListener("message", onMessage);
    socket.addEventListener("error", onError, { once: true });
    socket.send(JSON.stringify({ type: "chat.close", sessionId: chatID }));
    socket.send(JSON.stringify({ type: "ping" }));
  }), `chat ${chatID} close barrier`);
}

async function workspaceChat(workspaceID, chatID) {
  const result = await request("/api/workspaces");
  assert.equal(result.response.status, 200, `workspace listing failed: ${result.body}`);
  const workspace = JSON.parse(result.body).find(item => item.id === workspaceID);
  const chat = workspace?.chats?.find(item => item.id === chatID);
  assert.ok(chat, `chat ${chatID} disappeared from workspace listing: ${result.body}`);
  return chat;
}

async function sessionIdentity(workspaceID, chatID) {
  const result = await request(`/api/workspaces/${encodeURIComponent(workspaceID)}/sessions`);
  assert.equal(result.response.status, 200, `session listing failed: ${result.body}`);
  const item = JSON.parse(result.body).items.find(candidate => candidate.id === chatID);
  assert.ok(item?.durableSessionID, `chat ${chatID} lacks a durable session identity: ${result.body}`);
  return item;
}

async function cleanupWithCurrentPreview(chatID, generation, revision, discard) {
  let result = await request(`/api/runtime/retained/${encodeURIComponent(chatID)}/cleanup`, {
    method: "POST",
    body: JSON.stringify({ revision, discard }),
  });
  if (result.response.status !== 409) return { ...result, refreshed: false };
  const inventory = await request("/api/runtime/retained");
  assert.equal(inventory.response.status, 200, `cleanup refresh failed: ${inventory.body}`);
  const current = JSON.parse(inventory.body).items.find(candidate =>
    candidate.record.profile.chatId === chatID && candidate.record.profile.generation === generation);
  assert.ok(current?.cleanupSafe && current.revision !== revision, `stale cleanup did not produce a changed safe preview: ${inventory.body}`);
  result = await request(`/api/runtime/retained/${encodeURIComponent(chatID)}/cleanup`, {
    method: "POST",
    body: JSON.stringify({ revision: current.revision, discard }),
  });
  return { ...result, refreshed: true, refreshedRevision: current.revision };
}

let workspace;
let chat;
let artifactRoot;
let runtimeCleaned = false;
let failure;
const cleanup = [];
let resume = {};
let socket;
try {
  const workspaceResult = await request("/api/workspaces", {
    method: "POST",
    body: JSON.stringify({ name: `Issue 140 cleanup ${runID}`, path: `cleanup-${runID}` }),
  });
  assert.equal(workspaceResult.response.status, 201, `QA workspace creation failed: ${workspaceResult.body}`);
  workspace = JSON.parse(workspaceResult.body);
  const workspaceRel = relative(boundary, resolve(workspace.path));
  assert.ok(workspace.id && workspaceRel && !workspaceRel.startsWith("../") && workspaceRel !== "..", `workspace path outside .omo: ${workspace.path}`);
  mkdirSync(workspace.path, { recursive: true });

  const created = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/chats`, {
    method: "POST",
    body: JSON.stringify({ provider: "omo", mode: "isolated" }),
  });
  assert.equal(created.response.status, 201, `isolated chat creation failed: ${created.body}`);
  chat = JSON.parse(created.body);
  assert.ok(chat.id && chat.cwd, `chat response lacks runtime identity: ${created.body}`);
  const cwdRel = relative(boundary, resolve(chat.cwd));
  assert.ok(cwdRel && !cwdRel.startsWith("../") && cwdRel !== "..", `chat CWD outside .omo: ${chat.cwd}`);

  const inventory = await request("/api/runtime/retained");
  assert.equal(inventory.response.status, 200, `inventory failed: ${inventory.body}`);
  const items = JSON.parse(inventory.body).items;
  const item = items.find(candidate => candidate.record.profile.chatId === chat.id);
  assert.ok(item, `created chat is absent from retained-work inventory: ${inventory.body}`);
  assert.equal(item.eligible, true, `new clean generation is not eligible: ${JSON.stringify(item)}`);
  artifactRoot = item.record.profile.artifactRoot;

  if (values.scenario === "restart-and-reopen") {
    const firstGeneration = item.record.profile.generation;
    const firstCwd = chat.cwd;
    socket = new WebSocket(new URL("/api/v2/ws", base).toString().replace("http:", "ws:"), { headers: { cookie } });
    const connected = once(socket, "open");
    const firstReady = awaitChatReady(socket, workspace.id, chat.id, true);
    await bounded(connected, "WebSocket connection");
    await firstReady;
    const firstChat = await workspaceChat(workspace.id, chat.id);
    const firstSession = await sessionIdentity(workspace.id, chat.id);
    assert.equal(firstChat.cwd, firstCwd, "first open changed the initial runtime CWD");
    assert.ok(firstChat.piSessionId, "first open did not persist a native session path");
    await closeChat(socket, chat.id);

    const beforeRetirement = await request("/api/runtime/retained");
    assert.equal(beforeRetirement.response.status, 200, `pre-retirement inventory failed: ${beforeRetirement.body}`);
    const firstItem = JSON.parse(beforeRetirement.body).items.find(candidate =>
      candidate.record.profile.chatId === chat.id && candidate.record.profile.generation === firstGeneration);
    assert.ok(firstItem?.cleanupSafe, `opened generation is not clean: ${beforeRetirement.body}`);
    const retired = await cleanupWithCurrentPreview(chat.id, firstGeneration, firstItem.revision, true);
    assert.equal(retired.response.status, 204, `first generation cleanup failed: ${retired.body}`);
    resume.firstPreviewRefreshed = retired.refreshed;
    for (const path of [firstCwd, artifactRoot, `${artifactRoot}/repo.git`]) {
      assert.throws(() => lstatSync(path), { code: "ENOENT" }, `retirement left ${path}`);
    }

    await awaitChatReady(socket, workspace.id, chat.id, false);
    const secondChat = await workspaceChat(workspace.id, chat.id);
    const secondSession = await sessionIdentity(workspace.id, chat.id);
    const afterReopen = await request("/api/runtime/retained");
    assert.equal(afterReopen.response.status, 200, `post-reopen inventory failed: ${afterReopen.body}`);
    const secondItem = JSON.parse(afterReopen.body).items.find(candidate =>
      candidate.record.profile.chatId === chat.id && !candidate.retired);
    assert.ok(secondItem, `reopened chat has no active generation: ${afterReopen.body}`);
    const secondCwd = secondChat.cwd;
    artifactRoot = secondItem.record.profile.artifactRoot;
    assert.notEqual(secondItem.record.profile.generation, firstGeneration, "reopen reused the disposed generation");
    assert.notEqual(secondCwd, firstCwd, "reopen kept the disposed CWD");
    assert.equal(secondSession.durableSessionID, firstSession.durableSessionID, "reopen changed durable conversation identity");
    assert.equal(secondChat.piSessionId, firstChat.piSessionId, "reopen changed the native history path");
    assert.ok(relative(boundary, resolve(secondCwd)) && !relative(boundary, resolve(secondCwd)).startsWith("../"), `reopened CWD escaped .omo: ${secondCwd}`);
    assert.doesNotThrow(() => lstatSync(secondCwd), "reopened worktree is absent");

    await closeChat(socket, chat.id);
    const beforeFinalCleanup = await request("/api/runtime/retained");
    assert.equal(beforeFinalCleanup.response.status, 200, `final inventory failed: ${beforeFinalCleanup.body}`);
    const finalItem = JSON.parse(beforeFinalCleanup.body).items.find(candidate =>
      candidate.record.profile.chatId === chat.id && !candidate.retired);
    assert.ok(finalItem?.cleanupSafe, `reopened generation is not clean: ${beforeFinalCleanup.body}`);
    const finalCleanup = await cleanupWithCurrentPreview(chat.id, secondItem.record.profile.generation, finalItem.revision, true);
    assert.equal(finalCleanup.response.status, 204, `reopened generation cleanup failed: ${finalCleanup.body}`);
    assert.throws(() => lstatSync(secondCwd), { code: "ENOENT" }, "final cleanup left the reopened worktree");
    runtimeCleaned = true;
    resume = {
      chatID: chat.id,
      firstGeneration,
      secondGeneration: secondItem.record.profile.generation,
      firstCwd,
      secondCwd,
      durableSessionID: secondSession.durableSessionID,
      historyPath: secondChat.piSessionId,
    };
  } else {
  const touch = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/chats/${encodeURIComponent(chat.id)}/touch`, {
    method: "POST",
  });
  assert.equal(touch.response.status, 200, `chat binding update failed: ${touch.body}`);

  const stale = await request(`/api/runtime/retained/${encodeURIComponent(chat.id)}/cleanup`, {
    method: "POST",
    body: JSON.stringify({ revision: item.revision }),
  });
  assert.equal(stale.response.status, 409, `stale preview was not rejected: ${stale.body}`);

  const refreshed = await request("/api/runtime/retained");
  assert.equal(refreshed.response.status, 200, `refreshed inventory failed: ${refreshed.body}`);
  const current = JSON.parse(refreshed.body).items.find(candidate => candidate.record.profile.chatId === chat.id);
  assert.ok(current?.eligible, `changed chat binding did not produce a clean refreshed preview: ${refreshed.body}`);

  const cleaned = await request(`/api/runtime/retained/${encodeURIComponent(chat.id)}/cleanup`, {
    method: "POST",
    body: JSON.stringify({ revision: current.revision }),
  });
  assert.equal(cleaned.response.status, 204, `clean baseline was not removed: ${cleaned.body}`);
  for (const path of [chat.cwd, artifactRoot, `${artifactRoot}/repo.git`]) {
    assert.throws(() => lstatSync(path), { code: "ENOENT" }, `cleanup left filesystem artifact ${path}`);
  }

  const after = await request("/api/runtime/retained");
  assert.equal(after.response.status, 200, `post-cleanup inventory failed: ${after.body}`);
  assert.ok(!JSON.parse(after.body).items.some(candidate => candidate.record.profile.chatId === chat.id), "cleaned runtime remains registered");
  runtimeCleaned = true;
  }
} catch (error) {
  failure = error;
} finally {
  if (socket && socket.readyState !== WebSocket.CLOSED) {
    try {
      if (socket.readyState === WebSocket.OPEN && chat !== undefined) await closeChat(socket, chat.id);
    } catch (error) {
      cleanup.push({ action: "websocket-detach", error: String(error) });
    }
    try {
      const closed = once(socket, "close");
      socket.close();
      await bounded(closed, "WebSocket shutdown");
    } catch (error) {
      cleanup.push({ action: "websocket-close", error: String(error) });
    }
  }
  if (workspace !== undefined && cookie !== undefined) {
    if (chat === undefined) runtimeCleaned = true;
    if (chat !== undefined && !runtimeCleaned) {
      try {
        const inventory = await request("/api/runtime/retained");
        const item = JSON.parse(inventory.body).items.find(candidate => candidate.record.profile.chatId === chat.id);
        if (item === undefined) {
          const missing = path => {
            try {
              lstatSync(path);
              return false;
            } catch (error) {
              return error && typeof error === "object" && "code" in error && error.code === "ENOENT";
            }
          };
          runtimeCleaned = artifactRoot !== undefined
            && [chat.cwd, artifactRoot, `${artifactRoot}/repo.git`].every(missing);
        } else if (item.cleanupSafe && !item.active) {
          const removed = await request(`/api/runtime/retained/${encodeURIComponent(chat.id)}/cleanup`, {
            method: "POST",
            body: JSON.stringify({ revision: item.revision }),
          });
          runtimeCleaned = removed.response.status === 204;
        }
      } catch (error) {
        cleanup.push({ error: String(error), retained: true });
      }
    }
    if (runtimeCleaned) {
      if (chat !== undefined) {
        const removed = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/chats/${encodeURIComponent(chat.id)}`, { method: "DELETE" });
        cleanup.push({ action: "delete-chat", status: removed.response.status });
      }
      const removedWorkspace = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}`, { method: "DELETE" });
      cleanup.push({ action: "delete-workspace", status: removedWorkspace.response.status });
      const rel = relative(boundary, resolve(workspace.path));
      if (rel && !rel.startsWith("../") && rel !== "..") rmSync(workspace.path, { recursive: true, force: true });
    } else {
      cleanup.push({ action: "preserve-runtime-fixture", workspaceID: workspace.id, chatID: chat?.id, reason: "cleanup was not proven safe" });
    }
  }
  const evidenceName = values.scenario === "restart-and-reopen" ? `restart-and-reopen-${runID}.json` : "cleanup-matrix.json";
  writeFileSync(resolve(evidenceDir, evidenceName), `${JSON.stringify({
    scenario: values.scenario, workspace, chatID: chat?.id, cwd: chat?.cwd, runtimeCleaned, resume, results: evidence, cleanup,
    failure: failure === undefined ? undefined : String(failure),
  }, null, 2)}\n`);
}
if (failure !== undefined) throw failure;
process.stdout.write(`PASS ${values.scenario} chat=${chat?.id}\n`);
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: {
  "base-url": { type: "string" },
  "evidence-dir": { type: "string" },
} });
assert.ok(values["base-url"] && values["evidence-dir"], "--base-url and --evidence-dir are required");
const base = new URL(values["base-url"]);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
const boundary = "/projects/omo-webchat/.omo";
const evidenceDir = resolve(values["evidence-dir"]);
const evidenceRel = relative(boundary, evidenceDir);
assert.ok(evidenceRel && evidenceRel !== ".." && !evidenceRel.startsWith("../"), "evidence must stay under .omo");
const agentDir = resolve(process.env.OMO_CODING_AGENT_DIR ?? "");
const agentRel = relative(boundary, agentDir);
assert.ok(process.env.OMO_CODING_AGENT_DIR && agentRel && agentRel !== ".." && !agentRel.startsWith("../"), "OMO_CODING_AGENT_DIR must stay under .omo");
const agentInfo = lstatSync(agentDir);
assert.ok(agentInfo.isDirectory() && !agentInfo.isSymbolicLink(), "OMO_CODING_AGENT_DIR must be a real directory");
contained(realpathSync(agentDir), "resolved agent directory");
const sessionsDir = resolve(agentDir, "sessions");
if (!existsSync(sessionsDir)) mkdirSync(sessionsDir, { mode: 0o700 });
const sessionsInfo = lstatSync(sessionsDir);
assert.ok(sessionsInfo.isDirectory() && !sessionsInfo.isSymbolicLink(), "agent sessions path must be a real directory");
contained(realpathSync(sessionsDir), "resolved sessions directory");
const qaRoot = resolve("/projects/omo-webchat/.omo/wt/issue-140-impl/.omo/tmp/issue-140/qa14/root");
const password = process.env.WORKSPACE_RUNTIME_QA_PASSWORD;
assert.ok(password, "WORKSPACE_RUNTIME_QA_PASSWORD is required");
mkdirSync(evidenceDir, { recursive: true });

const runID = randomUUID();
const actions = [];
const cleanup = [];
let cookie;
let workspace;
let privateChat;
let sharedChat;
let privateSource;
let sharedSource;
let privateHistory;
let runtimeCleaned = false;
let failure;
let retainedPriorFixtures = [];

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
  actions.push({ method: options.method ?? "GET", path, status: response.status, body });
  return { response, body };
}

function contained(path, label) {
  const rel = relative(boundary, resolve(path));
  assert.ok(rel && rel !== ".." && !rel.startsWith("../"), `${label} escaped .omo: ${path}`);
}

function sessionDirName(cwd) {
  const cleaned = resolve(cwd).replace(/^[/\\]/, "").replace(/[\\/:]/g, "-");
  return `--${cleaned}--`;
}

function writeLegacySession(cwd, id, name, prompt) {
  const dir = resolve(agentDir, "sessions", sessionDirName(cwd));
  contained(dir, "legacy session directory");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dirInfo = lstatSync(dir);
  assert.ok(dirInfo.isDirectory() && !dirInfo.isSymbolicLink(), "legacy session directory must be a real directory");
  contained(realpathSync(dir), "resolved legacy session directory");
  const path = resolve(dir, `${id}.jsonl`);
  const records = [
    { type: "session", id, version: 3, timestamp: "2026-09-02T00:00:00Z", cwd },
    { type: "session_info", id: `info-${id}`, parentId: null, name, cwd: "/private/path", taskHandle: "private-task-handle" },
    { type: "message", id: `user-${id}`, parentId: null, message: { role: "user", content: [{ type: "text", text: prompt }] } },
    { type: "message", id: `assistant-${id}`, parentId: `user-${id}`, message: { role: "assistant", content: [{ type: "text", text: "Earlier assistant reply" }] } },
  ];
  const bytes = Buffer.from(`${records.map(record => JSON.stringify(record)).join("\n")}\n`);
  writeFileSync(path, bytes, { mode: 0o600, flag: "wx" });
  return { path, bytes };
}

async function inventory() {
  const result = await request("/api/runtime/retained");
  assert.equal(result.response.status, 200, `retained inventory failed: ${result.body}`);
  return JSON.parse(result.body).items;
}

function bounded(promise, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), 120_000);
    }),
  ]).finally(() => clearTimeout(timer));
}

function awaitChatReady(socket, workspaceID, chatID) {
  return bounded(new Promise((resolve, reject) => {
    let helloSent = false;
    const cleanup = () => {
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("error", onError);
    };
    const onError = () => {
      cleanup();
      reject(new Error("WebSocket failed while opening a continued legacy session"));
    };
    const onMessage = event => {
      try {
        const frame = JSON.parse(event.data);
        actions.push({ surface: "ws", frame });
        if (frame.type === "hello" && !helloSent) {
          helloSent = true;
          socket.send(JSON.stringify({ type: "hello", version: 4 }));
          socket.send(JSON.stringify({ type: "chat.create", wsId: workspaceID, chatId: chatID }));
        } else if (frame.type === "ready") {
          cleanup();
          resolve(frame);
        } else if (frame.type === "error") {
          cleanup();
          reject(new Error(`continued legacy chat open failed: ${JSON.stringify(frame)}`));
        }
      } catch (error) {
        cleanup();
        reject(error);
      }
    };
    socket.addEventListener("message", onMessage);
    socket.addEventListener("error", onError, { once: true });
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
      try { frame = JSON.parse(event.data); } catch (error) {
        cleanup();
        reject(error);
        return;
      }
      actions.push({ surface: "ws", frame });
      if (frame.type === "pong") {
        cleanup();
        resolve();
      } else if (frame.type === "error") {
        cleanup();
        reject(new Error(`continued legacy chat close failed: ${JSON.stringify(frame)}`));
      }
    };
    socket.addEventListener("message", onMessage);
    socket.addEventListener("error", onError, { once: true });
    socket.send(JSON.stringify({ type: "chat.close", sessionId: chatID }));
    socket.send(JSON.stringify({ type: "ping" }));
  }), `chat ${chatID} close`);
}

async function openAndCloseChat(workspaceID, chatID) {
  const socket = new WebSocket(new URL("/api/v2/ws", base).toString().replace("http:", "ws:"), { headers: { cookie } });
  try {
    const connected = once(socket, "open");
    const ready = awaitChatReady(socket, workspaceID, chatID);
    await bounded(connected, "WebSocket connection");
    await ready;
    await closeChat(socket, chatID);
  } finally {
    if (socket.readyState !== WebSocket.CLOSED) {
      const closed = once(socket, "close");
      socket.close();
      await bounded(closed, "WebSocket shutdown");
    }
  }
}

function repairPriorPrivateFixture(chat) {
  if (chat.name !== "Legacy private candidate" || typeof chat.piSessionId !== "string") return;
  const ownedDir = resolve(agentDir, "sessions", "webchat-private", "local", chat.id);
  const file = resolve(chat.piSessionId);
  const rel = relative(ownedDir, file);
  assert.ok(rel && rel !== ".." && !rel.startsWith("../"), "prior private transcript is outside its QA-owned session directory");
  const info = lstatSync(file);
  assert.ok(info.isFile() && !info.isSymbolicLink(), "prior private transcript is not a regular file");
  contained(realpathSync(file), "resolved prior private transcript");
  const lines = readFileSync(file, "utf8").split("\n");
  let changed = false;
  const repaired = lines.map(line => {
    if (line === "") return line;
    const entry = JSON.parse(line);
    if (entry.type === "message" && typeof entry.message?.content === "string") {
      entry.message.content = [{ type: "text", text: entry.message.content }];
      changed = true;
    }
    return JSON.stringify(entry);
  });
  if (changed) {
    writeFileSync(file, repaired.join("\n"), { mode: 0o600 });
    actions.push({ surface: "qa-fixture-repair", chatID: chat.id, reason: "previous QA attempt wrote string-valued content rejected by the native engine" });
  }
}

async function cleanupPriorFixtures() {
  const result = await request("/api/workspaces");
  assert.equal(result.response.status, 200, `prior QA workspace listing failed: ${result.body}`);
  const prior = JSON.parse(result.body).filter(workspace => {
    const rel = relative(qaRoot, resolve(workspace.path));
    return workspace.name.startsWith("Issue 140 legacy ") && rel && rel !== ".." && !rel.startsWith("../");
  });
  retainedPriorFixtures = prior.map(workspace => ({
    workspaceID: workspace.id,
    workspacePath: workspace.path,
    chatIDs: (workspace.chats ?? []).map(chat => chat.id),
  }));
  for (const workspace of prior) {
    let items = await inventory();
    for (const chat of workspace.chats ?? []) {
      let item = items.find(candidate => candidate.record.profile.chatId === chat.id && !candidate.retired);
      if (item !== undefined) {
        repairPriorPrivateFixture(chat);
        await openAndCloseChat(workspace.id, chat.id);
        items = await inventory();
        item = items.find(candidate => candidate.record.profile.chatId === chat.id && !candidate.retired);
        assert.ok(item?.cleanupSafe && item.livenessKnown, `prior QA generation is not safely cleanable: ${JSON.stringify(item)}`);
        const removed = await request(`/api/runtime/retained/${encodeURIComponent(chat.id)}/cleanup`, {
          method: "POST",
          body: JSON.stringify({ revision: item.revision, discard: true }),
        });
        assert.equal(removed.response.status, 204, `prior QA runtime cleanup failed: ${removed.body}`);
      }
      const removedChat = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/chats/${encodeURIComponent(chat.id)}`, { method: "DELETE" });
      assert.ok(removedChat.response.status === 204 || removedChat.response.status === 404, `prior QA chat cleanup failed: ${removedChat.body}`);
      if (typeof chat.piSessionId === "string" && chat.piSessionId !== "") {
        const sessionRel = relative(agentDir, resolve(chat.piSessionId));
        if (sessionRel && sessionRel !== ".." && !sessionRel.startsWith("../") && existsSync(chat.piSessionId)) {
          rmSync(chat.piSessionId);
          try { rmdirSync(dirname(chat.piSessionId)); } catch (error) {
            if (!error || typeof error !== "object" || !("code" in error) || !["ENOTEMPTY", "ENOENT"].includes(error.code)) throw error;
          }
        }
      }
    }
    const removedWorkspace = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}`, { method: "DELETE" });
    assert.ok(removedWorkspace.response.status === 204 || removedWorkspace.response.status === 404, `prior QA workspace cleanup failed: ${removedWorkspace.body}`);
    rmSync(workspace.path, { recursive: true, force: true });
    try { rmdirSync(resolve(agentDir, "sessions", sessionDirName(workspace.path))); } catch (error) {
      if (!error || typeof error !== "object" || !("code" in error) || !["ENOTEMPTY", "ENOENT"].includes(error.code)) throw error;
    }
    retainedPriorFixtures = retainedPriorFixtures.filter(fixture => fixture.workspaceID !== workspace.id);
  }
}

try {
  const login = await request("/api/login", { method: "POST", body: JSON.stringify({ password }) });
  assert.equal(login.response.status, 200, `login failed: ${login.body}`);
  const setCookie = login.response.headers.get("set-cookie");
  assert.ok(setCookie, "login did not set a session cookie");
  cookie = setCookie.split(";", 1)[0];
  await cleanupPriorFixtures();

  const created = await request("/api/workspaces", {
    method: "POST",
    body: JSON.stringify({ name: `Issue 140 legacy ${runID}`, path: `legacy-${runID}` }),
  });
  assert.equal(created.response.status, 201, `workspace creation failed: ${created.body}`);
  workspace = JSON.parse(created.body);
  contained(workspace.path, "workspace");
  mkdirSync(workspace.path, { recursive: true });

  const privateID = `durable-private-${runID}`;
  const sharedID = `durable-shared-${runID}`;
  const privateFixture = writeLegacySession(workspace.path, privateID, "Legacy private candidate", "Original private conversation");
  const sharedFixture = writeLegacySession(workspace.path, sharedID, "Legacy shared candidate", "Original shared conversation");
  privateSource = privateFixture.path;
  sharedSource = sharedFixture.path;

  const refusedEnrollment = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/chats`, {
    method: "POST",
    body: JSON.stringify({ name: "Implicit legacy resume", provider: "omo", resumeIdentity: privateSource }),
  });
  assert.equal(refusedEnrollment.response.status, 400, `legacy chat creation bypassed explicit continuation: ${refusedEnrollment.body}`);

  const catalog = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/sessions/legacy`);
  assert.equal(catalog.response.status, 200, `legacy catalog failed: ${catalog.body}`);
  const candidates = JSON.parse(catalog.body).items;
  assert.deepEqual(candidates.map(item => item.id).sort(), [privateID, sharedID].sort());
  assert.ok(!catalog.body.includes(agentDir) && !catalog.body.includes(privateSource) && !catalog.body.includes(sharedSource), "legacy catalog exposed filesystem paths");

  const privateResult = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/sessions/adopt`, {
    method: "POST",
    body: JSON.stringify({ id: privateID, name: "Legacy private candidate", mode: "isolated" }),
  });
  assert.equal(privateResult.response.status, 201, `private continuation failed: ${privateResult.body}`);
  privateChat = JSON.parse(privateResult.body);
  assert.equal(privateChat.mode, "isolated");
  assert.notEqual(privateChat.piSessionId, privateSource);
  assert.ok(privateChat.piSessionId.startsWith(`${agentDir}/sessions/webchat-private/`), "private history was copied outside the managed private session directory");
  contained(privateChat.cwd, "private runtime CWD");
  privateHistory = privateChat.piSessionId;
  assert.deepEqual(readFileSync(privateHistory), privateFixture.bytes, "private continuation changed transcript bytes");
  assert.deepEqual(readFileSync(privateSource), privateFixture.bytes, "private continuation changed the original transcript");
  await openAndCloseChat(workspace.id, privateChat.id);
  assert.deepEqual(readFileSync(privateSource), privateFixture.bytes, "private execution changed the original transcript");

  const sharedResult = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/sessions/open`, {
    method: "POST",
    body: JSON.stringify({ id: sharedID, name: "Legacy shared candidate", mode: "shared" }),
  });
  assert.equal(sharedResult.response.status, 201, `shared continuation failed: ${sharedResult.body}`);
  sharedChat = JSON.parse(sharedResult.body);
  assert.equal(sharedChat.mode, "shared");
  assert.equal(sharedChat.piSessionId, sharedSource, "shared continuation changed the original transcript identity");
  assert.equal(sharedChat.cwd, workspace.path, "shared continuation changed the shared workspace CWD");
  assert.deepEqual(readFileSync(sharedSource), sharedFixture.bytes, "shared continuation changed the original transcript");
  await openAndCloseChat(workspace.id, sharedChat.id);
  assert.deepEqual(readFileSync(sharedSource), sharedFixture.bytes, "shared execution changed the original transcript");

  const boundCatalog = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/sessions/legacy`);
  assert.equal(boundCatalog.response.status, 200, `post-continuation catalog failed: ${boundCatalog.body}`);
  assert.deepEqual(JSON.parse(boundCatalog.body).items, [], "continued sessions remained unbound legacy candidates");
} catch (error) {
  failure = error;
} finally {
  const retainedChatIDs = new Set();
  const deletedChatIDs = new Set();
  if (workspace !== undefined && cookie !== undefined) {
    try {
      const items = await inventory();
      const chats = [privateChat, sharedChat].filter(Boolean);
      for (const chat of chats) {
        const chatID = chat.id;
        const item = items.find(candidate => candidate.record.profile.chatId === chatID && !candidate.retired);
        if (item === undefined) continue;
        if (!item.cleanupSafe || !item.livenessKnown) {
          cleanup.push({ action: "preserve-runtime", chatID, cleanupSafe: item.cleanupSafe, active: item.active, livenessKnown: item.livenessKnown });
          retainedChatIDs.add(chatID);
          continue;
        }
        const removed = await request(`/api/runtime/retained/${encodeURIComponent(chatID)}/cleanup`, {
          method: "POST",
          body: JSON.stringify({ revision: item.revision, discard: true }),
        });
        cleanup.push({ action: "cleanup-runtime", chatID, status: removed.response.status });
      }
      const remaining = await inventory();
      for (const chat of chats) {
        if (remaining.some(item => item.record.profile.chatId === chat.id && !item.retired)) {
          retainedChatIDs.add(chat.id);
          continue;
        }
        const removed = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}/chats/${encodeURIComponent(chat.id)}`, { method: "DELETE" });
        cleanup.push({ action: "delete-chat", chatID: chat.id, status: removed.response.status });
        if (removed.response.status === 204 || removed.response.status === 404) {
          deletedChatIDs.add(chat.id);
        } else {
          retainedChatIDs.add(chat.id);
        }
      }
      const disposableFiles = [
        privateSource,
        ...(sharedChat === undefined || deletedChatIDs.has(sharedChat.id) ? [sharedSource] : []),
        ...(deletedChatIDs.has(privateChat?.id) ? [privateHistory] : []),
      ].filter(Boolean);
      for (const path of disposableFiles) {
        contained(path, "fixture history");
        if (existsSync(path)) rmSync(path);
      }
      if (privateHistory && deletedChatIDs.has(privateChat?.id)) {
        try { rmdirSync(dirname(privateHistory)); } catch (error) {
          if (!error || typeof error !== "object" || !("code" in error) || !["ENOTEMPTY", "ENOENT"].includes(error.code)) cleanup.push({ action: "remove-private-session-dir", error: String(error) });
        }
      }
      try { rmdirSync(resolve(agentDir, "sessions", sessionDirName(workspace.path))); } catch (error) {
        if (!error || typeof error !== "object" || !("code" in error) || !["ENOTEMPTY", "ENOENT"].includes(error.code)) cleanup.push({ action: "remove-session-fixture-dir", error: String(error) });
      }
      if (retainedChatIDs.size === 0 && deletedChatIDs.size === chats.length) {
        const removedWorkspace = await request(`/api/workspaces/${encodeURIComponent(workspace.id)}`, { method: "DELETE" });
        cleanup.push({ action: "delete-workspace", status: removedWorkspace.response.status });
        if (removedWorkspace.response.status === 204 || removedWorkspace.response.status === 404) {
          const rel = relative(boundary, resolve(workspace.path));
          if (rel && rel !== ".." && !rel.startsWith("../")) rmSync(workspace.path, { recursive: true, force: true });
          runtimeCleaned = true;
        }
      } else {
        cleanup.push({ action: "preserve-workspace-for-retained-runtime", retainedChatIDs: [...retainedChatIDs] });
      }
    } catch (error) {
      cleanup.push({ action: "teardown-failed", error: String(error) });
    }
  } else if (workspace === undefined) {
    runtimeCleaned = retainedPriorFixtures.length === 0;
    for (const fixture of retainedPriorFixtures) cleanup.push({ action: "preserve-prior-QA-fixture", ...fixture });
  } else {
    cleanup.push({ action: "preserve-workspace", workspaceID: workspace.id, reason: "session cookie unavailable for API cleanup" });
  }
  writeFileSync(resolve(evidenceDir, "legacy-and-enrollment.json"), `${JSON.stringify({
    scenario: "legacy-and-enrollment",
    workspace,
    privateChatID: privateChat?.id,
    sharedChatID: sharedChat?.id,
    privateSource,
    sharedSource,
    runtimeCleaned,
    retainedPriorFixtures,
    actions,
    cleanup,
    failure: failure === undefined ? undefined : String(failure),
  }, null, 2)}\n`);
}

if (failure !== undefined) throw failure;
assert.equal(runtimeCleaned, true, "QA runtime fixtures were not safely cleaned");
process.stdout.write(`PASS legacy-and-enrollment workspace=${workspace.id}\n`);

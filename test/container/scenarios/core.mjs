import { expect } from "bun:test";
import {
  ChatSocket,
  assertChatToolResult,
  createChat,
  waitForProject,
} from "../client.mjs";
import { person, refreshSessions, rootExec } from "../fixture.mjs";
import { queueModelScript } from "../runtime.mjs";

export async function authMethods(fixture) {
  const { response, payload } = await fixture.suite.webchat.json("/api/auth/methods");
  expect(response.status).toBe(200);
  expect(payload.oidc).toBe(true);
}

export async function accountsAndRestart(fixture) {
  const a = person(fixture, "A");
  const b = person(fixture, "B");
  const c = person(fixture, "C");
  const ownA = await a.client.json("/api/workspaces");
  const ownB = await b.client.json("/api/workspaces");
  const ownC = await c.client.json("/api/workspaces");
  expect(ownA.payload.find((row) => row.id === fixture.pa.id)?.role).toBe("owner");
  expect(ownB.payload.find((row) => row.id === fixture.pb.id)?.role).toBe("owner");
  expect(ownC.payload.find((row) => row.id === fixture.pc.id)?.role).toBe("owner");
  expect(ownA.payload.some((row) => row.id === fixture.pb.id)).toBe(false);
  expect(ownB.payload.some((row) => row.id === fixture.pa.id)).toBe(false);
  expect(ownA.payload.some((row) => row.id === fixture.pc.id)).toBe(false);
  expect(ownB.payload.some((row) => row.id === fixture.pc.id)).toBe(false);
  expect(ownC.payload.some((row) => row.id === fixture.pa.id)).toBe(false);
  expect(ownC.payload.some((row) => row.id === fixture.pb.id)).toBe(false);
  const projectRootListing = await userExec(fixture, a, "ls -A /projects");
  expect(projectRootListing.exitCode).not.toBe(0);
  expect(projectRootListing.stderr).toContain("Permission denied");

  const users = [a, b, c];
  const before = await Promise.all(users.map(async (user) => {
    const account = await fixture.suite.exec("getent", "passwd", user.account);
    expect(account.exitCode).toBe(0);
    const uid = Number(account.stdout.split(":")[2]);
    expect(uid).toBeGreaterThanOrEqual(20000);
    expect(uid).toBeLessThanOrEqual(59999);
    return uid;
  }));
  expect(new Set(before).size).toBe(3);

  const file = `${fixture.pa.path}/uid-persisted.txt`;
  const write = await userExec(fixture, a, `printf row37-acl-check > '${file}'`);
  expect(write.exitCode).toBe(0);
  const restart = await fixture.suite.compose(["restart", "webchat"]);
  expect(restart.exitCode).toBe(0);
  const healthy = await fixture.suite.compose(["up", "--wait", "--wait-timeout", "120"]);
  expect(healthy.exitCode).toBe(0);
  await refreshSessions(fixture);

  const after = await Promise.all(users.map(async (user) => {
    const account = await fixture.suite.exec("getent", "passwd", user.account);
    expect(account.exitCode).toBe(0);
    return Number(account.stdout.split(":")[2]);
  }));
  expect(after).toEqual(before);
  await waitForProject(fixture.suite, a.client, fixture.pa.id, "ready");
  await waitForProject(fixture.suite, b.client, fixture.pb.id, "ready");
  await waitForProject(fixture.suite, c.client, fixture.pc.id, "ready");
  const denied = await userExec(fixture, b, `cat '${file}'`);
  expect(denied.exitCode).not.toBe(0);
}

export async function projectFileIsolation(fixture) {
  const a = person(fixture, "A");
  const b = person(fixture, "B");
  const secret = "row37-private-project-payload";
  const file = `${fixture.pa.path}/secret.txt`;
  fixture.secretFile = file;
  fixture.secret = secret;
  const write = await userExec(fixture, a, `printf '${secret}' > '${file}'`);
  expect(write.exitCode).toBe(0);

  const projectAChat = await createChat(a.client, fixture.pa.id, "owner ACL probe");
  const projectBChat = await createChat(b.client, fixture.pb.id, "follower ACL probe");
  expect(projectAChat.engineOwner).toBe(a.userId);
  expect(projectBChat.engineOwner).toBe(b.userId);
  const persistedWorkspace = await a.client.json("/api/workspaces");
  const persistedProjectA = persistedWorkspace.payload.find((row) => row.id === fixture.pa.id);
  const persistedChatA = persistedProjectA?.chats.find((chat) => chat.id === projectAChat.id);
  expect(persistedChatA?.engineOwner).toBe(a.userId);
  fixture.pbChat = projectBChat;
  const deniedProbe = {
    id: "scenario-2-b-denied",
    command: `id -un && cat '${file}'`,
    expectedResult: "Permission denied",
    expectedAccount: b.account,
    completion: "row37-denied-as-expected",
    failureCompletion: "row37-acl-violation",
  };
  const widenAcl = process.env.ROW37_ACL_SENSITIVITY === "1";
  if (widenAcl) {
    const opened = await rootExec(fixture.suite, `chmod o+rx '${fixture.pa.path}' && chmod o+r '${file}'`);
    expect(opened.exitCode).toBe(0);
  }
  try {
    await exerciseTool(fixture, {
      user: b, projectId: fixture.pb.id, chatId: projectBChat.id, script: deniedProbe,
    });
  } finally {
    if (widenAcl) {
      const restored = await rootExec(fixture.suite, `chmod o-rx '${fixture.pa.path}' && chmod o-r '${file}'`);
      expect(restored.exitCode).toBe(0);
    }
  }
  await exerciseTool(fixture, {
    user: a,
    projectId: fixture.pa.id,
    chatId: projectAChat.id,
    script: {
      id: "scenario-2-a-allowed",
      command: `id -un && cat '${file}'`,
      expectedResult: secret,
      expectedAccount: a.account,
      completion: "row37-owner-read-confirmed",
      failureCompletion: "row37-owner-read-failed",
    },
  });
}

export async function sessionWorktrees(fixture) {
  const owner = person(fixture, "A");
  const editor = person(fixture, "C");
  const projectPath = fixture.pa.path;
  const membership = await owner.client.request(`/api/workspaces/${fixture.pa.id}/members`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId: editor.userId, role: "editor" }),
  });
  expect(membership.status).toBe(201);

  const initialized = await userExec(
    fixture,
    owner,
    `git -C '${projectPath}' init -b main && mkdir -p '${projectPath}/fixture' && printf '%s' row37-worktree-base > '${projectPath}/worktree-base.txt' && printf '%s\\n' 'node_modules/' '.omo/' '.senpi/' > '${projectPath}/.gitignore' && printf '%s' '{"name":"local-bootstrap-fixture","version":"1.0.0"}' > '${projectPath}/fixture/package.json' && printf '%s' '{"name":"row37-bootstrap-project","packageManager":"bun@1.4.2","dependencies":{"local-bootstrap-fixture":"file:./fixture"}}' > '${projectPath}/package.json' && cd '${projectPath}' && bun install && rm -rf node_modules && git -C '${projectPath}' add worktree-base.txt .gitignore package.json bun.lock fixture/package.json && git -C '${projectPath}' -c user.name=Row37 -c user.email=row37@example.test commit -m base`,
  );
  expect(initialized.exitCode).toBe(0);

  const enabled = await owner.client.json(`/api/workspaces/${fixture.pa.id}/hooks`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "worktree-init", enabled: true }),
  });
  expect(enabled.response.status).toBe(200);
  expect(enabled.payload.hooks.find((hook) => hook.id === "worktree-init")?.enabled).toBe(true);
  for (const id of ["dependency-bootstrap", "environment-preflight", "task-lease"]) {
    const hook = await owner.client.json(`/api/workspaces/${fixture.pa.id}/hooks`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, enabled: true }),
    });
    expect(hook.response.status).toBe(200);
    expect(hook.payload.hooks.find((entry) => entry.id === id)?.enabled).toBe(true);
  }
  const leaseConfigPath = `${projectPath}/.senpi/hooks.json`;
  const leaseOptions = await userExec(
    fixture,
    owner,
    `node -e 'const fs=require("node:fs");const p=${JSON.stringify(leaseConfigPath)};const config=JSON.parse(fs.readFileSync(p,"utf8"));config.webchat.options={...(config.webchat.options??{}),"task-lease":{resources:["issue:row37-session-worktrees"]}};fs.writeFileSync(p,JSON.stringify(config));'`,
  );
  expect(leaseOptions.exitCode).toBe(0);

  const chat = await createChat(editor.client, fixture.pa.id, "owner-managed session worktree");
  const expectedPath = `${projectPath}/.omo/worktrees/${chat.id}`;
  expect(chat.engineOwner).toBe(editor.userId);
  expect(chat.cwd).toBe(expectedPath);
  const ownerPasswd = await fixture.suite.exec("getent", "passwd", owner.account);
  expect(ownerPasswd.exitCode).toBe(0);
  const ownerUid = Number(ownerPasswd.stdout.split(":")[2]);
  const worktreeOwner = await rootExec(fixture.suite, `stat -c '%u' '${chat.cwd}'`);
  expect(worktreeOwner.exitCode).toBe(0);
  expect(Number(worktreeOwner.stdout.trim())).toBe(ownerUid);

  const editorWrite = await userExec(fixture, editor, `printf editor > '${chat.cwd}/editor-change.txt'`);
  expect(editorWrite.exitCode).toBe(0);
  await exerciseTool(fixture, {
    user: editor,
    projectId: fixture.pa.id,
    chatId: chat.id,
    script: {
      id: "row37-dependency-bootstrap-worktree",
      command: "id -un && test -f node_modules/local-bootstrap-fixture/package.json && printf row37-dependency-bootstrap-installed",
      expectedResult: "row37-dependency-bootstrap-installed",
      expectedAccount: editor.account,
      completion: "row37-dependency-bootstrap-confirmed",
      failureCompletion: "row37-dependency-bootstrap-failed",
    },
  });
  const leaseDirectory = `${projectPath}/.omo/webchat/leases`;
  const ownerLeaseRead = await userExec(
    fixture,
    owner,
    `node -e 'const fs=require("node:fs");const path=require("node:path");const dir=${JSON.stringify(leaseDirectory)};const files=fs.readdirSync(dir).filter((name)=>name.endsWith(".json"));if(files.length!==1)process.exit(2);process.stdout.write(fs.readFileSync(path.join(dir,files[0]),"utf8"));'`,
  );
  expect(ownerLeaseRead.exitCode).toBe(0);
  expect(JSON.parse(ownerLeaseRead.stdout.trim()).sessionId).toBe(chat.id);

  const ownerChat = await createChat(owner.client, fixture.pa.id, "owner resource lease probe");
  expect(ownerChat.engineOwner).toBe(owner.userId);
  await exerciseTool(fixture, {
    user: owner,
    projectId: fixture.pa.id,
    chatId: ownerChat.id,
    script: {
      id: "row37-task-lease-owner-blocked",
      command: "printf row37-task-lease-owner-command-ran > task-lease-marker.txt && printf row37-task-lease-owner-command-ran",
      expectedResult: "task-lease could not acquire every configured project resource",
      completion: "row37-task-lease-owner-blocked-confirmed",
      failureCompletion: "row37-task-lease-owner-blocked-failed",
    },
  });
  const ownerMarker = await userExec(fixture, owner, `test ! -e '${ownerChat.cwd}/task-lease-marker.txt'`);
  expect(ownerMarker.exitCode).toBe(0);
}

export async function exerciseTool(fixture, probe) {
  const reset = await fetch(`${fixture.suite.modelOrigin}/__reset`, { method: "POST" });
  expect(reset.status).toBe(204);
  await queueModelScript(fixture.suite, {
    ...probe.script,
    authorization: `Bearer row37-direct-provider-key-${probe.user.account}`,
  });
  const socket = new ChatSocket(probe.user.client);
  try {
    await socket.connect();
    expect(await socket.bind(probe.projectId, probe.chatId)).toMatchObject({ type: "ready" });
    await socket.setModel();
    socket.sendPrompt(probe.chatId, `Run scripted isolation probe ${probe.script.id}`);
    const { result, requests } = await assertChatToolResult(
      fixture.suite, socket, probe.script,
    );
    expect(requests.length).toBe(2);
    expect(result).toContain(probe.script.expectedResult);
    if (typeof probe.script.expectedAccount === "string") {
      expect(result).toContain(probe.script.expectedAccount);
    }
  } finally {
    socket.close();
  }
}

async function userExec(fixture, user, command) {
  return fixture.suite.compose([
    "exec", "-T", "--user", user.account, "webchat", "bash", "-lc", command,
  ]);
}

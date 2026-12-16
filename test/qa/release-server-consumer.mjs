import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const nestedOmoRoot = resolve(repoRoot, '../..');
const expectedOmoRoot = basename(nestedOmoRoot) === '.omo' ? nestedOmoRoot : join(repoRoot, '.omo');
if (process.env.OMO_QA_ROOT) assert.equal(resolve(process.env.OMO_QA_ROOT), expectedOmoRoot, 'OMO_QA_ROOT must be the repository-owned .omo directory');
export const OMO_ROOT = expectedOmoRoot;
assert.equal(basename(OMO_ROOT), '.omo', 'OMO_QA_ROOT must name the .omo boundary');

export function assertOmoPath(value, label = 'task path') {
  const path = resolve(value);
  const rel = relative(OMO_ROOT, path);
  assert.ok(rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)), `${label} escaped .omo: ${path}`);
}

export function assertSocketPathsContained(spawnLog) {
  const paths = [...spawnLog.matchAll(/unix:\/\/\/([^\s)]+)/g)].map(([, path]) => `/${path}`);
  assert.ok(paths.length >= 2, 'daemon spawn log omitted its Unix socket paths');
  for (const socketPath of paths) assertOmoPath(socketPath, 'RPC host socket');
}

async function bounded(promise, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} deadline exceeded`)), 120_000);
    })]);
  } finally { clearTimeout(timer); }
}

export async function consumeServer({ fixture, engine, evidence, scenario = 'release-session' }) {
  assertOmoPath(fixture, 'consumer fixture');
  const tempRoot = tmpdir();
  assertOmoPath(tempRoot, 'consumer TMPDIR');
  const home = join(fixture, 'home'), agent = join(fixture, 'a'), project = join(fixture, 'project');
  for (const dir of [home, agent, project, tempRoot]) await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(project, 'source.txt'), 'source remains unchanged');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(OMO_|SENPI_|PI_|TH_|CHAT_|NODE_OPTIONS|BUN_OPTIONS)/.test(key)));
  Object.assign(env, { HOME: home, TMPDIR: tempRoot, TMP: tempRoot, TEMP: tempRoot,
    OMO_CODING_AGENT_DIR: agent, SENPI_CODING_AGENT_DIR: agent, OMO_RUNTIME: 'node', SENPI_RUNTIME: 'node',
    OMO_DISABLE_POSTHOG: '1', CHAT_PI_BINARY: join(engine, 'bin/omo.js') });
  const child = spawn(join(fixture, 'omo-webchat'), ['--host', '127.0.0.1', '--port', '0', '--password', 'release-qa',
    '--root', fixture, '--state-dir', join(fixture, 'state'), '--daemon=false'], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  let output = '', ws, rpc, lines, result;
  const wire = [];
  const ready = new Promise((resolve, reject) => {
    const observe = bytes => {
      output += bytes.toString();
      const address = /msg=listening\s+addr="?(127\.0\.0\.1:\d+)/.exec(output);
      if (address) resolve(`http://${address[1]}`);
    };
    child.stderr.on('data', observe);
    child.stdout.on('data', observe);
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`server exited before readiness: ${code}\n${output}`)));
  });
  try {
    const base = await bounded(ready, 'server readiness');
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'release-qa' }), signal: AbortSignal.timeout(120_000) });
    assert.equal(login.status, 200);
    const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    await login.body.cancel();
    async function request(path, body, expected) {
      const response = await fetch(base + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
      const data = await response.json();
      wire.push({ surface: 'http', path, status: response.status, data });
      assert.equal(response.status, expected, JSON.stringify(data));
      return data;
    }
    if (scenario === 'update-and-stale-restart') {
      const response = await fetch(base + '/api/system/version', { headers: { cookie },
        signal: AbortSignal.timeout(120_000) });
      const version = await response.json();
      wire.push({ surface: 'http', path: '/api/system/version', status: response.status, data: version });
      assert.equal(response.status, 200);
      assert.equal(version.canUpdate, false);
      assert.equal(version.managedByImage, false);
      assert.equal(version.updatePolicy, 'update_via_webchat_release');
      const refusal = await request('/api/system/update', {}, 409);
      assert.equal(refusal.code, 'update_via_webchat_release');
    }
    const workspace = await request('/api/workspaces', { name: 'Release QA', path: project }, 201);
    await request(`/api/workspaces/${workspace.id}/chats`, { mode: 'invalid' }, 400);
    const chat = await request(`/api/workspaces/${workspace.id}/chats`, {}, 201);
    assert.equal(chat.mode, 'isolated');
    ws = new WebSocket(base.replace('http:', 'ws:') + '/api/v2/ws', { headers: { cookie } });
    const sessionReady = new Promise((resolve, reject) => {
      ws.addEventListener('message', event => {
        const frame = JSON.parse(event.data);
        wire.push({ surface: 'ws', frame });
        if (frame.type === 'hello') {
          ws.send(JSON.stringify({ type: 'hello', version: 4 }));
          ws.send(JSON.stringify({ type: 'chat.create', wsId: workspace.id, chatId: chat.id }));
        }
        if (frame.type === 'ready') resolve(frame);
        if (frame.type === 'error') reject(new Error(JSON.stringify(frame)));
      });
      ws.addEventListener('error', reject, { once: true });
    });
    await bounded(sessionReady, 'native chat open');
    rpc = createConnection(join(agent, 'rpc/rpc.sock'));
    await bounded(once(rpc, 'connect'), 'engine socket');
    lines = createInterface({ input: rpc });
    const pending = new Map();
    let serial = 0;
    lines.on('line', line => {
      const reply = JSON.parse(line);
      wire.push({ surface: 'rpc', reply });
      pending.get(reply.id)?.(reply);
    });
    async function call(command) {
      const id = `release-${++serial}`;
      const reply = new Promise(resolve => pending.set(id, resolve));
      rpc.write(JSON.stringify({ ...command, id }) + '\n');
      const value = await bounded(reply, command.type);
      pending.delete(id);
      assert.equal(value.success, true, JSON.stringify(value));
      return value.data;
    }
    const protocol = await call({ type: 'get_protocol_info' });
    const sessions = await call({ type: 'list_sessions' });
    assert.equal(sessions.sessions.length, 1, JSON.stringify(sessions));
    const { sessionId, durableSessionId } = sessions.sessions[0];
    await call({ type: 'attach_session', sessionId, durableSessionId });
    const tool = await call({ type: 'bash', sessionId,
      command: `node -e 'const fs=require("node:fs"); fs.writeFileSync("release-proof.txt","sealed"); console.log(JSON.stringify({cwd:process.cwd(),home:process.env.HOME,tmp:process.env.TMPDIR}))'` });
    assert.equal(tool.exitCode, 0, JSON.stringify(tool));
    const roots = JSON.parse(tool.output.trim());
    assert.equal(roots.home, home);
    assert.ok(roots.cwd.startsWith(join(project, '.omo/webchat-runtime/v1/')));
    assert.ok(roots.tmp.startsWith(join(project, '.omo/webchat-runtime/v1/')));
    assert.equal(await readFile(join(roots.cwd, 'release-proof.txt'), 'utf8'), 'sealed');
    assert.equal(await readFile(join(project, 'source.txt'), 'utf8'), 'source remains unchanged');
    const state = JSON.parse(await readFile(join(fixture, 'state/state-v2.json'), 'utf8'));
    assert.equal((await stat(state.chats[chat.id].sessionFile)).mode & 0o777, 0o600);
    await call({ type: 'release_attachment', sessionId });
    result = { status: 'PASS', artifactId: protocol.runtimeIdentity.artifactId, roots, chatId: chat.id, invalidModeStatus: 400 };
    return result;
  } finally {
    if (rpc) { const done = once(rpc, 'close'); rpc.end(); await bounded(done, 'RPC close'); }
    lines?.close();
    if (ws && ws.readyState !== WebSocket.CLOSED) {
      const done = once(ws, 'close'); ws.close(); await bounded(done, 'WebSocket close');
    }
    child.kill('SIGTERM');
    const exit = await bounded(closed, 'server shutdown');
    await writeFile(join(evidence, `server-${process.pid}.log`), output);
    const spawnLog = await readFile(join(fixture, 'state/daemon-spawn.log'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return 'No daemon spawn log was produced.\n';
    });
    await writeFile(join(evidence, `daemon-spawn-${process.pid}.log`), spawnLog);
    await writeFile(join(evidence, `wire-${process.pid}.json`), JSON.stringify({ result, exit, wire }, null, 2));
    if (result) assertSocketPathsContained(spawnLog);
    assert.equal(exit[0], 0, output);
    if (result) {
      // A stopped, extracted fixture may be changed; accepted archives remain untouched.
      await appendFile(join(engine, 'bin/omo.js'), '\n// changed release payload\n');
      const rejected = spawnSync(join(fixture, 'omo-webchat'), ['--host', '127.0.0.1', '--port', '0', '--password', 'release-qa',
        '--root', fixture, '--state-dir', join(fixture, 'tamper-state'), '--daemon=false'], { cwd: project, env, encoding: 'utf8', timeout: 120_000 });
      await writeFile(join(evidence, `tamper-${process.pid}.log`), rejected.stdout + rejected.stderr);
      assert.equal(rejected.status, 1, rejected.stderr);
      assert.match(rejected.stderr, /sealed_payload_drift/);
      result.tamperedPayloadRejected = true;
    }
  }
}

#!/usr/bin/env node
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openEngine, successful } from './engine-rpc.mjs';

const { values } = parseArgs({ options: {
  'engine-dir': { type: 'string' }, 'evidence-dir': { type: 'string' }, scenario: { type: 'string' },
  runtime: { type: 'string', default: 'worker' }, mode: { type: 'string', default: 'isolated' },
} });
if (values.scenario === 'admission-and-stale-daemon') {
  const { runAdmissionQA } = await import('./runtime-admission.mjs');
  runAdmissionQA(values);
  process.exit(0);
}
if (values.scenario === 'nested-task-roots') {
  const { runNestedTaskRoots } = await import('./engine-nested-task-roots.mjs');
  await runNestedTaskRoots(values);
  process.exit(process.exitCode ?? 0);
}
assert.ok(['concurrent-roots', 'session-admission'].includes(values.scenario));
assert.equal(process.umask(), 0o022, 'admission proof requires umask 0022');
assert.ok(values['engine-dir'] && values['evidence-dir']);
assert.ok(['worker', 'in-process'].includes(values.runtime));
assert.ok(['isolated', 'shared'].includes(values.mode));
const evidence = resolve(values['evidence-dir']);
const engineDir = resolve(values['engine-dir']);
await mkdir(evidence, { recursive: true });
const fixture = await mkdtemp(join(tmpdir(), 'engine-roots-'));
const home = join(fixture, 'home');
const agentDir = join(home, '.omo/agent');
const workspaceRoot = join(fixture, 'project');
const ambientTmp = join(fixture, 'ambient-tmp');
await mkdir(agentDir, { recursive: true, mode: 0o700 });
await mkdir(ambientTmp, { mode: 0o700 });
await writeFile(join(home, 'identity'), 'durable-identity-canary');
const arrivals = new Map();
const barrier = createServer((request, response) => {
  if (!['/alpha', '/beta'].includes(request.url) || arrivals.has(request.url)) {
    response.writeHead(400).end();
    return;
  }
  arrivals.set(request.url, response);
  if (arrivals.size === 2) for (const waiting of arrivals.values()) waiting.end('ready');
});
const listening = once(barrier, 'listening');
barrier.listen(0, '127.0.0.1');
await listening;
const address = barrier.address();
assert.ok(address && typeof address === 'object');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(OMO_|SENPI_|PI_|OSC7577|NODE_OPTIONS|BUN_OPTIONS)/.test(key)));
Object.assign(env, { HOME: home, TMPDIR: ambientTmp, TMP: ambientTmp, TEMP: ambientTmp,
  OMO_CODING_AGENT_DIR: agentDir, SENPI_CODING_AGENT_DIR: agentDir,
  OMO_RUNTIME: 'node', SENPI_RUNTIME: 'node', OMO_DISABLE_POSTHOG: '1' });
const engine = openEngine({ engineDir, cwd: fixture, env, runtime: values.runtime });
const sessions = [];
let outcome, cleanup;
try {
  // Given: two private generations in one logical workspace share durable HOME.
  const profiles = await Promise.all(['alpha', 'beta'].map(async chatId => {
    const chatRoot = join(workspaceRoot, '.omo/webchat-runtime/v1/owner', chatId);
    const artifactRoot = join(chatRoot, 'generations/one');
    const profile = { version: 1, workspaceId: 'workspace', workspaceRoot, chatId, generation: 'one', artifactRoot,
      taskStateRoot: join(chatRoot, 'state'), durableSessionDir: join(agentDir, 'sessions/webchat-private/owner', chatId), mode: values.mode };
    for (const path of [profile.taskStateRoot, profile.durableSessionDir,
      ...['tmp', 'evidence', 'scripts', 'worktrees/main'].map(name => join(artifactRoot, name))]) {
      await mkdir(path, { recursive: true, mode: 0o700 });
    }
    return profile;
  }));
  const commands = profiles.map(profile => ({ type: 'open_session', workspaceRuntime: profile, auto_title: false,
    cwd: profile.mode === 'shared' ? workspaceRoot : join(profile.artifactRoot, 'worktrees/main') }));
  // When: the production engine opens both sessions and runs overlapping real subprocesses.
  const opened = await Promise.all(commands.map(async command => {
    const reply = successful(await engine.request(command));
    sessions.push(reply.sessionId);
    return reply;
  }));
  // Then: profile selection, actual file locations, helper spills and loaded identity agree.
  for (const [i, reply] of opened.entries()) {
    assert.deepEqual(reply.workspaceRuntime, profiles[i], 'engine ignored workspaceRuntime');
    assert.equal(dirname(reply.state.sessionFile), profiles[i].durableSessionDir);
  }
  const modesAtExposure = await Promise.all(opened.map(async reply => (await stat(reply.state.sessionFile)).mode & 0o777));
  engine.records.push({ event: 'transcript-modes-at-exposure', modes: modesAtExposure });
  const manifest = JSON.parse(await readFile(join(engineDir, 'engine-manifest.json'), 'utf8'));
  const protocol = successful(await engine.request({ type: 'get_protocol_info' }));
  assert.ok(protocol.capabilities.includes('workspace_runtime_v1'));
  assert.equal(protocol.runtimeIdentity.artifactId, manifest.artifactId, 'loaded runtime identity mismatch');
  const results = await Promise.all(opened.map(async (reply, i) => {
    const profile = profiles[i];
    if (values.scenario === 'session-admission') {
      const persisted = successful(await engine.request({ type: 'bash', sessionId: reply.sessionId, command: 'printf session-admission' }));
      assert.equal(persisted.exitCode, 0);
      return { profile, sessionFile: reply.state.sessionFile };
    }
    const program = `const fs=require('node:fs'),p=require('node:path'),http=require('node:http');` +
      `http.get('http://127.0.0.1:${address.port}/${profile.chatId}',r=>{r.resume();r.on('end',()=>{` +
      `const d={home:process.env.HOME,tmp:process.env.TMPDIR,evidence:process.env.OMO_EVIDENCE_ROOT,scripts:process.env.OMO_SCRIPT_ROOT};` +
      `fs.writeFileSync(p.join(d.tmp,'actual-temp'),'temp');fs.writeFileSync(p.join(d.evidence,'actual-evidence.json'),JSON.stringify(d));` +
      `fs.writeFileSync(p.join(d.scripts,'actual-script.js'),'process.exit(0)');process.stdout.write('x'.repeat(120000));` +
      `});}).setTimeout(30000,function(){this.destroy(new Error('barrier deadline'))});`;
    const result = successful(await engine.request({ type: 'bash', sessionId: reply.sessionId, command: `node -e ${JSON.stringify(program)}` }));
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.truncated, true);
    assert.equal(dirname(result.fullOutputPath), join(profile.artifactRoot, 'tmp'));
    const observed = JSON.parse(await readFile(join(profile.artifactRoot, 'evidence/actual-evidence.json'), 'utf8'));
    assert.deepEqual(observed, { home, tmp: join(profile.artifactRoot, 'tmp'),
      evidence: join(profile.artifactRoot, 'evidence'), scripts: join(profile.artifactRoot, 'scripts') });
    assert.equal(await readFile(join(profile.artifactRoot, 'tmp/actual-temp'), 'utf8'), 'temp');
    assert.equal(await readFile(join(profile.artifactRoot, 'scripts/actual-script.js'), 'utf8'), 'process.exit(0)');
    return { profile, observed, helper: result.fullOutputPath, sessionFile: reply.state.sessionFile };
  }));
  if (values.scenario === 'concurrent-roots') assert.equal(arrivals.size, 2, 'both real subprocesses must reach the barrier');
  assert.equal(await readFile(join(home, 'identity'), 'utf8'), 'durable-identity-canary');
  const admissions = [];
  for (const [i, original] of opened.entries()) {
    const command = { ...commands[i], sessionPath: original.state.sessionFile };
    const attached = await engine.request(command);
    if (attached.success) sessions.push(attached.data.sessionId);
    const mismatch = await engine.request({ ...command, workspaceRuntime: { ...profiles[i], workspaceId: 'another-workspace' } });
    engine.records.push({ event: 'session-admission-observed', modeAtExposure: modesAtExposure[i], attached, mismatch });
    assert.equal(modesAtExposure[i], 0o600, 'transcript was exposed before owner-only creation');
    assert.equal(successful(attached).sessionId, original.sessionId, 'same-profile attach must reuse the session');
    assert.equal(mismatch.success, false);
    assert.equal(mismatch.error, 'workspace_runtime_immutable');
    assert.equal(mismatch.errorCode, 'workspace_runtime_immutable');
    // Each successful open owns one attachment; release both before exercising a cold reopen.
    for (const sessionId of [attached.data.sessionId, original.sessionId]) {
      successful(await engine.request({ type: 'close_session', sessionId }));
      sessions.splice(sessions.indexOf(sessionId), 1);
    }
    const reopened = successful(await engine.request(command));
    sessions.push(reopened.sessionId);
    assert.notEqual(reopened.sessionId, original.sessionId, 'reopen must construct a new runtime, not attach again');
    assert.equal((await stat(reopened.state.sessionFile)).mode & 0o777, 0o600);
    assert.equal(reopened.state.sessionId, original.state.sessionId, 'same-profile reopen changed durable identity');
    assert.equal(reopened.state.sessionFile, original.state.sessionFile);
    assert.deepEqual(reopened.workspaceRuntime, profiles[i]);
    admissions.push({ modeAtExposure: modesAtExposure[i], attachedSessionId: attached.data.sessionId,
      reopenedSessionId: reopened.sessionId, durableSessionId: reopened.state.sessionId, mismatchCode: mismatch.errorCode });
  }
  const invalid = await engine.request({ ...commands[0], workspaceRuntime: { ...profiles[0], version: 2 } });
  assert.equal(invalid.success, false);
  assert.equal(invalid.error, 'invalid_workspace_runtime');
  assert.equal(invalid.errorData.reason, 'invalid_profile');
  const unprofiled = await engine.request({ type: 'open_session', sessionPath: opened[0].state.sessionFile });
  assert.equal(unprofiled.success, false);
  assert.equal(unprofiled.error, 'invalid_workspace_runtime');
  assert.equal(unprofiled.errorData.reason, 'managed_resume_profile_required');
  outcome = { status: 'PASS', scenario: values.scenario, runtime: values.runtime, mode: values.mode,
    artifactId: manifest.artifactId, results, admissions };
} catch (error) {
  if (!(error instanceof Error)) throw error;
  outcome = { status: 'FAIL', scenario: values.scenario, error: error.message };
  process.exitCode = 1;
} finally {
  for (const response of arrivals.values()) response.destroy();
  barrier.closeAllConnections();
  await new Promise(resolveClose => barrier.close(resolveClose));
  try { cleanup = await engine.close(sessions); }
  catch (error) {
    if (!(error instanceof Error)) throw error;
    cleanup = { error: error.message };
    outcome = { ...outcome, status: 'FAIL', cleanupError: error.message };
    process.exitCode = 1;
  }
  await rm(fixture, { recursive: true, force: true });
  await writeFile(join(evidence, `${values.scenario}.rpc.json`), JSON.stringify(engine.records, null, 2));
  await writeFile(join(evidence, `${values.scenario}.stderr.log`), engine.stderr);
  await writeFile(join(evidence, `${values.scenario}.result.json`), JSON.stringify({ ...outcome,
    cleanup: { ...cleanup, fixtureRemoved: fixture, barrierClosed: true } }, null, 2));
}
console.log(JSON.stringify(outcome));

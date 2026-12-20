#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openEngine, successful } from './engine-rpc.mjs';

const { values } = parseArgs({ options: { 'engine-dir': { type: 'string' }, 'evidence-dir': { type: 'string' } } });
assert.ok(values['engine-dir'] && values['evidence-dir']);
const evidence = resolve(values['evidence-dir']);
await mkdir(evidence, { recursive: true });
const fixture = await mkdtemp(join(tmpdir(), 'engine-unsupported-'));
const home = join(fixture, 'home');
const agentDir = join(home, '.omo/agent');
const workspaceRoot = join(fixture, 'project');
const chatRoot = join(workspaceRoot, '.omo/webchat-runtime/v1/owner/chat');
const artifactRoot = join(chatRoot, 'generations/one');
const profile = { version: 1, workspaceId: 'workspace', workspaceRoot, chatId: 'chat', generation: 'one',
  artifactRoot, taskStateRoot: join(chatRoot, 'state'), durableSessionDir: join(agentDir, 'sessions/webchat-private/owner/chat'), mode: 'isolated' };
for (const path of [profile.taskStateRoot, profile.durableSessionDir,
  ...['tmp', 'evidence', 'scripts', 'worktrees/main'].map(name => join(artifactRoot, name))]) {
  await mkdir(path, { recursive: true, mode: 0o700 });
}
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(OMO_|SENPI_|PI_|OSC7577|NODE_OPTIONS|BUN_OPTIONS)/.test(key)));
Object.assign(env, { HOME: home, OMO_CODING_AGENT_DIR: agentDir, SENPI_CODING_AGENT_DIR: agentDir,
  OMO_RUNTIME: 'node', SENPI_RUNTIME: 'node', OMO_DISABLE_POSTHOG: '1' });
const engine = openEngine({ engineDir: resolve(values['engine-dir']), cwd: fixture, env, toolRuntime: 'child' });
const sessions = [];
let result, cleanup;
try {
  // Given: the actual packaged host uses the unsupported separate tool-child backend.
  // When: a caller inspects its contract and requests a managed profile.
  const protocol = successful(await engine.request({ type: 'get_protocol_info' }));
  const opened = await engine.request({ type: 'open_session', workspaceRuntime: profile,
    cwd: join(artifactRoot, 'worktrees/main'), auto_title: false });
  if (opened.success) sessions.push(opened.data.sessionId);
  // Then: neither capability advertising nor admission claims this unimplemented combination.
  assert.equal(protocol.capabilities.includes('workspace_runtime_v1'), false);
  assert.equal(opened.success, false);
  assert.equal(opened.error, 'invalid_workspace_runtime');
  assert.equal(opened.errorData.reason, 'unsupported_tool_runtime');
  result = { status: 'PASS', protocol, refusal: opened };
} catch (error) {
  if (!(error instanceof Error)) throw error;
  result = { status: 'FAIL', error: error.message };
  process.exitCode = 1;
} finally {
  try { cleanup = await engine.close(sessions); }
  catch (error) {
    if (!(error instanceof Error)) throw error;
    result = { ...result, status: 'FAIL', cleanupError: error.message };
    process.exitCode = 1;
  }
  await rm(fixture, { recursive: true, force: true });
  await writeFile(join(evidence, 'unsupported.rpc.json'), JSON.stringify(engine.records, null, 2));
  await writeFile(join(evidence, 'unsupported.stderr.log'), engine.stderr);
  await writeFile(join(evidence, 'unsupported.result.json'), JSON.stringify({ ...result, cleanup, fixtureRemoved: fixture }, null, 2));
}
console.log(JSON.stringify(result));

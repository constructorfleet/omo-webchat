import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function runAdmissionQA(values) {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const boundary = resolve(cwd, '../..');
  for (const path of [values['engine-dir'], values['evidence-dir'], process.env.HOME,
    process.env.TMPDIR, process.env.GOCACHE, process.env.GOMODCACHE, process.env.NODE_COMPILE_CACHE, process.env.GOBIN]) {
    assert.ok(path && isAbsolute(path), 'absolute contained paths required');
    const rel = relative(boundary, path);
    assert.ok(rel && rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel), `outside containment: ${path}`);
  }
  assert.equal(process.env.NODE_DISABLE_COMPILE_CACHE, '1');
  assert.equal(process.env.NODE_OPTIONS, undefined);
  const evidence = values['evidence-dir'];
  mkdirSync(evidence, { recursive: true });
  const supervisor = join(process.env.GOBIN, 'omo-webchat-supervisor-node6');
  const build = spawnSync('go', ['build', '-o', supervisor, './cmd/omo-webchat-supervisor'], { cwd, env: process.env, encoding: 'utf8' });
  writeFileSync(join(evidence, 'admission-supervisor-build.log'), (build.stdout ?? '') + (build.stderr ?? ''));
  if (build.error) throw build.error;
  assert.equal(build.status, 0, 'actual supervisor build failed');
  const args = ['test', '-tags=runtimeqa', './internal/omorpc', '-run', '^TestRuntimeContractAdmissionQA$', '-count=1', '-json', '-timeout=360s'];
  writeFileSync(join(evidence, 'admission-and-stale-daemon.command.json'), JSON.stringify({ cwd, command: 'go', args }));
  const result = spawnSync('go', args, { cwd, env: { ...process.env,
    OMORPC_RUNTIME_QA_ENGINE: values['engine-dir'], OMORPC_RUNTIME_QA_EVIDENCE: evidence,
    OMORPC_RUNTIME_QA_SUPERVISOR: supervisor,
    OMORPC_RUNTIME_QA_STOCK: join(boundary, 'repos/issue-140/upstream/node1-96060aa/stock-engine'),
  }, encoding: 'utf8', timeout: 390_000, maxBuffer: 16 * 1024 * 1024 });
  writeFileSync(join(evidence, 'admission-and-stale-daemon.go.jsonl'), (result.stdout ?? '') + (result.stderr ?? ''));
  if (result.error) throw result.error;
  const events = result.stdout.split('\n').filter(Boolean).map(line => JSON.parse(line));
  const required = ['approved-spawn', 'reuse', 'dedicated-attach', 'reconnect', 'per-user-dial',
    'stock-same-version', 'stale-loaded-daemon', 'modified-dependency', 'modified-bundle',
    'misleading-custom-launcher', 'wrong-custom-launcher', 'reconnect-drift', 'per-user-drift'];
  const complete = required.every(name => events.some(event => event.Action === 'pass' && event.Test === `TestRuntimeContractAdmissionQA/${name}`));
  const status = result.status === 0 && complete && !events.some(event => ['skip', 'fail'].includes(event.Action)) ? 'PASS' : 'FAIL';
  writeFileSync(join(evidence, 'admission-and-stale-daemon.result.json'), JSON.stringify({ status, exitCode: result.status, required, complete }, null, 2));
  process.stdout.write(result.stdout + result.stderr);
  assert.equal(status, 'PASS', 'production admission matrix did not pass completely');
}

#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { assertOmoPath, consumeServer } from './release-server-consumer.mjs';
import { verifyNegativeMatrix } from './engine-release-negative-matrix.mjs';

const { values } = parseArgs({ options: {
  target: { type: 'string' }, artifacts: { type: 'string' }, 'evidence-dir': { type: 'string' },
  scenario: { type: 'string' }, 'next-artifacts': { type: 'string' },
} });
const root = fileURLToPath(new URL('../..', import.meta.url));
const releaseVersion = JSON.parse(await readFile(join(root, '.release-please-manifest.json'), 'utf8'))['.'];
assert.equal(values.target, `${process.platform}-${process.arch}`, 'native consumer required');
assert.ok(values.artifacts && values['evidence-dir']);
const artifacts = resolve(values.artifacts);
const evidence = resolve(values['evidence-dir']);
const scenario = values.scenario ?? 'release-session';
assert.ok(['release-session', 'update-and-stale-restart', 'negative-matrix'].includes(scenario), `unsupported release scenario: ${scenario}`);
assertOmoPath(artifacts, 'release artifacts');
assertOmoPath(evidence, 'release consumer evidence');
const nextArtifacts = values['next-artifacts'] ? resolve(values['next-artifacts']) : null;
if (scenario === 'update-and-stale-restart') {
  assert.ok(nextArtifacts, '--next-artifacts is required for the update scenario');
  assertOmoPath(nextArtifacts, 'next release artifacts');
}
for (const name of ['HOME', 'TMPDIR', 'TMP', 'TEMP', 'XDG_CACHE_HOME', 'NODE_COMPILE_CACHE']) {
  assert.ok(process.env[name], `${name} must be set to a task-owned .omo path`);
  assertOmoPath(process.env[name], name);
}
assertOmoPath(tmpdir(), 'effective TMPDIR');
assert.equal(process.env.NODE_DISABLE_COMPILE_CACHE, '1');
assert.equal(process.env.NODE_OPTIONS, undefined);
if (process.platform !== 'win32') {
  const internalSocket = join(tmpdir(), 'senpi-rpc-host-internal-01234567', 'host.sock');
  assert.ok(Buffer.byteLength(internalSocket) <= 103, `TMPDIR is too long for the sealed RPC host socket: ${internalSocket}`);
}
await mkdir(evidence, { recursive: true });
const fixture = await mkdtemp(join(tmpdir(), 'release-consumer-'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
let result;
try {
  const previousManifest = scenario === 'update-and-stale-restart'
    ? await readFile(join(artifacts, 'engine-release.json'), 'utf8').then(JSON.parse)
    : null;
  const previousTarget = previousManifest?.targets.find(entry => entry.target === values.target) ?? null;
  if (scenario === 'update-and-stale-restart') {
    assert.equal(previousManifest.version, '0.11.2');
    assert.ok(previousTarget, 'previous release has no matching native engine');
  }
  const selectedArtifacts = nextArtifacts ?? artifacts;
  const manifest = await readFile(join(selectedArtifacts, 'engine-release.json'), 'utf8').then(JSON.parse, error => {
    if (error.code !== 'ENOENT') throw error;
    assert.fail('release has no manifest-bound companion engine');
  });
  assert.equal(manifest.version, releaseVersion);
  const target = manifest.targets.find(entry => entry.target === values.target);
  assert.ok(target, 'release has no matching native engine');
  if (previousTarget) {
    assert.notEqual(previousTarget.artifactId, target.artifactId, 'approved next release must select a distinct engine artifact');
    for (const entry of [previousTarget.engine, previousTarget.server]) {
      assert.equal(hash(await readFile(join(artifacts, entry.file))), entry.sha256);
    }
  }
  for (const entry of [target.engine, target.server]) {
    assert.equal(entry.file, entry.file.split('/').at(-1));
    assert.equal(hash(await readFile(join(selectedArtifacts, entry.file))), entry.sha256);
    const unpack = spawnSync('tar', ['-xzpf', join(selectedArtifacts, entry.file), '-C', fixture], { encoding: 'utf8' });
    assert.equal(unpack.status, 0, unpack.stderr);
  }
  assert.equal(hash(await readFile(join(fixture, 'engine/engine-manifest.json'))), target.manifestSha256);
  if (scenario === 'update-and-stale-restart') {
    await verifySelfUpdateRefusal({ engine: join(fixture, 'engine'), fixture, evidence });
  }
  result = await consumeServer({
    fixture, engine: join(fixture, 'engine'), evidence,
    scenario: scenario === 'negative-matrix' ? 'release-session' : scenario,
  });
  assert.equal(result.artifactId, target.artifactId);
  if (previousTarget) {
    result.previousArtifactId = previousTarget.artifactId;
    for (const entry of [previousTarget.engine, previousTarget.server]) {
      assert.equal(hash(await readFile(join(artifacts, entry.file))), entry.sha256, 'previous release changed during update refusal');
    }
  }
  if (scenario === 'negative-matrix') {
    await verifyNegativeMatrix({ artifacts: selectedArtifacts, target, fixture, evidence });
  }
  result.scenario = scenario;
  console.log(JSON.stringify({ status: 'PASS', target: values.target, ...result }));
} catch (error) {
  if (!(error instanceof Error)) throw error;
  result = { status: 'FAIL', error: error.message };
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  await rm(fixture, { recursive: true, force: true });
  await writeFile(join(evidence, `consumer-${process.pid}.json`), JSON.stringify({ ...result, cleanup: { fixtureRemoved: fixture } }, null, 2));
}

async function verifySelfUpdateRefusal({ engine, fixture, evidence }) {
  const packageManagerBin = join(fixture, 'package-manager-bin');
  const packageManagerCalls = join(fixture, 'package-manager-calls.log');
  const home = join(fixture, 'self-update-home');
  const temp = join(fixture, 'self-update-tmp');
  await mkdir(packageManagerBin, { recursive: true, mode: 0o700 });
  await mkdir(home, { recursive: true, mode: 0o700 });
  await mkdir(temp, { recursive: true, mode: 0o700 });
  for (const manager of ['npm', 'bun']) {
    const executable = join(packageManagerBin, manager);
    await writeFile(executable, `#!/bin/sh\nprintf '%s\\n' ${manager} >> ${packageManagerCalls}\nexit 91\n`);
    await chmod(executable, 0o700);
  }
  const manifestPath = join(engine, 'engine-manifest.json');
  const packagePath = join(engine, 'package.json');
  const before = {
    manifest: hash(await readFile(manifestPath)),
    package: hash(await readFile(packagePath)),
  };
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(OMO_|SENPI_|PI_|TH_|CHAT_|NODE_OPTIONS|BUN_OPTIONS)/.test(key)));
  for (const name of ['BUN_INSTALL', 'BUN_INSTALL_GLOBAL_DIR', 'BUN_INSTALL_BIN',
    'NPM_CONFIG_PREFIX', 'npm_config_prefix', 'NPM_CONFIG_GLOBALCONFIG', 'npm_config_globalconfig']) {
    delete env[name];
  }
  Object.assign(env, {
    HOME: home,
    TMPDIR: temp,
    TMP: temp,
    TEMP: temp,
    PATH: packageManagerBin,
    OMO_RUNTIME: 'node',
    SENPI_RUNTIME: 'node',
    OMO_DISABLE_POSTHOG: '1',
  });
  const update = spawnSync(process.execPath, [join(engine, 'bin/omo.js'), 'update'], {
    cwd: fixture, env, encoding: 'utf8', timeout: 120_000,
  });
  if (update.error) throw update.error;
  const output = `${update.stdout ?? ''}${update.stderr ?? ''}`;
  assert.equal(update.status, 1, `sealed-engine self-update status ${update.status}: ${output}`);
  assert.match(output, /update_via_webchat_release/);
  assert.equal(existsSync(packageManagerCalls), false, 'sealed engine invoked a package manager');
  assert.equal(hash(await readFile(manifestPath)), before.manifest, 'self-update changed the engine manifest');
  assert.equal(hash(await readFile(packagePath)), before.package, 'self-update changed the installed package version');
  await writeFile(join(evidence, `self-update-${process.pid}.json`), JSON.stringify({
    status: 'refused',
    code: 'update_via_webchat_release',
    packageManagerInvoked: false,
    manifestSha256: before.manifest,
    packageSha256: before.package,
  }, null, 2));
}

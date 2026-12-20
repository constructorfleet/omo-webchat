import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, copyFile, mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyTargetProfile, validateInputs } from '../scripts/engine-inputs.mjs';
import { verifyEngine } from '../scripts/engine-seal.mjs';
import { stageDependencies } from '../scripts/engine-dependencies.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const inputs = process.env.OMO_ENGINE_INPUTS;
const artifact = process.env.OMO_ENGINE_ARTIFACT;
const target = process.env.OMO_ENGINE_TARGET ?? 'linux-x64';
const targetProfilePath = process.env.OMO_ENGINE_TARGET_PROFILE;
assert.ok(inputs && artifact, 'select verified offline inputs and the actual built engine');
const baseLock = JSON.parse(await readFile(join(root, 'engine/lock.json'), 'utf8'));
const lock = targetProfilePath
  ? applyTargetProfile(baseLock, JSON.parse(await readFile(targetProfilePath, 'utf8')))
  : baseLock;
const manifest = JSON.parse(await readFile(join(artifact, 'engine-manifest.json'), 'utf8'));

test('refuses dependency lookup outside the verified input root', async t => {
  // Given: real filesystem package metadata with the only dependency outside the admitted input boundary.
  const fixture = await mkdtemp(join(tmpdir(), 'engine-dependency-boundary-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const boundary = join(fixture, 'verified');
  const source = join(boundary, 'source');
  const outside = join(fixture, 'node_modules/outside-input');
  await mkdir(source, { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'resolution-fixture', version: '1.0.0', dependencies: { 'outside-input': '1.0.0' } }));
  await writeFile(join(outside, 'package.json'), JSON.stringify({ name: 'outside-input', version: '1.0.0' }));
  // When/Then: the actual package resolver refuses instead of silently importing an ancestor's installation.
  await assert.rejects(stageDependencies(source, join(fixture, 'output'), boundary), { code: 'ERR_ASSERTION' });
});

test('refuses a release mismatch when the lock targets another webchat version', async () => {
  // Given: real source inputs, but stale release metadata.
  const stale = { ...lock, webchat: { ...lock.webchat, version: '0.10.6' } };
  // When/Then: admission refuses the mismatch rather than selecting an engine for another release.
  await assert.rejects(validateInputs({ root, inputs, target, lock: stale }), {
    code: 'ERR_ASSERTION', actual: '0.10.6', expected: lock.webchat.version,
  });
});

test('accepts the recorded current-main integration only when its exact delta is carried', async () => {
  const artifactId = await validateInputs({ root, inputs, target, lock });
  assert.match(artifactId, /^[a-f0-9]{64}$/);
});

test('rejects an unavailable recorded integration base', async () => {
  const unrelated = { ...lock, webchat: { ...lock.webchat, integrationBase: '0'.repeat(40) } };
  await assert.rejects(validateInputs({ root, inputs, target, lock: unrelated }),
    error => error.code === 'ERR_ASSERTION' && error.message.includes('source integration base mismatch'));
});

test('rejects any changed hash for a carried release-channel override', async () => {
  const carriedOverrides = {
    ...(lock.webchat.carriedOverrides ?? {}),
    '.github/workflows/container-e2e.yaml': '0'.repeat(64),
  };
  const changed = { ...lock, webchat: { ...lock.webchat, carriedOverrides } };
  await assert.rejects(validateInputs({ root, inputs, target, lock: changed }), error =>
    error.code === 'ERR_ASSERTION' && error.message.includes('carried release override set changed'));
});

test('rejects unrelated edits to exact-main carried files', async t => {
  const fixture = await mkdtemp(join(tmpdir(), 'engine-unrelated-carried-file-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const gitdir = spawnSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' });
  assert.equal(gitdir.status, 0, gitdir.stderr);
  await writeFile(join(fixture, '.git'), `gitdir: ${gitdir.stdout.trim().replaceAll('\\', '/')}\n`);
  const files = ['.release-please-manifest.json', 'CHANGELOG.md', 'npm/cli/package.json'];
  for (const file of files) {
    const destination = join(fixture, file);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(join(root, file), destination);
  }
  const changelog = await readFile(join(fixture, 'CHANGELOG.md'));
  await writeFile(join(fixture, 'CHANGELOG.md'), Buffer.concat([changelog, Buffer.from('\nQA-only unrelated edit\n')]));
  await assert.rejects(
    validateInputs({ root: fixture, inputs, target, lock }),
    error => error.code === 'ERR_ASSERTION' && error.message.includes('latest-main delta not carried: CHANGELOG.md'),
  );
});

for (const key of ['omo', 'senpi']) {
  test(`refuses mismatched ${key} source when a same-version lock names another commit`, async () => {
    // Given: unchanged release versions, but a different source commit.
    const wrong = { ...lock, [key]: { ...lock[key], commit: '0'.repeat(40) } };
    // When/Then: source provenance is enforced independently of version text.
    await assert.rejects(validateInputs({ root, inputs, target, lock: wrong }), {
      code: 'ERR_ASSERTION', actual: '0'.repeat(40), expected: lock[key].commit,
    });
  });
}

test('refuses changed source bytes when archive names and commits are unchanged', async t => {
  // Given: a private copy of the real source archive with one changed byte.
  const fixture = await mkdtemp(join(tmpdir(), 'engine-source-drift-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  await mkdir(join(fixture, 'archives'));
  const archive = join(fixture, 'archives', lock.omo.sourceArchive.file);
  await copyFile(join(inputs, 'archives', lock.omo.sourceArchive.file), archive);
  const handle = await open(archive, 'r+');
  try { await handle.write(Buffer.from([0]), 0, 1, 0); } finally { await handle.close(); }
  // When/Then: archive verification rejects the bytes before building or reading dependencies.
  await assert.rejects(validateInputs({ root, inputs: fixture, target, lock }), {
    code: 'ERR_ASSERTION', expected: lock.omo.sourceArchive.sha256,
  });
});

test('refuses unsupported targets when no native recipe was verified', async () => {
  // Given: this lock's verified Linux target and a different requested target.
  // When/Then: the builder cannot silently relabel a native payload.
  const unsupported = target === 'darwin-arm64' ? 'darwin-x64' : 'darwin-arm64';
  await assert.rejects(validateInputs({ root, inputs, target: unsupported, lock }), {
    code: 'ERR_ASSERTION', actual: unsupported, expected: target,
  });
});

test('admits the actual sealed payload when all generated file hashes agree', async () => {
  // Given: the real builder's output, not a synthetic engine fixture.
  // When: the installation validator inspects the complete payload.
  const accepted = await verifyEngine(artifact, manifest.artifactId);
  // Then: the validated runtime is the runtime recorded by the build.
  assert.equal(accepted.loadedRuntime.buildId, manifest.loadedRuntime.buildId);
  assert.deepEqual(manifest.capabilities, ['workspace_runtime_v1', 'shared_checkpoint_v1']);
});

test('refuses an unsealed published OMO package when its version matches', { timeout: 180_000 }, async t => {
  const fixture = await mkdtemp(join(tmpdir(), 'engine-stock-omo-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const extracted = spawnSync('tar', ['-xzf', join(inputs, 'archives', lock.omo.releaseArchive.file),
    '--strip-components=1', '-C', fixture], { encoding: 'utf8' });
  assert.equal(extracted.status, 0, extracted.stderr);
  const stock = JSON.parse(await readFile(join(fixture, 'package.json'), 'utf8'));
  assert.equal(stock.version, lock.omo.version);
  await assert.rejects(verifyEngine(fixture, manifest.artifactId), { code: 'ENOENT' });
});

test('refuses startup when a sealed package carries the stock Senpi CLI', { timeout: 180_000 }, async t => {
  // Given: an owned copy of the real artifact, never an altered live consumer.
  const fixture = await mkdtemp(join(tmpdir(), 'engine-stock-bundle-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const copy = join(fixture, 'engine');
  await cp(artifact, copy, { recursive: true, verbatimSymlinks: true });
  const stock = join(fixture, 'stock-senpi');
  await mkdir(stock);
  const extracted = spawnSync('tar', ['-xzf', join(inputs, 'archives', lock.senpi.releaseArchive.file),
    '--strip-components=1', '-C', stock], { encoding: 'utf8' });
  assert.equal(extracted.status, 0, extracted.stderr);
  const stockPackage = JSON.parse(await readFile(join(stock, 'package.json'), 'utf8'));
  assert.equal(stockPackage.version, lock.senpi.version);
  await copyFile(join(stock, 'dist/bundle/cli.js'), join(copy, 'node_modules/@code-yeongyu/senpi/dist/bundle/cli.js'));
  // When: the genuine carried launcher attempts to start the mismatched payload.
  const started = spawnSync(process.execPath, [join(copy, 'bin/omo.js'), '--version'], {
    cwd: fixture, encoding: 'utf8', timeout: 150_000,
    env: { ...process.env, OMO_RUNTIME: 'node', SENPI_RUNTIME: 'node' },
  });
  // Then: startup fails before an engine or session is admitted.
  assert.equal(started.error, undefined);
  assert.equal(started.status, 1);
  assert.equal(started.stdout, '');
});

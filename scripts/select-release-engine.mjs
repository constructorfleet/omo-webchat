#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { engineTargets, readEngineRelease, verifyCompanion } from '../npm/engine-release.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { values } = parseArgs({ options: {
  artifacts: { type: 'string' }, target: { type: 'string' }, output: { type: 'string' },
} });
assert.ok(values.artifacts && values.target, '--artifacts and --target required');
const lock = JSON.parse(await readFile(join(root, 'engine/lock.json'), 'utf8'));
const policy = JSON.parse(await readFile(join(root, 'internal/omorpc/approved_runtime.json'), 'utf8'));
assert.ok(process.env.OMO_VERSION === undefined || process.env.OMO_VERSION === lock.omo.version, 'OMO_VERSION override differs from sealed release');
const version = JSON.parse(await readFile(join(root, '.release-please-manifest.json'), 'utf8'))['.'];
const artifacts = resolve(values.artifacts);
const catalog = JSON.parse(await readFile(join(artifacts, 'engine-release.json'), 'utf8'));
const release = await readEngineRelease(artifacts, { root, lock, policy, version,
  targets: values.target === 'all' ? engineTargets : catalog.targets.map(row => row.target) });
async function writePolicy(output, row) {
  const approved = row.target === policy.target ? policy
    : JSON.parse(await readFile(join(root, 'engine/approved-runtime', `${row.target}.json`), 'utf8'));
  const policyFile = join(output, 'approved-runtime.json');
  await writeFile(policyFile, JSON.stringify({ ...approved, manifestSha256: row.manifestSha256 }));
  await writeFile(join(output, 'overlay.json'), JSON.stringify({ Replace: {
    [join(root, 'internal/omorpc/approved_runtime.json')]: policyFile,
  } }));
}
if (values.target === 'all' && values.output) {
  const output = resolve(values.output);
  await mkdir(output);
  for (const row of release.targets) {
    const target = row.target.replace('win32', 'windows').replace('-x64', '_amd64').replace('-arm64', '_arm64');
    const directory = join(output, target);
    await mkdir(directory);
    await writePolicy(directory, row);
  }
}
if (values.target !== 'all') {
  assert.equal(values.target, `${process.platform}-${process.arch}`, 'native selection required');
  const row = release.targets.find(row => row.target === values.target);
  assert.ok(row, 'matching sealed companion missing');
  await verifyCompanion(artifacts, row);
  if (values.output) {
    const output = resolve(values.output);
    await mkdir(output); // An existing installation is never overwritten.
    const result = spawnSync('tar', ['-xzpf', join(artifacts, row.engine.file), '-C', output], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    await writePolicy(output, row);
  }
}
console.log(JSON.stringify({ verified: true, version, targets: release.targets.map(row => row.target) }));

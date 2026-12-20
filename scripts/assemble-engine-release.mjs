#!/usr/bin/env node
import assert from 'node:assert/strict';
import { chmod, cp, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { engineTargets, readEngineRelease, verifyCompanion } from '../npm/engine-release.mjs';
import { sha256 } from './engine-seal.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { inputs: { type: 'string' }, output: { type: 'string' } } });
assert.ok(values.inputs && values.output, '--inputs and --output are required');
const inputs = resolve(values.inputs);
const output = resolve(values.output);
await lstat(output).then(() => assert.fail('immutable release output already exists'), error => {
  if (error.code !== 'ENOENT') throw error;
});

const version = JSON.parse(await readFile(join(root, '.release-please-manifest.json'), 'utf8'))['.'];
const lock = JSON.parse(await readFile(join(root, 'engine/lock.json'), 'utf8'));
const rows = [];
const auxiliary = [];
const buildTools = {};
let sourceCommit;
let upstreamCommit;
let sourceSnapshot;
await mkdir(output, { recursive: true });

for (const target of engineTargets) {
  const directory = join(inputs, `engine-target-${target}`);
  const release = JSON.parse(await readFile(join(directory, 'engine-release.json'), 'utf8'));
  assert.equal(release.version, version, `${target} release version mismatch`);
  assert.equal(release.targets.length, 1, `${target} build must contain exactly one target`);
  const [row] = release.targets;
  assert.equal(row.target, target, 'native build target mismatch');
  assert.equal(release.upstreamCommit, lock.webchat.commit, `${target} upstream lock mismatch`);
  if (sourceCommit === undefined) sourceCommit = release.sourceCommit;
  assert.equal(release.sourceCommit, sourceCommit, `${target} source commit mismatch`);
  if (upstreamCommit === undefined) upstreamCommit = release.upstreamCommit;
  if (sourceSnapshot === undefined) sourceSnapshot = await readFile(join(directory, 'source-snapshot.json'));
  buildTools[target] = release.buildTools;

  for (const name of [row.engine.file, row.server.file, row.manifest.file, row.parent.file]) {
    await cp(join(directory, name), join(output, name));
  }
  for (const entry of release.auxiliary) {
    const destination = join(output, entry.file);
    await cp(join(directory, entry.file), destination);
    assert.equal(sha256(await readFile(destination)), entry.sha256, `auxiliary artifact digest mismatch: ${entry.file}`);
    auxiliary.push(entry);
  }
  rows.push(row);
}

rows.sort((left, right) => left.target.localeCompare(right.target, 'en'));
auxiliary.sort((left, right) => left.file.localeCompare(right.file, 'en'));
await writeFile(join(output, 'source-snapshot.json'), sourceSnapshot);
const release = {
  schemaVersion: 1,
  version,
  sourceCommit,
  upstreamCommit,
  targets: rows,
  auxiliary,
  buildTools,
  nativePlatformsUnverified: [],
};
await writeFile(join(output, 'engine-release.json'), `${JSON.stringify(release, null, 2)}\n`);
const names = [
  ...rows.flatMap(row => [row.engine.file, row.server.file, row.manifest.file, row.parent.file]),
  ...auxiliary.map(entry => entry.file),
  'engine-release.json',
  'source-snapshot.json',
];
const checksums = await Promise.all(names.sort().map(async file => `${sha256(await readFile(join(output, file)))}  ${file}\n`));
await writeFile(join(output, 'checksums.txt'), checksums.join(''));

const accepted = await readEngineRelease(output, { root, lock, version, targets: engineTargets });
assert.deepEqual(accepted.targets.map(row => row.target).sort(), [...engineTargets].sort());
for (const row of accepted.targets) await verifyCompanion(output, row);
for (const file of await readdir(output)) await chmod(join(output, file), 0o444);
console.log(JSON.stringify({ output, version, sourceCommit, targets: accepted.targets.map(row => row.target) }));

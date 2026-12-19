#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { inventory, sha256 } from './engine-seal.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function bunPath() {
  const command = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = spawnSync(command, ['bun'], { encoding: 'utf8' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, 'Bun executable unavailable');
  return result.stdout.split(/\r?\n/, 1)[0].trim();
}

export async function captureEngineProfile({ root, inputs, target }) {
  const lock = JSON.parse(await readFile(join(root, 'engine/lock.json'), 'utf8'));
  const nativeTarget = `${process.platform}-${process.arch === 'x64' ? 'x64' : process.arch}`;
  assert.match(target, /^(darwin|linux|win32)-(x64|arm64)$/, `unsupported engine target: ${target}`);
  assert.equal(target, nativeTarget, 'native target profile required');
  assert.equal(process.version, lock.tools.node.version, 'Node toolchain drift');
  const bun = spawnSync('bun', ['--version'], { cwd: inputs, encoding: 'utf8' });
  if (bun.error) throw bun.error;
  assert.equal(bun.status, 0, 'Bun executable unavailable');
  assert.equal(bun.stdout.trim(), lock.tools.bun.version, 'Bun toolchain drift');

  const stagingSnapshots = {};
  for (const source of [lock.omo, lock.senpi]) {
    stagingSnapshots[source.key] = sha256(Buffer.from(JSON.stringify(
      await inventory(join(inputs, 'patched', source.key)),
    )));
  }
  return {
    schemaVersion: 1,
    target,
    tools: {
      node: { version: process.version, sha256: sha256(await readFile(await realpath(process.execPath))) },
      bun: { version: bun.stdout.trim(), sha256: sha256(await readFile(await realpath(bunPath()))) },
    },
    stagingSnapshots,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    target: { type: 'string' }, inputs: { type: 'string' }, output: { type: 'string' },
  } });
  assert.ok(values.target && values.output, '--target and --output are required');
  const inputs = resolve(values.inputs ?? process.env.OMO_ENGINE_INPUTS ?? join(root, '.omo/engine-inputs'));
  const profile = await captureEngineProfile({ root, inputs, target: values.target });
  const output = resolve(values.output);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(profile, null, 2)}\n`);
  console.log(JSON.stringify({ output, target: profile.target }));
}

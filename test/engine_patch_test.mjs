import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyEnginePatch } from '../scripts/build-engine.mjs';

test('refuses a drifted patch preimage instead of applying with fuzz', async t => {
  const fixture = await mkdtemp(join(tmpdir(), 'engine-patch-preimage-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const source = join(fixture, 'source');
  await mkdir(source);
  const sourceFile = join(source, 'source.txt');
  const original = 'before\nold\nstale-after\n';
  await writeFile(sourceFile, original);
  const patch = join(fixture, 'preimage.patch');
  await writeFile(patch, [
    '--- a/source.txt',
    '+++ b/source.txt',
    '@@ -1,3 +1,3 @@',
    ' before',
    '-old',
    '+new',
    ' after',
    '',
  ].join('\n'));

  assert.throws(() => applyEnginePatch(patch, source), /patch failed \(1\/null\)/);
  assert.equal(await readFile(sourceFile, 'utf8'), original);
});

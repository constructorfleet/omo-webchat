import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const boundary = '/projects/omo-webchat/.omo';
const runner = new URL('./qa/runtime-vm.mjs', import.meta.url).pathname;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function fixture(t) {
  const parent = path.join(boundary, 'tmp/issue-140/node20-96060aa/tmp');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(path.join(parent, 'vm-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'kernel'), 'verified bytes');
  const lock = { version: 1, files: [{ path: 'kernel', sha256: hash('verified bytes') }] };
  await writeFile(path.join(root, 'lock.json'), JSON.stringify(lock));
  return root;
}

function run(root, evidence, options = []) {
  return exec(process.execPath, [runner, '--scenario', 'verify-inputs', '--root', root,
    '--lock', path.join(root, 'lock.json'), '--evidence-dir', evidence, ...options], { timeout: 10_000 });
}

function refuses(code) {
  return (error) => {
    assert.equal(error.code, 1);
    assert.equal(JSON.parse(error.stderr).code, code);
    return true;
  };
}

test('refuses a changed input when its digest differs from the lock', async (t) => {
  // Given a locked file altered after sealing.
  const root = await fixture(t);
  await writeFile(path.join(root, 'kernel'), 'altered bytes');
  // When the public CLI verifies the inputs, then it refuses the digest.
  await assert.rejects(run(root, path.join(root, 'evidence')), refuses('INPUT_DIGEST'));
});

test('refuses an output root when it escapes the containment boundary', async (t) => {
  // Given valid inputs and an output path outside .omo; no outside fixture is created.
  const root = await fixture(t);
  // When the CLI is invoked, then it refuses before any output creation.
  await assert.rejects(run(root, '/projects/omo-webchat/node20-forbidden'), refuses('PATH_ESCAPE'));
});

test('refuses an output root when a symlink redirects it outside the boundary', async (t) => {
  // Given an otherwise contained output path with an escaping ancestor.
  const root = await fixture(t);
  await symlink('/projects/omo-webchat', path.join(root, 'escape'));
  // When the CLI is invoked, then canonical containment refuses it.
  await assert.rejects(run(root, path.join(root, 'escape/node20-forbidden')), refuses('PATH_ESCAPE'));
});

test('accepts locked bytes when all inputs and outputs are contained', async (t) => {
  // Given an unmodified file and a contained output directory.
  const root = await fixture(t);
  // When the public CLI verifies the inputs.
  const result = await run(root, path.join(root, 'evidence'));
  // Then the machine-consumed result records the checked digest.
  assert.equal(JSON.parse(result.stdout).status, 'VERIFIED');
  const receipt = JSON.parse(await readFile(path.join(root, 'evidence/verified-inputs.json'), 'utf8'));
  assert.equal(receipt.files[0].sha256, hash('verified bytes'));
  assert.deepEqual(receipt.vm, { vcpuCount: 1, tcgThread: 'single', cpuModel: 'qemu64' });
});

test('records the selected TCG virtual CPU configuration', async (t) => {
  const root = await fixture(t);
  const evidence = path.join(root, 'evidence');
  await run(root, evidence, ['--vcpu-count', '32', '--tcg-thread', 'multi', '--cpu-model', 'max']);
  const receipt = JSON.parse(await readFile(path.join(evidence, 'verified-inputs.json'), 'utf8'));
  assert.deepEqual(receipt.vm, { vcpuCount: 32, tcgThread: 'multi', cpuModel: 'max' });
});

test('refuses invalid virtual CPU settings before boot', async (t) => {
  const root = await fixture(t);
  await assert.rejects(
    run(root, path.join(root, 'evidence'), ['--vcpu-count', '33']),
    refuses('VM_CONFIG'),
  );
  await assert.rejects(
    run(root, path.join(root, 'evidence'), ['--tcg-thread', 'unsafe']),
    refuses('VM_CONFIG'),
  );
  await assert.rejects(
    run(root, path.join(root, 'evidence'), ['--cpu-model', 'host']),
    refuses('VM_CONFIG'),
  );
});

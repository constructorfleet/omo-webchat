import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, copyFile, link, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertOmoPath, OMO_ROOT } from './release-server-consumer.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const selector = fileURLToPath(new URL('../../scripts/select-release-engine.mjs', import.meta.url));
const worktree = fileURLToPath(new URL('../..', import.meta.url));

export async function verifyNegativeMatrix({ artifacts, target, fixture, evidence }) {
  assertOmoPath(artifacts, 'negative-matrix release');
  assertOmoPath(fixture, 'negative-matrix fixture');
  assertOmoPath(evidence, 'negative-matrix evidence');
  const originalArchive = join(artifacts, target.engine.file);
  const originalArchiveSha = hash(await readFile(originalArchive));
  const cases = [];

  async function reject({ name, expected, mutate, copyEngine = false }) {
    const directory = join(fixture, 'negative', name);
    assertOmoPath(directory);
    await mkdir(directory, { recursive: true });
    try {
      const catalog = JSON.parse(await readFile(join(artifacts, 'engine-release.json'), 'utf8'));
      const row = catalog.targets.find(entry => entry.target === target.target);
      await writeFile(join(directory, 'engine-release.json'), `${JSON.stringify(catalog, null, 2)}\n`, { mode: 0o600 });
      await writeFile(join(directory, row.manifest.file), await readFile(join(artifacts, row.manifest.file)), { mode: 0o600 });
      await link(join(artifacts, row.parent.file), join(directory, row.parent.file));
      await link(join(artifacts, row.server.file), join(directory, row.server.file));
      if (copyEngine) await copyFile(originalArchive, join(directory, row.engine.file));
      else await link(originalArchive, join(directory, row.engine.file));
      await mutate({ directory, catalog, row });
      await writeFile(join(directory, 'engine-release.json'), `${JSON.stringify(catalog, null, 2)}\n`);

      const selection = spawnSync(process.execPath, [selector, '--artifacts', directory, '--target', target.target], {
        cwd: worktree, env: process.env, encoding: 'utf8', timeout: 120_000,
      });
      assert.equal(selection.error, undefined);
      const output = `${selection.stdout ?? ''}${selection.stderr ?? ''}`;
      assert.equal(selection.status, 1, `${name} was accepted by the release selector: ${output}`);
      assert.match(output, expected, `${name} refused for an unexpected reason: ${output}`);
      cases.push(name);
      await writeFile(join(evidence, `negative-${name}.json`), JSON.stringify({
        scenario: name, status: 'REFUSED', reason: expected.source, selectorExitCode: selection.status,
        output, fixtureRemoved: directory,
      }, null, 2));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  async function changeManifest(directory, row, change) {
    const path = join(directory, row.manifest.file);
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    change(manifest);
    const bytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(path, bytes);
    row.manifestSha256 = hash(bytes);
  }

  async function rewriteEngine(directory, row, change) {
    const extracted = join(directory, 'extracted');
    assertOmoPath(extracted);
    await mkdir(extracted);
    const unpacked = spawnSync('tar', ['-xzpf', join(directory, row.engine.file), '-C', extracted], { encoding: 'utf8' });
    assert.equal(unpacked.status, 0, unpacked.stderr);
    await change(join(extracted, 'engine'));
    const replacement = join(directory, 'replacement.tar.gz');
    const packed = spawnSync('tar', [
      '-czf', replacement, '--transform=flags=rh;s,^\\.,engine,', '-C', join(extracted, 'engine'), '.',
    ], { encoding: 'utf8' });
    assert.equal(packed.status, 0, packed.stderr);
    await rename(replacement, join(directory, row.engine.file));
    row.engine.sha256 = hash(await readFile(join(directory, row.engine.file)));
  }

  await reject({
    name: 'wrong-release-tag',
    expected: /engine\/webchat release mismatch/,
    mutate: ({ catalog }) => { catalog.version = '0.11.1'; },
  });
  await reject({
    name: 'wrong-omo-source',
    expected: /OMO source or patch mismatch/,
    mutate: ({ directory, row }) => changeManifest(directory, row, manifest => { manifest.omo.commit = '0'.repeat(40); }),
  });
  await reject({
    name: 'wrong-senpi-source',
    expected: /Senpi source or patch mismatch/,
    mutate: ({ directory, row }) => changeManifest(directory, row, manifest => { manifest.senpi.commit = '0'.repeat(40); }),
  });
  await reject({
    name: 'wrong-target',
    expected: /omo-webchat_engine_darwin_arm64/,
    mutate: ({ row }) => { row.target = 'darwin-arm64'; },
  });
  await reject({
    name: 'wrong-manifest-digest',
    expected: /engine manifest digest mismatch/,
    mutate: ({ row }) => { row.manifestSha256 = '0'.repeat(64); },
  });
  await reject({
    name: 'changed-senpi-dependency',
    expected: /sealed engine payload drift/,
    copyEngine: true,
    mutate: async ({ directory, row }) => rewriteEngine(directory, row, async engine => {
      const manifest = JSON.parse(await readFile(join(engine, 'engine-manifest.json'), 'utf8'));
      const dependency = Object.keys(manifest.files).find(path =>
        path.includes('senpi-codemode') && path.endsWith('/src/output/output-meta.ts'));
      assert.ok(dependency, 'sealed engine omits Senpi CodeMode source');
      const file = join(engine, dependency);
      await chmod(file, 0o600);
      await writeFile(file, Buffer.concat([await readFile(file), Buffer.from('\nnegative matrix mutation\n')]));
    }),
  });
  await reject({
    name: 'patch-stamp-only',
    expected: /release changed sealed engine content/,
    copyEngine: true,
    mutate: async ({ directory, row }) => {
      let runtimePath;
      await rewriteEngine(directory, row, async engine => {
        const manifestPath = join(engine, 'engine-manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
        runtimePath = Object.keys(manifest.files).find(path =>
          path.startsWith('.dependencies/') && path.endsWith('/dist/bundle/runtime-manifest.json'));
        assert.ok(runtimePath, 'sealed engine omits its Senpi runtime manifest');
        const runtimeFile = join(engine, runtimePath);
        const runtime = JSON.parse(await readFile(runtimeFile, 'utf8'));
        runtime.buildId = '0'.repeat(64);
        await chmod(runtimeFile, 0o600);
        await writeFile(runtimeFile, `${JSON.stringify(runtime, null, 2)}\n`);
        manifest.loadedRuntime.buildId = runtime.buildId;
        manifest.files[runtimePath].sha256 = hash(await readFile(runtimeFile));
        await chmod(manifestPath, 0o600);
        await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      });
      assert.ok(runtimePath);
      const engine = join(directory, 'extracted/engine');
      const engineManifest = JSON.parse(await readFile(join(engine, 'engine-manifest.json'), 'utf8'));
      await changeManifest(directory, row, release => {
        release.loadedRuntime.buildId = engineManifest.loadedRuntime.buildId;
        release.files[runtimePath].sha256 = engineManifest.files[runtimePath].sha256;
      });
    },
  });

  assert.equal(hash(await readFile(originalArchive)), originalArchiveSha, 'negative fixtures changed the approved engine archive');

  const patchTest = spawnSync(process.execPath, ['--test', join(worktree, 'test/engine_patch_test.mjs')], {
    cwd: worktree, env: process.env, encoding: 'utf8', timeout: 60_000,
  });
  assert.equal(patchTest.status, 0, patchTest.stderr || patchTest.stdout);
  await writeFile(join(evidence, 'negative-patch-preimage.json'), JSON.stringify({
    status: 'PASS', command: 'node --test test/engine_patch_test.mjs',
    stdout: patchTest.stdout, stderr: patchTest.stderr,
  }, null, 2));

  const stageRoot = join(fixture, 'negative', 'failed-staging');
  const fakeBin = join(stageRoot, 'bin');
  const marker = join(stageRoot, 'go-invoked');
  const engineInput = join(OMO_ROOT, 'build/issue-140/engine/24a83cca/node15-fixed-v1/linux-x64');
  const output = join(stageRoot, 'release');
  assertOmoPath(engineInput, 'staging-failure engine');
  await mkdir(fakeBin, { recursive: true });
  await writeFile(join(fakeBin, 'go'),
    `#!/bin/sh\nprintf 'go build reached\\n' > '${marker}'\nprintf 'controlled go build failure\\n' >&2\nexit 73\n`,
    { mode: 0o700 });
  const inputManifest = join(engineInput, 'engine-manifest.json');
  const inputSha = hash(await readFile(inputManifest));
  const build = spawnSync(process.execPath, [
    join(worktree, 'scripts/build-release.mjs'), '--target', target.target, '--engine-dir', engineInput, '--output', output,
  ], {
    cwd: worktree,
    env: { ...process.env, PATH: `${fakeBin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}` },
    encoding: 'utf8',
    timeout: 180_000,
  });
  assert.equal(build.error, undefined);
  assert.equal(build.status, 1, `${build.stdout ?? ''}\n${build.stderr ?? ''}`);
  assert.equal(existsSync(marker), true, 'release builder did not reach the staged Go build');
  assert.equal(existsSync(output), false, 'failed staging published a release directory');
  assert.deepEqual((await readdir(stageRoot)).filter(name => name.startsWith('.sealed-release-')), [],
    'failed staging left a partial release directory');
  assert.equal(hash(await readFile(inputManifest)), inputSha, 'failed staging modified the approved engine input');
  await writeFile(join(evidence, 'negative-failed-staging.json'), JSON.stringify({
    status: 'REFUSED', engineArtifactId: target.artifactId, goExit: 73, outputAbsent: true,
    stagingRemoved: true, inputManifestSha256: inputSha,
  }, null, 2));
  await writeFile(join(evidence, 'negative-staging-go-invoked.txt'), await readFile(marker, 'utf8'));
  await rm(stageRoot, { recursive: true });
  assert.equal(hash(await readFile(originalArchive)), originalArchiveSha, 'negative fixtures changed the approved engine archive');
  await writeFile(join(evidence, 'negative-matrix-summary.json'), JSON.stringify({
    status: 'PASS', artifactId: target.artifactId, cases, builderCases: ['invalid-patch-preimage', 'failed-staging'],
    approvedArchiveUnchanged: true,
  }, null, 2));
}

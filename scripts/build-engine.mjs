#!/usr/bin/env node
import assert from 'node:assert/strict';
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { stageDependencies } from './engine-dependencies.mjs';
import { applyTargetProfile, relinkWorkspacePackages, run, validateInputs } from './engine-inputs.mjs';
import { inventory, sha256, verifyEngine } from './engine-seal.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function applyEnginePatch(patchPath, cwd) {
  run('patch', ['--batch', '--forward', '--fuzz=0', '-p1', '-i', patchPath], { cwd });
}

export async function buildEngine(options) {
  const baseLock = JSON.parse(await readFile(join(root, 'engine/lock.json'), 'utf8'));
  const lock = options.targetProfile
    ? applyTargetProfile(baseLock, JSON.parse(await readFile(options.targetProfile, 'utf8')))
    : baseLock;
  const artifactId = await validateInputs({ ...options, root, lock });
  const staging = await mkdtemp(join(options.inputs, `build-${options.target}-`));
  try {
    for (const source of [lock.omo, lock.senpi]) {
      const cwd = join(staging, source.key);
      await cp(join(options.inputs, 'patched', source.key), cwd, { recursive: true, verbatimSymlinks: true });
      await relinkWorkspacePackages(cwd, join(options.inputs, 'patched', source.key));
      for (const patch of source.patches) {
        applyEnginePatch(join(root, 'engine', patch.file), cwd);
      }
    }
    const senpi = join(staging, 'senpi');
    const omo = join(staging, 'omo');
    const env = { ...process.env, WEBCHAT_ENGINE_BUILD_ID: artifactId, OMO_SENPI_BUILD_CONCURRENCY: '4',
      RAYON_NUM_THREADS: '2', SOURCE_DATE_EPOCH: String(lock.sourceDateEpoch) };
    for (const workspace of [
      'chord',
      'tui', 'pty', 'telemetry', 'protocol', 'realm-registry',
      'ai', 'client', 'machine-ops',
      'agent',
    ]) {
      run('bun', ['run', 'build'], { cwd: join(senpi, 'packages', workspace), env });
    }
    run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'packages/coding-agent/tsconfig.build.json'], { cwd: senpi, env });
    run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/coding-agent/tsconfig.build.json'], { cwd: senpi, env });
    run('bun', ['run', 'copy-assets'], { cwd: join(senpi, 'packages', 'coding-agent'), env });
    run(process.execPath, ['scripts/build-coding-agent-bundle.mjs'], { cwd: senpi, env });
    const dependency = join(omo, 'node_modules/@code-yeongyu/senpi');
    await rm(join(dependency, 'dist'), { recursive: true });
    await cp(join(senpi, 'packages/coding-agent/dist'), join(dependency, 'dist'), { recursive: true });
    const published = JSON.parse(await readFile(join(dependency, 'package.json'), 'utf8'));
    const sourceManifest = JSON.parse(await readFile(join(senpi, 'packages/coding-agent/package.json'), 'utf8'));
    published.exports['./workspace-runtime'] = sourceManifest.exports['./workspace-runtime'];
    await writeFile(join(dependency, 'package.json'), `${JSON.stringify(published, null, 2)}\n`);
    run('bun', ['check', '--no-script', '--all', '-p', 'packages/omo-senpi/tsconfig.json'], { cwd: omo, env });
    run('bun', ['build', 'packages/ast-grep-mcp/src/cli.ts', '--outdir', 'packages/ast-grep-mcp/dist', '--target', 'node', '--format', 'esm'], { cwd: omo, env });
    run(process.execPath, ['packages/shared-skills/stage-omowright-runtime.mjs'], { cwd: omo, env });
    const payload = join(staging, 'engine');
    const release = join(staging, 'release-omo');
    await mkdir(payload);
    await mkdir(release);
    run('tar', ['-xzf', join(options.inputs, 'archives', lock.omo.releaseArchive.file), '--strip-components=1', '-C', release], { cwd: staging });
    await cp(join(release, 'package.json'), join(payload, 'package.json'));
    await cp(join(omo, 'packages/omo-native/bin'), join(payload, 'bin'), { recursive: true, filter: path => !path.includes('.test.') });
    run('bun', ['script/build-omo-native.ts', '--output', join(payload, 'plugin')], { cwd: omo, env });
    const installed = await stageDependencies(dependency, payload, omo);
    const codemode = await realpath(join(installed, 'node_modules/@code-yeongyu/senpi-codemode'));
    const [installedCodemode, patchedCodemode] = await Promise.all([
      readFile(join(codemode, 'package.json')).then(JSON.parse),
      readFile(join(senpi, 'packages/senpi-codemode/package.json')).then(JSON.parse),
    ]);
    assert.equal(installedCodemode.name, patchedCodemode.name, 'patched CodeMode package name mismatch');
    assert.equal(installedCodemode.version, patchedCodemode.version, 'patched CodeMode package version mismatch');
    await rm(join(codemode, 'src'), { recursive: true });
    await cp(join(senpi, 'packages/senpi-codemode/src'), join(codemode, 'src'), { recursive: true, verbatimSymlinks: true });
    const prepare = await import(pathToFileURL(join(payload, 'bin/lib/engine-prepare.js')).href);
    prepare.prepareInstalledEngine(installed);
    prepare.writeEnginePreparedStamp(installed, lock.omo.version);
    await chmod(join(payload, 'plugin/daemon-launch-spec.json'), 0o644);
    await cp(join(root, 'scripts/engine-seal.mjs'), join(payload, 'engine-seal.mjs'));
    await writeFile(join(payload, 'engine-verify.mjs'),
      `import { verifyEngine } from './engine-seal.mjs';\nimport { fileURLToPath } from 'node:url';\n` +
      `await verifyEngine(fileURLToPath(new URL('.', import.meta.url)).replace(/\\/$/, ''), '${artifactId}');\n`);
    await writeFile(join(payload, 'BUILD-NOTICE.txt'),
      `webchat ${lock.webchat.version} (${lock.webchat.commit})\n` +
      `omo-ai ${lock.omo.version} (${lock.omo.commit})\nSenpi ${lock.senpi.version} (${lock.senpi.commit})\n` +
      `Carried workspace_runtime_v1 and shared_checkpoint_v1 patches; artifact ${artifactId}.\n` +
      'Managed delegated tasks require registered child profiles; this artifact does not advertise that capability.\n' +
      'Use a matching webchat release to update this distribution. Image-managed shipping remains unchanged.\n' +
      'Upstream licenses and third-party notices remain in plugin/ and dependency packages.\n');
    const loadedRuntime = JSON.parse(await readFile(join(installed, 'dist/bundle/runtime-manifest.json'), 'utf8'));
    const manifest = { schemaVersion: 1, profile: lock.profile, target: options.target, artifactId, webchat: lock.webchat,
      omo: lock.omo, senpi: lock.senpi, tools: lock.tools, sourceDateEpoch: lock.sourceDateEpoch, recipe: lock.recipe,
      capabilities: ['workspace_runtime_v1', 'shared_checkpoint_v1'], loadedRuntime, files: await inventory(payload, { contained: true }) };
    await writeFile(join(payload, 'engine-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    await verifyEngine(payload, artifactId);
    await mkdir(dirname(options.output), { recursive: true });
    // Never replace an immutable consumer artifact in place.
    await rename(payload, options.output);
    return { artifactId, output: options.output, manifestSha256: sha256(await readFile(join(options.output, 'engine-manifest.json'))) };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    target: { type: 'string' }, output: { type: 'string' }, inputs: { type: 'string' },
    'target-profile': { type: 'string' },
  } });
  assert.ok(values.target && values.output, '--target and --output are required');
  const inputs = resolve(values.inputs ?? process.env.OMO_ENGINE_INPUTS ?? join(root, '.omo/engine-inputs'));
  const targetProfile = values['target-profile'] ? resolve(values['target-profile']) : undefined;
  console.log(JSON.stringify(await buildEngine({ target: values.target, targetProfile, output: resolve(values.output), inputs })));
}

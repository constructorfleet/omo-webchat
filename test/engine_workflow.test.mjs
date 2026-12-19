import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineTargets } from '../npm/engine-release.mjs';
import { applyTargetProfile } from '../scripts/engine-inputs.mjs';
import { installEngineDependencies } from '../scripts/install-engine-dependencies.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const workflow = name => {
  const parsed = Bun.YAML.parse(readFileSync(path.join(root, '.github/workflows', name), 'utf8'));
  if (parsed.on === undefined && parsed.true !== undefined) {
    parsed.on = parsed.true;
    delete parsed.true;
  }
  return parsed;
};
const stepsWith = (job, action) => (job.steps ?? []).filter(step => step.uses?.startsWith(`${action}@`));

test('native engine workflow locks, builds and assembles every release target', () => {
  const engine = workflow('engine-build.yaml');
  const target = engine.jobs.build;
  const assembled = engine.jobs.assemble;
  const matrixTargets = target.strategy.matrix.include.map(entry => entry.target).sort();
  const lock = JSON.parse(readFileSync(path.join(root, 'engine/lock.json'), 'utf8'));
  const sourceCheckouts = stepsWith(target, 'actions/checkout').slice(1);

  expect(target['runs-on']).toBe('${{ matrix.runner }}');
  expect(target.strategy['fail-fast']).toBe(false);
  expect(matrixTargets).toEqual([...engineTargets].sort());
  const lineEndingStep = target.steps.find(step => step.name === 'Disable Git line-ending conversion');
  expect(lineEndingStep.shell).toBe('bash');
  expect(lineEndingStep.run).toContain('core.autocrlf false');
  expect(target.steps.indexOf(lineEndingStep)).toBeLessThan(target.steps.indexOf(stepsWith(target, 'actions/checkout')[0]));
  expect(sourceCheckouts.map(step => step.with.repository)).toEqual([lock.omo.repository, lock.senpi.repository]);
  expect(sourceCheckouts.map(step => step.with.ref)).toEqual([lock.omo.commit, lock.senpi.commit]);
  expect(target.steps.find(step => step.name === 'Confirm the selected source commit').shell).toBe('bash');
  expect(target.steps.find(step => step.name === 'Record the native target lock profile').shell).toBe('bash');
  expect(target.steps.find(step => step.name === 'Build the sealed engine on its native runner').shell).toBe('bash');
  expect(target.steps.find(step => step.name === 'Test native input staging and workspace links').run)
    .toBe('node --test test/engine_input_staging_test.mjs');
  const senpiInstall = target.steps.find(step => step.name === 'Install pinned Senpi source dependencies');
  expect(senpiInstall.shell).toBe('bash');
  expect(senpiInstall.env.ENGINE_TARGET).toBe('${{ matrix.target }}');
  expect(senpiInstall.run).toContain('scripts/install-engine-dependencies.mjs');
  const seedIndex = target.steps.findIndex(step => step.name === 'Stage source paths before dependency lifecycle scripts');
  const omoInstallIndex = target.steps.findIndex(step => step.name === 'Install pinned OMO source dependencies');
  const senpiInstallIndex = target.steps.findIndex(step => step.name === 'Install pinned Senpi source dependencies');
  const refreshIndex = target.steps.findIndex(step => step.name === 'Refresh staged trees with installed dependencies');
  expect(seedIndex).toBeLessThan(omoInstallIndex);
  expect(seedIndex).toBeLessThan(senpiInstallIndex);
  expect(refreshIndex).toBeGreaterThan(senpiInstallIndex);
  expect(target.steps.some(step => step.run?.includes('capture-engine-profile.mjs'))).toBe(true);
  expect(target.steps.some(step => step.run?.includes('scripts/build-engine.mjs'))).toBe(true);
  expect(target.steps.some(step => step.run?.includes('scripts/build-release.mjs'))).toBe(true);
  expect(assembled.needs).toEqual(['build']);
  expect(stepsWith(assembled, 'actions/download-artifact')[0].with.pattern).toBe('engine-target-*');
  expect(assembled.steps.some(step => step.run?.includes('scripts/assemble-engine-release.mjs'))).toBe(true);
  expect(assembled.outputs['artifact-id']).toBe('${{ steps.artifacts.outputs.artifact-id }}');
  expect(engine.on.workflow_call.outputs['artifact-id'].value).toBe('${{ jobs.assemble.outputs.artifact-id }}');
});

test('native target profiles capture staging digests while keeping toolchains pinned', () => {
  const lock = JSON.parse(readFileSync(path.join(root, 'engine/lock.json'), 'utf8'));
  const profile = {
    schemaVersion: 1,
    target: lock.target,
    tools: lock.tools,
    stagingSnapshots: { omo: 'a'.repeat(64), senpi: 'b'.repeat(64) },
  };

  const resolved = applyTargetProfile(lock, profile);
  expect(resolved.omo.stagingSnapshot).toBe(profile.stagingSnapshots.omo);
  expect(resolved.senpi.stagingSnapshot).toBe(profile.stagingSnapshots.senpi);
  expect(() => applyTargetProfile(lock, {
    ...profile,
    tools: { ...profile.tools, node: { ...profile.tools.node, sha256: '0'.repeat(64) } },
  })).toThrow('checked-in native toolchain profile changed');
});

test('Windows ARM dependency install skips canvas scripts and restores its manifest', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'engine-install-policy-'));
  const packagePath = path.join(project, 'package.json');
  const original = `${JSON.stringify({
    name: 'install-policy-fixture',
    version: '1.0.0',
    trustedDependencies: ['canvas', 'esbuild'],
  }, null, 2)}\n`;
  await fs.writeFile(packagePath, original);
  try {
    let installedManifest;
    await installEngineDependencies(project, 'win32-arm64', async cwd => {
      expect(cwd).toBe(project);
      installedManifest = JSON.parse(await fs.readFile(packagePath, 'utf8'));
    });
    expect(installedManifest.ignoreScripts).toEqual(['canvas']);
    expect(installedManifest.trustedDependencies).toEqual(['canvas', 'esbuild']);
    expect(await fs.readFile(packagePath, 'utf8')).toBe(original);
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
});

test('package, container and image consumers use the producer output for their source', () => {
  const packages = workflow('package-ci.yaml');
  const container = workflow('container-e2e.yaml');
  const releasePlease = workflow('release-please.yaml');
  const consumers = [
    [packages.jobs.build, packages.jobs.engine],
    [container.jobs.row37, container.jobs.engine],
    [releasePlease.jobs.image, releasePlease.jobs.engine],
  ];

  expect(packages.jobs.engine.uses).toBe('./.github/workflows/engine-build.yaml');
  expect(packages.jobs.build.needs).toEqual(['contracts', 'engine']);
  expect(releasePlease.jobs.engine.with['source-commit']).toBe('${{ needs.release-please.outputs.sha }}');
  expect(container.jobs.row37.needs).toEqual(['engine']);
  for (const [consumer, producer] of consumers) {
    const download = stepsWith(consumer, 'actions/download-artifact')[0];
    expect(download.with['artifact-ids']).toBe('${{ needs.engine.outputs.artifact-id }}');
    expect(download.with['run-id']).toBeUndefined();
    expect(producer.uses).toBe('./.github/workflows/engine-build.yaml');
  }
  expect(JSON.stringify([packages, container, releasePlease])).not.toContain('SEALED_ENGINE_ARTIFACT_ID');
  expect(JSON.stringify([packages, container, releasePlease])).not.toContain('SEALED_ENGINE_RUN_ID');
});

test('only the final release package step creates package artifacts', () => {
  const packages = workflow('package-ci.yaml');
  const releasePlease = workflow('release-please.yaml');
  const release = workflow('release.yaml');
  const build = packages.jobs.build;

  expect(stepsWith(build, 'goreleaser/goreleaser-action')).toHaveLength(1);
  expect(build.steps.filter(step => step.run?.includes('npm/release.mjs pack --out'))).toHaveLength(1);
  expect(stepsWith(build, 'actions/upload-artifact')[0].with.name).toBe('release-packages-${{ github.run_id }}-${{ github.run_attempt }}');
  expect(release.jobs.validate.uses).toBe('./.github/workflows/package-ci.yaml');
  expect(release.jobs.publish.needs).toEqual(['validate']);
  expect(releasePlease.jobs.image.needs).toEqual(['release-please', 'engine']);
});

#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, cp, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { applyTargetProfile } from './engine-inputs.mjs';
import { inventory, verifyEngine } from './engine-seal.mjs';
import { digest, engineAsset, readEngineRelease, releaseManifest, serverAsset, sourceLockDigest, verifyCompanion } from '../npm/engine-release.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { values } = parseArgs({ options: {
  target: { type: 'string' }, 'engine-dir': { type: 'string' }, output: { type: 'string' },
  'target-profile': { type: 'string' },
} });
assert.equal(values.target, `${process.platform}-${process.arch}`, 'native release build required');
assert.ok(values['engine-dir'] && values.output, '--engine-dir and --output required');
const output = resolve(values.output);
await lstat(output).then(() => assert.fail('immutable release output already exists'), error => { if (error.code !== 'ENOENT') throw error; });
const baseLock = JSON.parse(await readFile(join(root, 'engine/lock.json'), 'utf8'));
const targetProfile = values['target-profile']
  ? JSON.parse(await readFile(resolve(values['target-profile']), 'utf8'))
  : {
    schemaVersion: 1,
    target: baseLock.target,
    tools: baseLock.tools,
    stagingSnapshots: { omo: baseLock.omo.stagingSnapshot, senpi: baseLock.senpi.stagingSnapshot },
  };
const lock = applyTargetProfile(baseLock, targetProfile);
const version = JSON.parse(await readFile(join(root, '.release-please-manifest.json'), 'utf8'))['.'];
assert.equal(version, lock.webchat.version);
assert.equal(JSON.parse(await readFile(join(root, 'npm/cli/package.json'), 'utf8')).version, version);
const engineDir = resolve(values['engine-dir']);
const engine = await verifyEngine(engineDir, digest(Buffer.from(JSON.stringify(lock))));
const parentBytes = await readFile(join(engineDir, 'engine-manifest.json'));
const parentManifestSha256 = digest(parentBytes);
const policy = {
  manifestSha256: parentManifestSha256,
  lockSha256: await sourceLockDigest(root),
  targetProfileSha256: digest(Buffer.from(JSON.stringify(targetProfile))),
  target: values.target.replace(/^win32-/, 'windows-'),
  identity: {
    artifactId: engine.artifactId,
    profileVersion: 1,
    omoVersion: engine.omo.version,
    omoSource: engine.omo.commit,
    senpiVersion: engine.senpi.version,
    senpiSource: engine.senpi.commit,
  },
};
if (!values['target-profile']) {
  const checkedInPolicy = JSON.parse(await readFile(join(root, 'internal/omorpc/approved_runtime.json'), 'utf8'));
  assert.deepEqual(policy, checkedInPolicy, 'checked-in runtime approval differs from the built engine');
}
for (const key of ['omo', 'senpi', 'recipe', 'tools']) assert.deepEqual(engine[key], lock[key], `${key} differs from accepted patch stack`);
assert.equal(engine.target, values.target);
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}
await mkdir(dirname(output), { recursive: true });
const staging = await mkdtemp(join(dirname(output), '.sealed-release-'));
try {
  const payload = join(staging, 'server');
  const artifacts = join(staging, 'artifacts');
  await mkdir(payload);
  await mkdir(artifacts);
  const serverBinary = `omo-webchat${process.platform === 'win32' ? '.exe' : ''}`;
  const sourceFiles = {};
  const sourceNames = run('git', ['ls-files', '--cached', '--others', '--exclude-standard']).split('\n');
  for (const file of sourceNames) {
    const info = await lstat(join(root, file));
    if (info.isFile()) sourceFiles[file] = digest(await readFile(join(root, file)));
  }
  const releaseEngine = join(staging, 'engine');
  await cp(engineDir, releaseEngine, { recursive: true, verbatimSymlinks: true });
  await chmod(releaseEngine, 0o755);
  for (const entry of await readdir(releaseEngine, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const file = join(entry.parentPath, entry.name);
    await chmod(file, entry.isDirectory() || (await lstat(file)).mode & 0o111 ? 0o755 : 0o644);
  }
  const sealed = releaseManifest(engine, policy.manifestSha256);
  assert.deepEqual(await inventory(releaseEngine, { contained: true, exclude: ['engine-manifest.json'] }), sealed.files);
  const sealedBytes = JSON.stringify(sealed, null, 2) + '\n';
  await writeFile(join(releaseEngine, 'engine-manifest.json'), sealedBytes);
  const releasePolicy = { ...policy, manifestSha256: digest(sealedBytes) };
  const policyPath = join(staging, 'approved-runtime.json');
  await writeFile(policyPath, JSON.stringify(releasePolicy));
  const overlay = join(staging, 'overlay.json');
  await writeFile(overlay, JSON.stringify({ Replace: { [join(root, 'internal/omorpc/approved_runtime.json')]: policyPath } }));
  // Bind the derived release seal without editing shared Go/runtime sources.
  run('go', ['build', `-overlay=${overlay}`, '-trimpath', '-ldflags=-s -w', '-o', join(payload, serverBinary), './cmd/server'], { env: { ...process.env, CGO_ENABLED: '0' } });
  for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) await copyFile(join(root, name), join(payload, name));
  const suffix = values.target.replace('-x64', '_amd64').replace('-arm64', '_arm64');
  const serverFile = serverAsset(values.target);
  if (process.platform === 'win32') {
    const archive = join(artifacts, serverFile);
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$files = Get-ChildItem -LiteralPath $env:RELEASE_PAYLOAD -File | ForEach-Object { $_.FullName }; ' +
      'Compress-Archive -LiteralPath $files -DestinationPath $env:RELEASE_ARCHIVE -CompressionLevel Optimal -Force'],
    { env: { ...process.env, RELEASE_PAYLOAD: payload, RELEASE_ARCHIVE: archive } });
  } else {
    run('tar', ['-czf', join(artifacts, serverFile), '-C', payload, serverBinary, 'LICENSE', 'THIRD_PARTY_NOTICES.md']);
  }
  const companionFile = engineAsset(values.target);
  run('tar', ['-czf', join(artifacts, companionFile), '-C', staging, 'engine']);
  const manifestFile = `${values.target}.engine-manifest.json`;
  await copyFile(join(releaseEngine, 'engine-manifest.json'), join(artifacts, manifestFile));
  const parentFile = `${values.target}.engine-parent.json`;
  await copyFile(join(engineDir, 'engine-manifest.json'), join(artifacts, parentFile));
  const row = { target: values.target, artifactId: engine.artifactId, targetProfile, approval: policy,
    manifestSha256: releasePolicy.manifestSha256,
    parentManifestSha256: policy.manifestSha256, parent: { file: parentFile }, manifest: { file: manifestFile },
    engine: { file: companionFile, sha256: digest(await readFile(join(artifacts, companionFile))) },
    server: { file: serverFile, sha256: digest(await readFile(join(artifacts, serverFile))) } };
  const auxiliary = [];
  if (process.platform === 'linux') {
    run('go', ['build', `-overlay=${overlay}`, '-trimpath', '-ldflags=-s -w', '-o', join(payload, 'omo-webchat-supervisor'), './cmd/omo-webchat-supervisor'], { env: { ...process.env, CGO_ENABLED: '0' } });
    const file = `omo-webchat_supervisor_${suffix}.tar.gz`;
    run('tar', ['-czf', join(artifacts, file), '-C', payload, 'omo-webchat-supervisor', 'LICENSE', 'THIRD_PARTY_NOTICES.md']);
    auxiliary.push({ file, sha256: digest(await readFile(join(artifacts, file))) });
  }
  const sourceCommit = run('git', ['rev-parse', 'HEAD']);
  const manifest = { schemaVersion: 1, version, sourceCommit, upstreamCommit: lock.webchat.commit, targets: [row], auxiliary,
    buildTools: { node: process.version, go: run('go', ['version']) },
    nativePlatformsUnverified: ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'win32-x64', 'win32-arm64'] };
  await writeFile(join(artifacts, 'engine-release.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(join(artifacts, 'source-snapshot.json'), JSON.stringify({ sourceCommit, upstreamCommit: lock.webchat.commit, files: sourceFiles, frontend: await inventory(join(root, 'frontend/dist')) }, null, 2) + '\n');
  await copyFile(policyPath, join(artifacts, 'approved-runtime.json'));
  await writeFile(join(artifacts, 'checksums.txt'), [row.engine, row.server, ...auxiliary,
    ...await Promise.all(['engine-release.json', 'source-snapshot.json', 'approved-runtime.json', manifestFile, parentFile].map(async file => ({ file, sha256: digest(await readFile(join(artifacts, file))) })))
  ].map(entry => `${entry.sha256}  ${entry.file}\n`).join(''));
  await readEngineRelease(artifacts, { root, version, lock, targets: [values.target] });
  await verifyCompanion(artifacts, row);
  for (const file of await readdir(artifacts)) await chmod(join(artifacts, file), 0o444);
  await rename(artifacts, output);
  await chmod(output, 0o555);
  console.log(JSON.stringify({ output, version, artifactId: row.artifactId, manifestSha256: row.manifestSha256 }));
} finally {
  await rm(staging, { recursive: true, force: true });
}

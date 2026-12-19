import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export const engineTargets = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'win32-x64', 'win32-arm64'];
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export async function sourceLockDigest(root) {
  const source = await readFile(join(root, 'engine/lock.json'), 'utf8');
  return digest(Buffer.from(source.replace(/\r\n/g, '\n')));
}
export const engineAsset = target => `omo-webchat_engine_${target.replace('win32', 'windows').replace('-x64', '_amd64').replace('-arm64', '_arm64')}.tar.gz`;
export const serverAsset = target => `omo-webchat_${target.replace('win32', 'windows').replace('-x64', '_amd64').replace('-arm64', '_arm64')}.${target.startsWith('win32-') ? 'zip' : 'tar.gz'}`;

export function releaseManifest(parent, parentManifestSha256) {
  const files = Object.fromEntries(Object.entries(parent.files).map(([name, entry]) => [name,
    entry.link === undefined ? { ...entry, mode: entry.mode & 0o111 ? 0o755 : 0o644 } : entry]));
  return { ...parent, files, packaging: { format: 'read-only-v1', parentManifestSha256 } };
}

export async function readEngineRelease(directory, options) {
  const release = JSON.parse(await readFile(join(directory, 'engine-release.json'), 'utf8'));
  assert.equal(release.schemaVersion, 1);
  assert.equal(release.version, options.version, 'engine/webchat release mismatch');
  assert.deepEqual(release.targets.map(row => row.target).sort(), [...options.targets].sort(), 'engine-release target set mismatch');
  for (const row of release.targets) {
    assert.ok(engineTargets.includes(row.target), 'unsupported engine target');
    assert.equal(row.engine.file, engineAsset(row.target));
    assert.equal(row.server.file, serverAsset(row.target));
    assert.equal(digest(await readFile(join(directory, row.server.file))), row.server.sha256, 'server archive digest mismatch');
    assert.equal(row.manifest.file, `${row.target}.engine-manifest.json`);
    const bytes = await readFile(join(directory, row.manifest.file));
    assert.equal(digest(bytes), row.manifestSha256, 'engine manifest digest mismatch');
    const manifest = JSON.parse(bytes);
    assert.equal(manifest.target, row.target, 'engine target mismatch');
    assert.equal(manifest.artifactId, row.artifactId, 'engine artifact mismatch');
    const profile = row.targetProfile;
    assert.equal(profile?.schemaVersion, 1, 'native target profile missing');
    assert.equal(profile.target, row.target, 'native target profile mismatch');
    assert.deepEqual(Object.keys(profile.tools).sort(), ['bun', 'node']);
    assert.deepEqual(Object.keys(profile.stagingSnapshots).sort(), ['omo', 'senpi']);
    const targetLock = {
      ...options.lock,
      target: row.target,
      tools: profile.tools,
      omo: { ...options.lock.omo, stagingSnapshot: profile.stagingSnapshots.omo },
      senpi: { ...options.lock.senpi, stagingSnapshot: profile.stagingSnapshots.senpi },
    };
    assert.equal(digest(Buffer.from(JSON.stringify(targetLock))), row.artifactId, 'target lock artifact mismatch');
    assert.deepEqual(manifest.omo, targetLock.omo, 'OMO source or patch mismatch');
    assert.deepEqual(manifest.senpi, targetLock.senpi, 'Senpi source or patch mismatch');
    assert.deepEqual(manifest.recipe, targetLock.recipe, 'engine recipe mismatch');
    assert.deepEqual(manifest.tools, targetLock.tools, 'engine toolchain mismatch');
    assert.equal(manifest.profile, targetLock.profile, 'engine profile mismatch');
    assert.deepEqual(manifest.webchat, targetLock.webchat, 'webchat source mismatch');
    assert.equal(manifest.sourceDateEpoch, targetLock.sourceDateEpoch, 'engine source timestamp mismatch');
    const policy = row.approval;
    assert.ok(policy, 'target runtime approval missing');
    assert.equal(policy.target, row.target.replace(/^win32-/, 'windows-'), 'approved native target mismatch');
    assert.equal(row.parentManifestSha256, policy.manifestSha256, 'embedded approved parent mismatch');
    assert.equal(row.artifactId, policy.identity.artifactId, 'embedded approved identity mismatch');
    assert.equal(policy.lockSha256, await sourceLockDigest(options.root), 'approved source lock mismatch');
    assert.equal(policy.targetProfileSha256, digest(Buffer.from(JSON.stringify(profile))), 'approved target profile mismatch');
    assert.equal(policy.identity.profileVersion, 1, 'approved runtime profile version mismatch');
    assert.equal(policy.identity.omoVersion, targetLock.omo.version, 'approved OMO version mismatch');
    assert.equal(policy.identity.omoSource, targetLock.omo.commit, 'approved OMO source mismatch');
    assert.equal(policy.identity.senpiVersion, targetLock.senpi.version, 'approved Senpi version mismatch');
    assert.equal(policy.identity.senpiSource, targetLock.senpi.commit, 'approved Senpi source mismatch');
    assert.equal(row.parent.file, `${row.target}.engine-parent.json`);
    const parentBytes = await readFile(join(directory, row.parent.file));
    assert.equal(digest(parentBytes), policy.manifestSha256, 'approved parent digest mismatch');
    assert.deepEqual(manifest, releaseManifest(JSON.parse(parentBytes), policy.manifestSha256), 'release changed sealed engine content');
    assert.equal(digest(await readFile(join(directory, row.engine.file))), row.engine.sha256, 'engine archive digest mismatch');
  }
  return release;
}

export async function verifyCompanion(directory, row) {
  const archive = join(directory, row.engine.file);
  assert.equal(basename(archive), row.engine.file);
  const list = spawnSync('tar', ['-tzf', archive], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(list.status, 0, list.stderr);
  const members = list.stdout.trim().split('\n');
  assert.equal(new Set(members).size, members.length, 'duplicate engine archive members');
  assert.ok(members.every(name => name.startsWith('engine/') && !name.split('/').includes('..') && !name.includes('\\')), 'unsafe engine archive path');
  const fixture = await mkdtemp(join(tmpdir(), 'verify-companion-'));
  try {
    const unpack = spawnSync('tar', ['-xzpf', archive, '-C', fixture], { encoding: 'utf8' });
    assert.equal(unpack.status, 0, unpack.stderr);
    assert.equal(digest(await readFile(join(fixture, 'engine/engine-manifest.json'))), row.manifestSha256);
    // Execute only the checked-in verifier, never verification code from the archive.
    const { verifyEngine } = await import('../scripts/engine-seal.mjs');
    return await verifyEngine(join(fixture, 'engine'), row.artifactId);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
}

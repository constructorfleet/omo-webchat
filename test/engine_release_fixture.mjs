import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { engineAsset, engineTargets, releaseManifest } from '../npm/engine-release.mjs';

// Metadata/digest fixtures only. The native consumer proves actual engine execution.
export function engineReleaseFixture(root, version) {
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const lock = {
    schemaVersion: 1,
    profile: 'workspaceRuntime/v1',
    target: 'linux-x64',
    tools: { node: { version: process.version, sha256: '1'.repeat(64) }, bun: { version: '1.4.4', sha256: '2'.repeat(64) } },
    omo: { version: '5.1.108', commit: 'a'.repeat(40), stagingSnapshot: '3'.repeat(64), patches: [{ sha256: 'b'.repeat(64) }] },
    senpi: { version: '2026.12.12', commit: 'c'.repeat(40), stagingSnapshot: '4'.repeat(64), patches: [{ sha256: 'd'.repeat(64) }] },
    webchat: { version, commit: '5'.repeat(40) },
    sourceDateEpoch: 1,
    recipe: { builder: 'e'.repeat(64) },
  };
  mkdirSync(join(root, 'engine'), { recursive: true });
  mkdirSync(join(root, 'internal/omorpc'), { recursive: true });
  writeFileSync(join(root, 'engine/lock.json'), JSON.stringify(lock));
  const targets = engineTargets.map(target => {
    const targetProfile = {
      schemaVersion: 1,
      target,
      tools: lock.tools,
      stagingSnapshots: { omo: '6'.repeat(64), senpi: '7'.repeat(64) },
    };
    const targetLock = {
      ...lock,
      target,
      omo: { ...lock.omo, stagingSnapshot: targetProfile.stagingSnapshots.omo },
      senpi: { ...lock.senpi, stagingSnapshot: targetProfile.stagingSnapshots.senpi },
    };
    const artifactId = hash(Buffer.from(JSON.stringify(targetLock)));
    const parent = { ...targetLock, artifactId, files: {} };
    const parentFile = `${target}.engine-parent.json`;
    const parentBytes = JSON.stringify(parent);
    writeFileSync(join(root, 'dist', parentFile), parentBytes);
    const parentManifestSha256 = hash(parentBytes);
    const manifest = releaseManifest(parent, parentManifestSha256);
    const approval = {
      target: target.replace(/^win32-/, 'windows-'),
      manifestSha256: parentManifestSha256,
      lockSha256: hash(Buffer.from(JSON.stringify(lock))),
      targetProfileSha256: hash(Buffer.from(JSON.stringify(targetProfile))),
      identity: { artifactId, profileVersion: 1, omoVersion: lock.omo.version, omoSource: lock.omo.commit,
        senpiVersion: lock.senpi.version, senpiSource: lock.senpi.commit },
    };
    const file = `${target}.engine-manifest.json`;
    writeFileSync(join(root, 'dist', file), JSON.stringify(manifest));
    const bytes = Buffer.from(`sealed companion fixture ${target}`);
    const archive = engineAsset(target);
    writeFileSync(join(root, 'dist', archive), bytes);
    const [os, cpu] = target.split('-');
    const serverFile = `omo-webchat_${os === 'win32' ? 'windows' : os}_${cpu === 'x64' ? 'amd64' : cpu}.${os === 'win32' ? 'zip' : 'tar.gz'}`;
    const serverBytes = readFileSync(join(root, 'dist', serverFile));
    return { target, artifactId, targetProfile, approval, parentManifestSha256, parent: { file: parentFile },
      manifestSha256: hash(readFileSync(join(root, 'dist', file))),
      manifest: { file }, engine: { file: archive, sha256: hash(bytes) }, server: { file: serverFile, sha256: hash(serverBytes) } };
  });
  const native = targets.find(row => row.target === 'linux-x64');
  writeFileSync(join(root, 'internal/omorpc/approved_runtime.json'), JSON.stringify(native.approval));
  writeFileSync(join(root, 'dist/engine-release.json'), JSON.stringify({ schemaVersion: 1, version, targets }));
}

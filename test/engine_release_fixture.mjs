import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { engineAsset, engineTargets, releaseManifest } from '../npm/engine-release.mjs';

// Metadata/digest fixtures only. The native consumer proves actual engine execution.
export function engineReleaseFixture(root, version) {
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const lock = { omo: { version: '5.1.108', commit: 'a'.repeat(40), patches: [{ sha256: 'b'.repeat(64) }] },
    senpi: { version: '2026.12.12', commit: 'c'.repeat(40), patches: [{ sha256: 'd'.repeat(64) }] },
    tools: { node: { version: process.version } }, recipe: { builder: 'e'.repeat(64) } };
  mkdirSync(join(root, 'engine/approved-runtime'), { recursive: true });
  mkdirSync(join(root, 'internal/omorpc'), { recursive: true });
  writeFileSync(join(root, 'engine/lock.json'), JSON.stringify(lock));
  const targets = engineTargets.map(target => {
    const artifactId = hash(Buffer.from(target));
    const parent = { ...lock, schemaVersion: 1, target, artifactId, files: {} };
    const parentFile = `${target}.engine-parent.json`;
    const parentBytes = JSON.stringify(parent);
    writeFileSync(join(root, 'dist', parentFile), parentBytes);
    const parentManifestSha256 = hash(parentBytes);
    const manifest = releaseManifest(parent, parentManifestSha256);
    writeFileSync(join(root, 'engine/approved-runtime', `${target}.json`), JSON.stringify({ target: target.replace(/^win32-/, 'windows-'),
      manifestSha256: parentManifestSha256, identity: { artifactId } }));
    const file = `${target}.engine-manifest.json`;
    writeFileSync(join(root, 'dist', file), JSON.stringify(manifest));
    const bytes = Buffer.from(`sealed companion fixture ${target}`);
    const archive = engineAsset(target);
    writeFileSync(join(root, 'dist', archive), bytes);
    const [os, cpu] = target.split('-');
    const serverFile = `omo-webchat_${os === 'win32' ? 'windows' : os}_${cpu === 'x64' ? 'amd64' : cpu}.${os === 'win32' ? 'zip' : 'tar.gz'}`;
    const serverBytes = readFileSync(join(root, 'dist', serverFile));
    return { target, artifactId, parentManifestSha256, parent: { file: parentFile }, manifestSha256: hash(readFileSync(join(root, 'dist', file))),
      manifest: { file }, engine: { file: archive, sha256: hash(bytes) }, server: { file: serverFile, sha256: hash(serverBytes) } };
  });
  const native = targets.find(row => row.target === 'linux-x64');
  writeFileSync(join(root, 'internal/omorpc/approved_runtime.json'), JSON.stringify({ target: native.target,
    manifestSha256: native.parentManifestSha256, identity: { artifactId: native.artifactId } }));
  writeFileSync(join(root, 'dist/engine-release.json'), JSON.stringify({ schemaVersion: 1, version, targets }));
}

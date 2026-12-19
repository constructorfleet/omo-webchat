import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, readlink, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export async function inventory(root, options = {}) {
  const rows = {};
  async function visit(directory) {
    const entries = await readdir(join(root, directory), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const name = directory ? `${directory}/${entry.name}` : entry.name;
      if (options.exclude?.includes(name)) continue;
      const path = join(root, name);
      const info = await lstat(path);
      if (entry.isDirectory()) await visit(name);
      else if (entry.isSymbolicLink()) {
        if (options.contained) {
          const destination = relative(root, await realpath(path));
          assert.ok(!isAbsolute(destination) && destination !== '..' && !destination.startsWith(`..${sep}`), `external symlink: ${name}`);
        }
        rows[name] = { link: await readlink(path) };
      } else {
        assert.ok(entry.isFile(), `unsupported artifact entry: ${name}`);
        rows[name] = { sha256: sha256(await readFile(path)), mode: info.mode & 0o777 };
      }
    }
  }
  await visit('');
  return rows;
}

export async function verifyEngine(root, expectedId) {
  const manifest = JSON.parse(await readFile(join(root, 'engine-manifest.json'), 'utf8'));
  assert.equal(manifest.schemaVersion, 1, 'unsupported engine manifest');
  assert.equal(manifest.target, `${process.platform}-${process.arch}`, 'engine target mismatch');
  assert.equal(manifest.omo.version, '5.1.108', 'OMO release identity changed');
  assert.equal(manifest.senpi.version, '2026.12.12', 'Senpi release identity changed');
  if (expectedId !== undefined) assert.equal(manifest.artifactId, expectedId, 'engine artifact identity mismatch');
  assert.match(manifest.artifactId, /^[a-f0-9]{64}$/);
  if (manifest.profile !== undefined && manifest.sourceDateEpoch !== undefined) {
    const lock = {
      schemaVersion: manifest.schemaVersion,
      profile: manifest.profile,
      target: manifest.target,
      tools: manifest.tools,
      omo: manifest.omo,
      senpi: manifest.senpi,
      webchat: manifest.webchat,
      sourceDateEpoch: manifest.sourceDateEpoch,
      recipe: manifest.recipe,
    };
    assert.equal(sha256(Buffer.from(JSON.stringify(lock))), manifest.artifactId, 'engine lock identity mismatch');
  }
  const actual = await inventory(root, { contained: true, exclude: ['engine-manifest.json'] });
  assert.equal(sha256(Buffer.from(JSON.stringify(actual))), sha256(Buffer.from(JSON.stringify(manifest.files))), 'sealed engine payload drift');
  const runtime = JSON.parse(await readFile(join(root, 'node_modules/@code-yeongyu/senpi/dist/bundle/runtime-manifest.json'), 'utf8'));
  assert.equal(runtime.buildId, manifest.loadedRuntime.buildId, 'Senpi runtime bundle mismatch');
  return Object.freeze(manifest);
}

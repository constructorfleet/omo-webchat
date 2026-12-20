import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dependencyLockDigest, relinkWorkspacePackages } from '../scripts/engine-inputs.mjs';
import { prepareEngineInputs } from '../scripts/prepare-engine-inputs.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const integrity = bytes => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

async function fixture(t, corruptSource = false, corruptCommit = false) {
  const root = await mkdtemp(join(tmpdir(), 'engine-input-stage-'));
  const inputs = join(root, 'inputs');
  const assets = new Map();
  const sources = ['omo', 'senpi'];
  const lock = { omo: { key: 'omo' }, senpi: { key: 'senpi' } };
  let offline = false;

  for (const key of sources) {
    const checkout = join(inputs, 'checkouts', key);
    const sourceBytes = Buffer.from(`${key} source archive`);
    const releaseBytes = Buffer.from(`${key} release archive`);
    const sourceFile = `${key}-source.tar.gz`;
    const releaseFile = `${key}-release.tgz`;
    const sourceUrl = `/${sourceFile}`;
    const releaseUrl = `/${releaseFile}`;
    const releaseSourceBytes = corruptSource && key === 'senpi' ? Buffer.from('different source') : sourceBytes;
    assets.set(sourceUrl, releaseSourceBytes);
    assets.set(releaseUrl, releaseBytes);
    lock[key] = {
      key,
      commit: `${key}-commit`,
      sourceArchive: { file: sourceFile, urlPath: sourceUrl, sha256: digest(sourceBytes) },
      releaseArchive: { file: releaseFile, urlPath: releaseUrl, sha256: digest(releaseBytes), integrity: integrity(releaseBytes) },
    };
    await mkdir(checkout, { recursive: true });
    await mkdir(join(checkout, 'node_modules'), { recursive: true });
    await writeFile(join(checkout, 'source.js'), `${key} checkout`);
    await writeFile(join(checkout, 'node_modules', 'locked.js'), `${key} dependency`);
    for (const args of [['init', '--quiet'], ['add', '.']]) {
      const result = spawnSync('git', args, { cwd: checkout, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    }
    const committed = spawnSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'fixture'], {
      cwd: checkout,
      encoding: 'utf8',
    });
    assert.equal(committed.status, 0, committed.stderr);
    const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: checkout, encoding: 'utf8' });
    assert.equal(revision.status, 0, revision.stderr);
    lock[key].commit = corruptCommit && key === 'senpi' ? '0'.repeat(40) : revision.stdout.trim();
  }

  const server = createServer((request, response) => {
    if (offline) {
      response.writeHead(503).end();
      return;
    }
    const bytes = assets.get(request.url);
    if (bytes === undefined) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200).end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  for (const key of sources) {
    lock[key].sourceArchive.url = `http://127.0.0.1:${port}${lock[key].sourceArchive.urlPath}`;
    lock[key].releaseArchive.url = `http://127.0.0.1:${port}${lock[key].releaseArchive.urlPath}`;
    delete lock[key].sourceArchive.urlPath;
    delete lock[key].releaseArchive.urlPath;
  }
  await mkdir(join(root, 'engine'), { recursive: true });
  await writeFile(join(root, 'engine', 'lock.json'), JSON.stringify(lock));
  t.after(async () => {
    server.close();
    await once(server, 'close');
    await rm(root, { recursive: true, force: true });
  });
  return { root, inputs, blockNetwork: () => { offline = true; } };
}

test('stages hash-checked archives and materialized source trees', async t => {
  const { root, inputs } = await fixture(t);
  await prepareEngineInputs(root, inputs);

  for (const key of ['omo', 'senpi']) {
    const archives = join(inputs, 'archives');
    assert.equal(await readFile(join(archives, `${key}-source.tar.gz`), 'utf8'), `${key} source archive`);
    assert.equal(await readFile(join(archives, `${key}-release.tgz`), 'utf8'), `${key} release archive`);
    assert.equal(await readFile(join(inputs, 'patched', key, 'source.js'), 'utf8'), `${key} checkout`);
    assert.equal(await readFile(join(inputs, 'patched', key, 'node_modules', 'locked.js'), 'utf8'), `${key} dependency`);
    await assert.rejects(readFile(join(inputs, 'patched', key, '.git')), { code: 'ENOENT' });
  }
});

test('canonicalizes Windows line endings before hashing dependency lock text', () => {
  const lock = 'lockfileVersion = 1\n\nworkspace:\n  name: senpi\n';
  const windowsLock = lock.replace(/\n/g, '\r\n');
  assert.equal(dependencyLockDigest(windowsLock), digest(Buffer.from(lock)));
});

test('relinks copied workspace packages when the source path is aliased', async t => {
  const root = await mkdtemp(join(tmpdir(), 'engine-workspace-links-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }));
  for (const name of ['alpha', 'beta']) {
    const directory = join(root, 'packages', name);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name: `@scope/${name}` }));
  }
  const oldCheckout = join(root, 'old-checkout');
  for (const name of ['alpha', 'beta']) await mkdir(join(oldCheckout, 'packages', name), { recursive: true });
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const sourceAlias = join(root, 'source-alias');
  await symlink(oldCheckout, sourceAlias, linkType);
  await mkdir(join(root, 'node_modules', '@scope'), { recursive: true });
  for (const name of ['alpha', 'beta']) {
    await symlink(join(oldCheckout, 'packages', name), join(root, 'node_modules', '@scope', name), linkType);
  }

  await relinkWorkspacePackages(root, sourceAlias);

  for (const name of ['alpha', 'beta']) {
    const target = join(root, 'node_modules', '@scope', name);
    assert.equal(await realpath(target), await realpath(join(root, 'packages', name)));
  }
});

test('the CLI stages pinned inputs from explicit root and input paths', async t => {
  const { root, inputs } = await fixture(t);
  const script = fileURLToPath(new URL('../scripts/prepare-engine-inputs.mjs', import.meta.url));
  const child = spawn(process.execPath, [script, '--root', root, '--inputs', inputs], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stderr = [];
  child.stderr.on('data', chunk => stderr.push(chunk));
  const [status] = await once(child, 'close');
  assert.equal(status, 0, Buffer.concat(stderr).toString('utf8'));
  assert.equal(await readFile(join(inputs, 'patched', 'omo', 'source.js'), 'utf8'), 'omo checkout');
  assert.equal(await readFile(join(inputs, 'patched', 'senpi', 'source.js'), 'utf8'), 'senpi checkout');
});

test('rejects a source archive whose bytes differ from the lock', async t => {
  const { root, inputs } = await fixture(t, true);
  await assert.rejects(prepareEngineInputs(root, inputs), /source archive SHA-256 mismatch/);
});

test('reuses verified archives when staging materialized dependencies offline', async t => {
  const { root, inputs, blockNetwork } = await fixture(t);
  await prepareEngineInputs(root, inputs);
  blockNetwork();
  await prepareEngineInputs(root, inputs);
});

test('rejects a corrupt cached archive when the network is unavailable', async t => {
  const { root, inputs, blockNetwork } = await fixture(t);
  await prepareEngineInputs(root, inputs);
  await writeFile(join(inputs, 'archives', 'omo-source.tar.gz'), 'corrupt cached bytes');
  blockNetwork();
  await assert.rejects(prepareEngineInputs(root, inputs), /source archive SHA-256 mismatch/);
});

test('rejects a checkout whose commit differs from the source lock', async t => {
  const { root, inputs } = await fixture(t, false, true);
  await assert.rejects(prepareEngineInputs(root, inputs), /senpi source commit mismatch/);
});

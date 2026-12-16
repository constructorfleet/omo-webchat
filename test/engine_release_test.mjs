import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture, command, repo } from './npm_delivery_fixture.mjs';
import { spawnSync } from 'node:child_process';
import { digest } from '../npm/engine-release.mjs';
import { assertSocketPathsContained, OMO_ROOT } from './qa/release-server-consumer.mjs';

const omoRoot = OMO_ROOT;

test('refuses release packaging when companion selection is absent', async t => {
  // Given: otherwise valid six-platform release archives, without sealed engines.
  const ctx = fixture(t);
  rmSync(join(ctx.root, 'dist/engine-release.json'), { force: true });
  // When: the existing release entry point attempts to package them.
  const result = await command(ctx.root, ['pack', '--out', ctx.out], ctx.env);
  // Then: no publishable package manifest may be produced.
  assert.notEqual(result.code, 0, 'release packaging accepted unbound engines');
  assert.match(result.stderr, /engine-release/);
});

test('binds the package catalog to the exact server archive bytes', async t => {
  // Given: GoReleaser-produced bytes differ from the initial sealed-snapshot catalog.
  const ctx = fixture(t);
  const catalogPath = join(ctx.root, 'dist/engine-release.json');
  const initial = JSON.parse(readFileSync(catalogPath));
  const row = initial.targets.find(target => target.target === 'linux-x64');
  const serverPath = join(ctx.root, 'dist', row.server.file);
  const initialDigest = row.server.sha256;
  const payload = join(ctx.root, 'goreleaser-server');
  mkdirSync(payload);
  const extracted = spawnSync('tar', ['-xzf', serverPath, '-C', payload], { encoding: 'utf8' });
  assert.equal(extracted.status, 0, extracted.stderr);
  writeFileSync(join(payload, 'README.md'), 'GoReleaser archive variation\n');
  const changedArchive = join(ctx.root, 'goreleaser-server.tar.gz');
  const repacked = spawnSync('tar', ['-czf', changedArchive, '-C', payload, ...readdirSync(payload)], { encoding: 'utf8' });
  assert.equal(repacked.status, 0, repacked.stderr);
  writeFileSync(serverPath, readFileSync(changedArchive));
  // When: pack binds the server entry to the actual archive it includes.
  const packed = await command(ctx.root, ['pack', '--out', ctx.out], ctx.env);
  assert.equal(packed.code, 0, `${packed.stdout}\n${packed.stderr}`);
  const packagedCatalog = JSON.parse(readFileSync(join(ctx.out, 'archives/engine-release.json')));
  const packagedRow = packagedCatalog.targets.find(target => target.target === 'linux-x64');
  const packagedServer = readFileSync(join(ctx.out, 'archives', row.server.file));
  // Then: the derived catalog changes while its source input remains untouched.
  assert.notEqual(packagedRow.server.sha256, initialDigest);
  assert.equal(packagedRow.server.sha256, digest(packagedServer));
  assert.equal(JSON.parse(readFileSync(catalogPath)).targets.find(target => target.target === 'linux-x64').server.sha256, initialDigest);
  const verified = await command(ctx.root, ['verify', '--manifest', join(ctx.out, 'manifest.json')], ctx.env);
  assert.equal(verified.code, 0, `${verified.stdout}\n${verified.stderr}`);
});

test('accepts RPC socket paths contained under .omo', () => {
  const agentSocket = join(omoRoot, 't/n10/a/rpc/rpc.sock');
  const hostSocket = join(omoRoot, 't/n10/senpi-rpc-host/host.sock');
  assert.doesNotThrow(() => assertSocketPathsContained(
    `senpi rpc host ready on unix://${agentSocket}\nsenpi rpc listening on unix://${hostSocket}`,
  ));
});

test('rejects an internal RPC host socket fallback outside .omo', () => {
  const agentSocket = join(omoRoot, 't/n10/a/rpc/rpc.sock');
  const hostSocket = join(omoRoot, 't/n10/senpi-rpc-host/host.sock');
  const leaked = '/tmp/senpi-rpc-host-internal-012345/host.sock';
  assert.throws(() => assertSocketPathsContained(
    `senpi rpc host ready on unix://${agentSocket}\nsenpi rpc listening on unix://${leaked}`,
  ), /escaped \.omo/);
});

test('rejects OMO_QA_ROOT when the native caller points outside repository .omo', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./test/qa/release-server-consumer.mjs')"], {
    cwd: repo, env: { ...process.env, OMO_QA_ROOT: '/tmp/.omo' }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /OMO_QA_ROOT must be the repository-owned \.omo directory/);
});

for (const mismatch of ['OMO source', 'Senpi source', 'patch', 'target', 'payload', 'sealed file']) {
  test(`refuses release packaging when ${mismatch} differs`, async t => {
    // Given: a companion differing from independently pinned release inputs.
    const ctx = fixture(t);
    const file = join(ctx.root, 'dist/linux-x64.engine-manifest.json');
    const manifest = JSON.parse(readFileSync(file));
    if (mismatch === 'OMO source') manifest.omo.commit = 'f'.repeat(40);
    if (mismatch === 'Senpi source') manifest.senpi.commit = 'f'.repeat(40);
    if (mismatch === 'patch') manifest.omo.patches[0].sha256 = 'f'.repeat(64);
    if (mismatch === 'target') manifest.target = 'linux-arm64';
    if (mismatch === 'sealed file') manifest.files['substituted.js'] = { sha256: 'f'.repeat(64), mode: 0o644 };
    if (mismatch === 'payload') writeFileSync(join(ctx.root, 'dist/omo-webchat_engine_linux_amd64.tar.gz'), 'altered payload');
    else {
      writeFileSync(file, JSON.stringify(manifest));
      const catalogFile = join(ctx.root, 'dist/engine-release.json');
      const catalog = JSON.parse(readFileSync(catalogFile));
      catalog.targets.find(row => row.target === 'linux-x64').manifestSha256 = digest(readFileSync(file));
      writeFileSync(catalogFile, JSON.stringify(catalog));
    }
    // When: packaging consumes those bytes without rebuilding them.
    const result = await command(ctx.root, ['pack', '--out', ctx.out], ctx.env);
    // Then: drift cannot become a publishable release.
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /source or patch mismatch|target mismatch|digest mismatch|changed sealed engine content/);
  });
}

test('rejects a moving engine override when selecting a release', t => {
  // Given: explicit artifact discovery with an incompatible environment override.
  const ctx = fixture(t);
  // When: the same selector used by Docker is invoked with latest.
  const result = spawnSync(process.execPath, [join(repo, 'scripts/select-release-engine.mjs'), '--artifacts', join(ctx.root, 'dist'), '--target', 'linux-x64'], {
    env: { ...process.env, OMO_VERSION: 'latest' }, encoding: 'utf8', timeout: 30_000,
  });
  // Then: moving selection is rejected before any installation.
  assert.equal(result.status, 1);
  assert.match(result.stderr, /OMO_VERSION override differs/);
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inventory, sha256 } from './engine-seal.mjs';

const verifiedCarriedOverrides = {
  '.github/workflows/container-e2e.yaml': '9aa73f2089e313924d3cd35bf3cc9f99b061b65373086027542167dbd0ecca3f',
  'test/container/engine-auth.test.mjs': '82f08ef30bc20d49ebf6c5846cb435f8ff5bda725e81b8b42dbe95dd299f9a88',
};

export function run(command, args, options) {
  const result = spawnSync(command, args, { ...options, stdio: 'inherit' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} failed (${result.status}/${result.signal})`);
}

function sourceFunction(source, name) {
  const match = source.match(new RegExp(`^func ${name}\\([^\\n]*\\)[^\\n]*\\n[\\s\\S]*?^}`, 'm'));
  assert.ok(match, `source function unavailable: ${name}`);
  return match[0];
}

async function verifyIntegratedMain(root, lock, head) {
  if (head === lock.webchat.commit) return;
  const ancestry = spawnSync('git', ['merge-base', '--is-ancestor', lock.webchat.integrationBase, head], { cwd: root });
  assert.equal(ancestry.status, 0, 'source integration base mismatch');
  const requiredFiles = [
    '.release-please-manifest.json',
    'CHANGELOG.md',
    'npm/cli/package.json',
    'internal/omorpc/ensure_native_host_layout_test.go',
    '.github/workflows/container-e2e.yaml',
    'test/container/engine-auth.test.mjs',
  ];
  assert.deepEqual(lock.webchat.carriedFiles, requiredFiles, 'carried latest-main file set changed');
  assert.deepEqual(lock.webchat.carriedOverrides, verifiedCarriedOverrides, 'carried release override set changed');
  for (const file of requiredFiles) {
    const committed = spawnSync('git', ['show', `${lock.webchat.commit}:${file}`], { cwd: root, encoding: null });
    assert.equal(committed.status, 0, `latest-main reference missing: ${file}`);
    const local = await readFile(join(root, file));
    const override = verifiedCarriedOverrides[file];
    if (override !== undefined) {
      assert.equal(sha256(local), override, `carried release override hash changed: ${file}`);
    } else {
      assert.deepEqual(local, committed.stdout, `latest-main delta not carried: ${file}`);
    }
  }
  const requiredSnippets = [
    ['internal/omorpc/client_config.go', 'AuthKey func(ctx context.Context, launchID string, peer net.Conn) ([]byte, bool, error)'],
    ['internal/omorpc/client_handshake.go', 'c.cfg.AuthKey(ctx, auth.challenge.LaunchID, ep.conn)'],
    ['internal/omorpc/engine_launcher.go', 'type launchedEngine struct {\n\tid      string\n\taccount identity.Account'],
    ['internal/omorpc/engine_launcher_dial.go', 'peerPID, err := connectionPeerPID(peer)'],
    ['internal/omorpc/engine_launcher_dial.go', 'decodeEngineRPCKey(recordBytes, launchID, peerPID)'],
    ['internal/omorpc/engine_launcher_lifecycle.go', 'engine.pid = result.PID', true],
  ];
  for (const [file, snippet, absent = false] of requiredSnippets) {
    const committed = spawnSync('git', ['show', `${lock.webchat.commit}:${file}`], { cwd: root, encoding: 'utf8' });
    assert.equal(committed.status, 0, `latest-main reference missing: ${file}`);
    assert.equal(committed.stdout.includes(snippet), !absent, `latest-main authentication delta changed: ${file}`);
    const local = await readFile(join(root, file), 'utf8');
    assert.equal(local.includes(snippet), !absent, `latest-main authentication delta not carried: ${file}`);
  }
  const committedResolver = spawnSync('git', ['show', `${lock.webchat.commit}:internal/omorpc/ensure.go`], { cwd: root, encoding: 'utf8' });
  assert.equal(committedResolver.status, 0, 'latest-main native resolver reference missing');
  const localResolver = await readFile(join(root, 'internal/omorpc/ensure.go'), 'utf8');
  assert.equal(sourceFunction(localResolver, 'launcherNativeCommandFromRoot'), sourceFunction(committedResolver.stdout, 'launcherNativeCommandFromRoot'),
    'latest-main native resolver delta not carried');
}

export async function validateInputs({ root, inputs, target, lock }) {
  assert.equal(lock.schemaVersion, 1);
  assert.equal(target, 'linux-x64', 'target has no verified build recipe');
  assert.equal(`${process.platform}-${process.arch}`, target, 'native target required');
  const release = JSON.parse(await readFile(join(root, '.release-please-manifest.json'), 'utf8'))['.'];
  const wrapper = JSON.parse(await readFile(join(root, 'npm/cli/package.json'), 'utf8'));
  assert.equal(lock.webchat.version, release, 'webchat release mismatch');
  assert.equal(wrapper.version, release, 'webchat wrapper release mismatch');
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  assert.equal(head.status, 0, 'source identity unavailable');
  await verifyIntegratedMain(root, lock, head.stdout.trim());
  const epoch = spawnSync('git', ['show', '-s', '--format=%ct', lock.webchat.commit], { cwd: root, encoding: 'utf8' });
  assert.equal(epoch.status, 0);
  assert.equal(lock.sourceDateEpoch, Number(epoch.stdout.trim()), 'source timestamp mismatch');
  for (const [file, digest] of Object.entries(lock.recipe)) {
    const path = resolve(root, file);
    assert.ok(path.startsWith(`${resolve(root, 'scripts')}/`), 'recipe path escape');
    assert.equal(sha256(await readFile(path)), digest, `recipe drift: ${file}`);
  }
  assert.equal(lock.omo.version, '5.1.108');
  assert.equal(lock.omo.commit, '269b764f4593cf79c4646cf505d8a166215bebf3');
  assert.equal(lock.senpi.version, '2026.12.12');
  assert.equal(lock.senpi.commit, '35b3e1ac995a3fefc8b46a828a6b9739630c16a7');
  for (const source of [lock.omo, lock.senpi]) {
    for (const archive of [source.sourceArchive, source.releaseArchive]) {
      assert.equal(archive.file, archive.file.split('/').at(-1), 'archive must be a basename');
      const bytes = await readFile(join(inputs, 'archives', archive.file));
      assert.equal(sha256(bytes), archive.sha256, `source/archive drift: ${archive.file}`);
      if (archive.integrity !== undefined) {
        assert.equal(`sha512-${createHash('sha512').update(bytes).digest('base64')}`, archive.integrity, 'release integrity mismatch');
      }
    }
  }
  assert.equal(process.version, lock.tools.node.version, 'Node toolchain drift');
  assert.equal(sha256(await readFile(await realpath(process.execPath))), lock.tools.node.sha256, 'Node executable drift');
  const bun = spawnSync('bun', ['--version'], { cwd: inputs, encoding: 'utf8' });
  assert.equal(bun.status, 0, 'contained Bun is required');
  assert.equal(bun.stdout.trim(), lock.tools.bun.version, 'Bun toolchain drift');
  const lookup = spawnSync('sh', ['-c', 'command -v bun'], { cwd: inputs, encoding: 'utf8' });
  assert.equal(lookup.status, 0);
  assert.equal(sha256(await readFile(await realpath(lookup.stdout.trim()))), lock.tools.bun.sha256, 'Bun executable drift');
  for (const source of [lock.omo, lock.senpi]) {
    const baseline = join(inputs, 'patched', source.key);
    assert.equal(sha256(await readFile(join(baseline, 'bun.lock'))), source.dependencyLock, 'dependency lock drift');
    assert.equal(sha256(Buffer.from(JSON.stringify(await inventory(baseline)))), source.stagingSnapshot, `cached source/dependency drift: ${source.key}`);
    for (const patch of source.patches) {
      const path = resolve(root, 'engine', patch.file);
      assert.ok(path.startsWith(`${resolve(root, 'engine/patches')}/`), 'patch path escape');
      assert.equal(sha256(await readFile(path)), patch.sha256, `patch drift: ${patch.file}`);
    }
  }
  return sha256(Buffer.from(JSON.stringify(lock)));
}

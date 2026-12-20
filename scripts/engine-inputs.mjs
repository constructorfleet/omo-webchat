import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, rm, symlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inventory, sha256 } from './engine-seal.mjs';

const verifiedCarriedOverrides = {
  '.github/workflows/container-e2e.yaml': '0fc466b4555f7c87b16bb25fbd95363e39e3bb9b2d2befb4f84b42910239bc55',
  'test/container/engine-auth.test.mjs': 'f86a380cf2363ffa5488053e306bfaceb89b61b3ecefa06a41a43e9b3004f63a',
};

export function run(command, args, options) {
  const result = spawnSync(command, args, { ...options, stdio: 'inherit' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} failed (${result.status}/${result.signal})`);
}

function assertWithin(base, path, message) {
  const relativePath = relative(base, path);
  assert.ok(relativePath !== '' && relativePath !== '..' && !relativePath.startsWith(`..${sep}`) &&
    !isAbsolute(relativePath), message);
}

function sourceFunction(source, name) {
  const match = source.match(new RegExp(`^func ${name}\\([^\\n]*\\)[^\\n]*\\n[\\s\\S]*?^}`, 'm'));
  assert.ok(match, `source function unavailable: ${name}`);
  return match[0];
}

export function normalizeText(value) {
  return (Buffer.isBuffer(value) ? value.toString('utf8') : value).replace(/\r\n/g, '\n');
}

export function dependencyLockDigest(value) {
  return sha256(Buffer.from(normalizeText(value)));
}

async function listWorkspacePackages(root) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return new Map();
    throw error;
  }
  const patterns = Array.isArray(manifest.workspaces) ? manifest.workspaces : manifest.workspaces?.packages;
  if (!Array.isArray(patterns)) return new Map();
  const packages = new Map();
  async function visit(base, segments) {
    if (segments.length === 0) {
      try {
        const manifest = JSON.parse(await readFile(join(root, base, 'package.json'), 'utf8'));
        if (typeof manifest.name === 'string' && manifest.name) packages.set(manifest.name, base);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
      return;
    }
    const [segment, ...rest] = segments;
    if (!segment.includes('*')) {
      await visit(join(base, segment), rest);
      return;
    }
    let entries;
    try {
      entries = await readdir(join(root, base), { withFileTypes: true });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
      throw error;
    }
    const pattern = new RegExp(`^${segment.split('*').map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    for (const entry of entries) {
      if (entry.isDirectory() && pattern.test(entry.name)) await visit(join(base, entry.name), rest);
    }
  }
  for (const pattern of patterns) {
    if (typeof pattern === 'string' && !pattern.startsWith('!')) {
      await visit('', pattern.split(/[\\/]/).filter(Boolean));
    }
  }
  return packages;
}

// Copying a Bun workspace link preserves its original absolute junction on
// Windows. Re-link it inside the copied tree so built workspace outputs are
// resolved from this staging directory rather than the checkout or patch tree.
export async function relinkWorkspacePackages(root, sourceRoot = root) {
  const rootPath = await realpath(resolve(root));
  const sourcePath = await realpath(resolve(sourceRoot));
  const packages = await listWorkspacePackages(rootPath);
  if (packages.size === 0) return;
  const targets = new Map([...packages].map(([name, directory]) => [name, {
    target: resolve(rootPath, directory),
    source: resolve(sourcePath, directory),
  }]));
  const nodeModulesRoots = [
    join(rootPath, 'node_modules'),
    ...[...packages.values()].map(directory => join(rootPath, directory, 'node_modules')),
  ];
  for (const nodeModules of nodeModulesRoots) {
    for (const [name, { target, source }] of targets) {
      const link = join(nodeModules, ...name.split('/'));
      try {
        await lstat(link);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
        throw error;
      }
      let current;
      try {
        current = await realpath(link);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
      const pathKey = value => process.platform === 'win32'
        ? value.replace(/^\\\\\?\\/, '').toLowerCase()
        : value;
      if (current === undefined || pathKey(current) !== pathKey(source) || pathKey(current) === pathKey(target)) continue;
      await rm(link, { recursive: true, force: true });
      await mkdir(dirname(link), { recursive: true });
      await symlink(
        process.platform === 'win32' ? target : relative(dirname(link), target),
        link,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    }
  }
}

export function applyTargetProfile(lock, profile) {
  assert.equal(profile.schemaVersion, 1, 'unsupported native target profile');
  assert.match(profile.target, /^(darwin|linux|win32)-(x64|arm64)$/, 'unsupported native target profile');
  assert.deepEqual(Object.keys(profile.tools).sort(), ['bun', 'node']);
  assert.deepEqual(Object.keys(profile.stagingSnapshots).sort(), ['omo', 'senpi']);
  assert.equal(profile.tools.node.version, lock.tools.node.version, 'Node toolchain version drift');
  assert.equal(profile.tools.bun.version, lock.tools.bun.version, 'Bun toolchain version drift');
  for (const digest of [profile.tools.node.sha256, profile.tools.bun.sha256,
    profile.stagingSnapshots.omo, profile.stagingSnapshots.senpi]) {
    assert.match(digest, /^[a-f0-9]{64}$/, 'invalid native target profile digest');
  }
  if (profile.target === lock.target) {
    assert.deepEqual(profile.tools, lock.tools, 'checked-in native toolchain profile changed');
    // Lifecycle-generated staging files vary between clean installs. Keep the
    // captured snapshots in this build's lock and validate them against the
    // exact staged inputs below.
  }
  return {
    ...lock,
    target: profile.target,
    tools: profile.tools,
    omo: { ...lock.omo, stagingSnapshot: profile.stagingSnapshots.omo },
    senpi: { ...lock.senpi, stagingSnapshot: profile.stagingSnapshots.senpi },
  };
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
      assert.equal(sha256(Buffer.from(normalizeText(local))), override, `carried release override hash changed: ${file}`);
    } else {
      assert.deepEqual(Buffer.from(normalizeText(local)), Buffer.from(normalizeText(committed.stdout)),
        `latest-main delta not carried: ${file}`);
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
    assert.equal(normalizeText(committed.stdout).includes(snippet), !absent, `latest-main authentication delta changed: ${file}`);
    const local = normalizeText(await readFile(join(root, file), 'utf8'));
    assert.equal(local.includes(snippet), !absent, `latest-main authentication delta not carried: ${file}`);
  }
  const committedResolver = spawnSync('git', ['show', `${lock.webchat.commit}:internal/omorpc/ensure.go`], { cwd: root, encoding: 'utf8' });
  assert.equal(committedResolver.status, 0, 'latest-main native resolver reference missing');
  const localResolver = normalizeText(await readFile(join(root, 'internal/omorpc/ensure.go'), 'utf8'));
  assert.equal(sourceFunction(localResolver, 'launcherNativeCommandFromRoot'),
    sourceFunction(normalizeText(committedResolver.stdout), 'launcherNativeCommandFromRoot'),
    'latest-main native resolver delta not carried');
}

export async function validateInputs({ root, inputs, target, lock }) {
  assert.equal(lock.schemaVersion, 1);
  assert.equal(target, lock.target, 'target has no verified build recipe');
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
    const namespace = file.split('/')[0];
    assert.equal(namespace, 'scripts', 'unsupported recipe path');
    assertWithin(resolve(root, 'scripts'), path, 'recipe path escape');
    assert.equal(sha256(Buffer.from(normalizeText(await readFile(path, 'utf8')))), digest, `recipe drift: ${file}`);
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
  const lookupCommand = process.platform === 'win32' ? 'where.exe' : 'which';
  const lookup = spawnSync(lookupCommand, ['bun'], { cwd: inputs, encoding: 'utf8' });
  assert.equal(lookup.status, 0);
  const bunExecutable = lookup.stdout.split(/\r?\n/, 1)[0].trim();
  assert.equal(sha256(await readFile(await realpath(bunExecutable))), lock.tools.bun.sha256, 'Bun executable drift');
  for (const source of [lock.omo, lock.senpi]) {
    const baseline = join(inputs, 'patched', source.key);
    assert.equal(dependencyLockDigest(await readFile(join(baseline, 'bun.lock'), 'utf8')),
      source.dependencyLock, 'dependency lock drift');
    assert.equal(sha256(Buffer.from(JSON.stringify(await inventory(baseline)))), source.stagingSnapshot, `cached source/dependency drift: ${source.key}`);
    for (const patch of source.patches) {
      const path = resolve(root, 'engine', patch.file);
      assertWithin(resolve(root, 'engine/patches'), path, 'patch path escape');
      assert.equal(sha256(await readFile(path)), patch.sha256, `patch drift: ${patch.file}`);
    }
  }
  return sha256(Buffer.from(JSON.stringify(lock)));
}

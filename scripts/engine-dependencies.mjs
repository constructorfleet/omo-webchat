import assert from 'node:assert/strict';
import { access, cp, mkdir, readFile, realpath, symlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { sha256 } from './engine-seal.mjs';

async function installedPackage(from, name, boundary) {
  let directory = from;
  for (;;) {
    const candidate = join(directory, 'node_modules', name);
    try {
      await access(join(candidate, 'package.json'));
      return await realpath(candidate);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
    const parent = dirname(directory);
    if (directory === boundary || parent === directory) return undefined;
    directory = parent;
  }
}

/** Copy the installed runtime dependency graph, retaining exact peer resolution without installation. */
export async function stageDependencies(sourcePackage, outputRoot, inputRoot) {
  const boundary = await realpath(inputRoot);
  const copied = new Map();
  const anchor = await realpath(sourcePackage);
  async function stage(source) {
    const canonical = await realpath(source);
    const within = relative(boundary, canonical);
    assert.ok(!isAbsolute(within) && within !== '..' && !within.startsWith(`..${sep}`), 'dependency escaped verified inputs');
    const existing = copied.get(canonical);
    if (existing !== undefined) return existing;
    const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
    const key = `${manifest.name.replaceAll('/', '+')}@${manifest.version}-${sha256(Buffer.from(relative(anchor, canonical))).slice(0, 12)}`;
    const target = join(outputRoot, '.dependencies', key);
    copied.set(canonical, target);
    await cp(canonical, target, { recursive: true, verbatimSymlinks: true, filter: path => basename(path) !== 'node_modules' });
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies }).sort()) {
      const found = await installedPackage(canonical, name, boundary);
      if (found === undefined && Object.hasOwn(manifest.optionalDependencies ?? {}, name)) continue;
      assert.ok(found, `missing locked runtime dependency ${manifest.name} -> ${name}`);
      const dependency = await stage(found);
      const link = join(target, 'node_modules', name);
      await mkdir(dirname(link), { recursive: true });
      await symlink(relative(dirname(link), dependency), link);
    }
    return target;
  }
  const senpi = await stage(sourcePackage);
  const link = join(outputRoot, 'node_modules/@code-yeongyu/senpi');
  await mkdir(dirname(link), { recursive: true });
  await symlink(relative(dirname(link), senpi), link);
  return senpi;
}

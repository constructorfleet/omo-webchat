#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

function runBunInstall(project) {
  const result = spawnSync('bun', ['install', '--frozen-lockfile'], { cwd: project, stdio: 'inherit' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `bun install failed for ${project} (${result.signal})`);
}

export async function installEngineDependencies(project, target, install = runBunInstall) {
  const packagePath = join(project, 'package.json');
  const original = await readFile(packagePath, 'utf8');
  let modified = false;
  try {
    if (target === 'win32-arm64') {
      const manifest = JSON.parse(original);
      const ignored = manifest.ignoreScripts ?? [];
      assert.ok(Array.isArray(ignored), 'package ignoreScripts must be an array');
      const ignoreScripts = [...new Set([...ignored, 'canvas'])].sort();
      if (JSON.stringify(ignoreScripts) !== JSON.stringify(ignored)) {
        modified = true;
        manifest.ignoreScripts = ignoreScripts;
        await writeFile(packagePath, `${JSON.stringify(manifest, null, 2)}\n`);
      }
    }
    await install(project);
  } finally {
    if (modified) await writeFile(packagePath, original);
  }
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    project: { type: 'string' },
    target: { type: 'string' },
  } });
  assert.ok(values.project && values.target, '--project and --target are required');
  assert.match(values.target, /^(darwin|linux|win32)-(x64|arm64)$/, 'unsupported native target');
  const project = resolve(root, values.project);
  await installEngineDependencies(project, values.target);
  console.log(JSON.stringify({ project, target: values.target }));
}

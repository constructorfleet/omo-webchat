#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { sha256 } from './engine-seal.mjs';

export async function prepareEngineInputs(root, inputs) {
  const lock = JSON.parse(await readFile(join(root, 'engine/lock.json'), 'utf8'));
  const archives = join(inputs, 'archives');
  await mkdir(archives, { recursive: true });

  for (const source of [lock.omo, lock.senpi]) {
    const checkout = join(inputs, 'checkouts', source.key);
    const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: checkout, encoding: 'utf8' });
    if (revision.error) throw revision.error;
    assert.equal(revision.status, 0, `${source.key} source checkout unavailable`);
    assert.equal(revision.stdout.trim(), source.commit, `${source.key} source commit mismatch`);

    for (const [kind, archive] of [['source', source.sourceArchive], ['release', source.releaseArchive]]) {
      assert.equal(archive.file, basename(archive.file), 'archive name must be a basename');
      const url = new URL(archive.url);
      assert.ok(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'),
        'archive URL must use HTTPS');
      const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
      if (!response.ok) {
        await response.body?.cancel();
        assert.equal(response.status, 200, `${source.key} ${kind} archive download failed`);
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(sha256(bytes), archive.sha256, `${kind} archive SHA-256 mismatch: ${archive.file}`);
      if (archive.integrity !== undefined) {
        assert.equal(`sha512-${createHash('sha512').update(bytes).digest('base64')}`, archive.integrity,
          `release archive integrity mismatch: ${archive.file}`);
      }
      await writeFile(join(archives, archive.file), bytes);
    }

    const destination = join(inputs, 'patched', source.key);
    await rm(destination, { recursive: true, force: true });
    await cp(checkout, destination, {
      recursive: true,
      verbatimSymlinks: true,
      filter: path => basename(path) !== '.git',
    });
  }
}

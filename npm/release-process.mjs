import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function requireValue(condition, message) { if (!condition) throw new Error(message); }
export async function run(executable, args, { cwd = ROOT, env = process.env, timeout = 120_000 } = {}) {
  const child = spawn(executable, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
  try {
    const [code, signal] = await once(child, 'close');
    requireValue(code === 0 && signal === null, `${path.basename(executable)} failed (${signal ?? code}): ${stderr || stdout}`);
    return stdout.trim();
  } finally { clearTimeout(timer); }
}
export async function npm(args, options) {
  const candidates = [process.env.RELEASE_NPM_CLI,
    path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')];
  const file = candidates.find(file => file && existsSync(file));
  requireValue(file, 'npm CLI not found; set RELEASE_NPM_CLI to npm/bin/npm-cli.js');
  return run(process.execPath, [file, ...args], options);
}
export async function sourceBinding(value, releaseVersion) {
  requireValue(typeof value === 'string' && /^[a-f0-9]{40}$/.test(value), 'Invalid sourceCommit');
  requireValue(value === await run('git', ['rev-parse', 'HEAD']), 'sourceCommit differs from checked-out source');
  if (process.env.GITHUB_SHA) requireValue(value === process.env.GITHUB_SHA, 'sourceCommit differs from workflow source');
  if (process.env.GITHUB_REF?.startsWith('refs/tags/')) {
    requireValue(process.env.GITHUB_REF === `refs/tags/v${releaseVersion}`, 'Tag/version mismatch');
    requireValue(value === await run('git', ['rev-parse', `${process.env.GITHUB_REF}^{commit}`]), 'Tag/sourceCommit mismatch');
  }
}

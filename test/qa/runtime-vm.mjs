#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';

const boundary = '/projects/omo-webchat/.omo';
const exec = promisify(execFile);
class VMError extends Error {
  constructor(code, detail) { super(detail); this.code = code; }
}

async function contained(value) {
  const resolved = path.resolve(value);
  if (!resolved.startsWith(`${boundary}/`) || /[\r\n",\\]/.test(resolved)) {
    throw new VMError('PATH_ESCAPE', resolved);
  }
  let existing = resolved;
  while (true) {
    try {
      const canonical = await realpath(existing);
      if (canonical !== existing) throw new VMError('PATH_ESCAPE', resolved);
      return resolved;
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
      existing = path.dirname(existing);
    }
  }
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

async function verify(root, lockFile) {
  const lock = JSON.parse(await readFile(await contained(lockFile), 'utf8'));
  assert.equal(lock.version, 1);
  assert.ok(Array.isArray(lock.files) && lock.files.length > 0);
  for (const file of lock.files) {
    assert.equal(typeof file.path, 'string');
    assert.match(file.sha256, /^[a-f0-9]{64}$/);
    const input = await contained(path.resolve(root, file.path));
    if (!input.startsWith(`${root}/`)) throw new VMError('PATH_ESCAPE', input);
    const actual = await digest(input);
    if (actual !== file.sha256) throw new VMError('INPUT_DIGEST', file.path);
  }
  return lock;
}

async function payloadTree(root) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    const stat = await lstat(file);
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
      throw new VMError('PAYLOAD_TYPE', file);
    }
    if (stat.isDirectory()) await payloadTree(file);
  }
}

async function boot(command, options) {
  const child = spawn(command[0], command.slice(1), { cwd: options.cwd, env: options.env, stdio: ['ignore', 'pipe', 'pipe'] });
  // Listeners are installed before the child can emit readiness, output, or exit.
  let serial = '', stderr = '', failure;
  const abort = () => { failure = new VMError('INTERRUPTED', 'VM interrupted'); child.kill('SIGKILL'); };
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  const timer = setTimeout(() => { failure = new VMError('VM_TIMEOUT', 'VM deadline exceeded'); child.kill('SIGKILL'); }, options.timeout);
  child.stdout.on('data', (bytes) => {
    serial += bytes.toString();
    if (serial.length > 32 * 1024 * 1024) { failure = new VMError('OUTPUT_LIMIT', 'serial limit exceeded'); child.kill('SIGKILL'); }
  });
  child.stderr.on('data', (bytes) => { stderr += bytes.toString(); });
  child.once('error', (error) => { failure = error; });
  const result = await new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal, pid: child.pid })));
  clearTimeout(timer);
  process.removeListener('SIGINT', abort);
  process.removeListener('SIGTERM', abort);
  await writeFile(path.join(options.cwd, 'serial.log'), serial);
  await writeFile(path.join(options.cwd, 'qemu.stderr'), stderr);
  await writeFile(path.join(options.cwd, 'process.json'), JSON.stringify(result, null, 2));
  if (failure) throw failure;
  if (result.code !== 0) throw new VMError('VM_EXIT', JSON.stringify(result));
  const guestResults = [...serial.matchAll(/^VM_RESULT=(\d+)\r?$/gm)];
  if (guestResults.length !== 1 || guestResults[0][1] !== '0') {
    throw new VMError('GUEST_EXIT', `${options.cwd}/serial.log`);
  }
  for (const token of ['VM_READY', 'VM_FILESYSTEM=ext4', 'VM_ACL_DENIED=1002', 'VM_ACL_ALLOWED=1002', 'VM_TRANSPORT=virtio-block-only']) {
    if (!serial.split(/\r?\n/).includes(token)) throw new VMError('GUEST_PROOF', token);
  }
  return result;
}

async function main() {
  const { values } = parseArgs({ options: {
    root: { type: 'string', default: `${boundary}/qa/issue-140/vm` },
    lock: { type: 'string', default: new URL('./runtime-vm.lock.json', import.meta.url).pathname },
    scenario: { type: 'string' }, 'evidence-dir': { type: 'string' },
    'payload-dir': { type: 'string' }, 'timeout-seconds': { type: 'string', default: '600' },
    'memory-mib': { type: 'string', default: '512' },
    'vcpu-count': { type: 'string', default: '1' }, 'tcg-thread': { type: 'string', default: 'single' },
    'cpu-model': { type: 'string', default: 'qemu64' },
  } });
  assert.ok(values.scenario && values['evidence-dir']);
  const vcpuCount = Number(values['vcpu-count']);
  const tcgThread = values['tcg-thread'];
  const cpuModel = values['cpu-model'];
  if (!Number.isSafeInteger(vcpuCount) || vcpuCount < 1 || vcpuCount > 32 ||
      (tcgThread !== 'single' && tcgThread !== 'multi') ||
      (cpuModel !== 'qemu64' && cpuModel !== 'max')) {
    throw new VMError('VM_CONFIG', `invalid guest CPU configuration: vcpu-count=${values['vcpu-count']} tcg-thread=${tcgThread} cpu-model=${cpuModel}`);
  }
  const vm = { vcpuCount, tcgThread, cpuModel };
  const root = await contained(values.root);
  const evidence = await contained(values['evidence-dir']);
  const lock = await verify(root, values.lock);
  switch (values.scenario) {
    case 'verify-inputs':
      await mkdir(evidence, { recursive: true });
      await writeFile(path.join(evidence, 'verified-inputs.json'), JSON.stringify({ ...lock, vm }, null, 2), { flag: 'wx' });
      console.log(JSON.stringify({ status: 'VERIFIED', vm }));
      return;
    case 'environment-smoke': break;
    case 'payload': assert.ok(values['payload-dir']); break;
    default: throw new VMError('SCENARIO', values.scenario);
  }
  const timeout = Number(values['timeout-seconds']) * 1000;
  const memory = Number(values['memory-mib']);
  assert.ok(Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 3_600_000);
  assert.ok(Number.isSafeInteger(memory) && memory >= 256 && memory <= 4096);
  for (const required of ['vmlinuz', 'rootfs.cpio.gz', 'base.ext4', 'host/qemu-system-x86_64', 'host/ld-linux-x86-64.so.2', 'host/debugfs', 'host/busybox', 'host/bios.bin']) {
    assert.ok(lock.files.some((file) => file.path === required), `Unsealed runtime input: ${required}`);
  }
  await mkdir(evidence, { recursive: true });
  const runs = await contained(path.join(root, 'runs'));
  await mkdir(runs, { recursive: true });
  const run = await mkdtemp(path.join(runs, 'run-'));
  const env = { HOME: run, TMPDIR: run, TMP: run, TEMP: run, XDG_CACHE_HOME: run, PATH: path.join(root, 'host'), LC_ALL: 'C' };
  const loader = path.join(root, 'host/ld-linux-x86-64.so.2');
  const libraries = path.join(root, 'host/lib');
  const disk = path.join(run, 'disk.ext4');
  const diskCommand = async (instruction) => {
    const result = await exec(loader, ['--library-path', libraries, path.join(root, 'host/debugfs'), '-w', '-R', instruction, disk], { env, cwd: run, timeout: 30_000 });
    if (result.stderr.trim().split('\n').length !== 1) throw new VMError('DISK_COMMAND', result.stderr);
    return result.stdout;
  };
  await copyFile(path.join(root, 'base.ext4'), disk);
  const challenge = randomBytes(32).toString('hex');
  for (const [name, data] of [['challenge', challenge], ['scenario', values.scenario]]) {
    await writeFile(path.join(run, name), data);
    const result = await diskCommand(`write "${path.join(run, name)}" /${name}`);
    if (!result.includes('Allocated inode:')) throw new VMError('DISK_WRITE', result);
  }
  if (values.scenario === 'payload') {
    const payload = await contained(values['payload-dir']);
    await payloadTree(payload);
    assert.ok((await lstat(path.join(payload, 'run.sh'))).isFile());
    await exec(path.join(root, 'host/busybox'), ['tar', '-cf', path.join(run, 'payload.tar'), '-C', payload, '.'], { env, timeout: 60_000 });
    const result = await diskCommand(`write "${path.join(run, 'payload.tar')}" /payload.tar`);
    if (!result.includes('Allocated inode:')) throw new VMError('DISK_WRITE', result);
  }
  const command = [loader, '--library-path', libraries, path.join(root, 'host/qemu-system-x86_64'),
    '-no-user-config', '-nodefaults', '-machine', 'pc', '-cpu', cpuModel,
    '-accel', `tcg,thread=${tcgThread}`, '-smp', String(vcpuCount), '-m', String(memory),
    '-display', 'none', '-monitor', 'none', '-serial', 'stdio', '-nic', 'none', '-no-reboot',
    '-L', path.join(root, 'host'), '-bios', path.join(root, 'host/bios.bin'),
    '-kernel', path.join(root, 'vmlinuz'), '-initrd', path.join(root, 'rootfs.cpio.gz'),
    '-append', 'console=ttyS0 rdinit=/init panic=-1 quiet',
    '-drive', `file=${disk},format=raw,if=virtio,cache=writeback`,
  ];
  await writeFile(path.join(run, 'command.json'), JSON.stringify({ command, env, vm }, null, 2));
  const processResult = await boot(command, { cwd: run, env, timeout });
  const transported = await diskCommand('cat /transport-proof');
  if (transported !== challenge) throw new VMError('TRANSPORT', 'guest did not return the challenge');
  await diskCommand(`dump /artifacts.tar "${path.join(run, 'artifacts.tar')}"`);
  const receipt = { status: 'PASS', scenario: values.scenario, run, process: processResult, vm,
    transport: 'virtio-block-only', network: false, hostShares: [],
    inputs: { lockSHA256: await digest(values.lock), kernelSHA256: await digest(path.join(root, 'vmlinuz')) },
    artifactsSHA256: await digest(path.join(run, 'artifacts.tar')), cleanup: 'guest exited; run disk and evidence retained' };
  await writeFile(path.join(run, 'result.json'), JSON.stringify(receipt, null, 2));
  await writeFile(path.join(evidence, `vm-${path.basename(run)}.json`), JSON.stringify(receipt, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(receipt));
}

try { await main(); }
catch (error) {
  if (!(error instanceof Error)) throw error;
  console.error(JSON.stringify({ status: 'FAIL', code: 'code' in error ? error.code : 'INVALID_INPUT', error: error.message }));
  process.exitCode = 1;
}

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

/** Real packaged stdio transport; callers own the temporary HOME and evidence. */
export function openEngine({ engineDir, cwd, env, runtime = 'worker', toolRuntime = 'in-process' }) {
  const child = spawn(process.execPath, [join(engineDir, 'bin/omo.js'), '--mode', 'rpc', '--multi-session',
    '--session-runtime', runtime, '--tool-runtime', toolRuntime], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  const pending = new Map();
  const records = [];
  let serial = 0, stderr = '', exited = false;
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', text => { stderr += text; });
  const closed = once(child, 'close').then(([code, signal]) => {
    exited = true;
    records.push({ event: 'process-closed', code, signal });
    for (const waiter of pending.values()) waiter.reject(new Error(`engine closed: ${code}/${signal}`));
    return { code, signal };
  });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    try {
      const reply = JSON.parse(line);
      records.push({ direction: 'received', reply });
      if (reply.type === 'response') pending.get(reply.id)?.resolve(reply);
    } catch (error) {
      for (const waiter of pending.values()) waiter.reject(error);
    }
  });
  function request(command) {
    assert.equal(exited, false, 'engine already closed');
    const id = `qa-${++serial}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => pending.get(id)?.reject(new Error(`RPC deadline: ${command.type}`)), 120_000);
      pending.set(id, {
        resolve: reply => { clearTimeout(timer); pending.delete(id); resolve(reply); },
        reject: error => { clearTimeout(timer); pending.delete(id); reject(error); },
      });
      records.push({ direction: 'sent', command: { ...command, id } });
      child.stdin.write(`${JSON.stringify({ ...command, id })}\n`);
    });
  }
  return {
    request, records,
    get stderr() { return stderr; },
    async close(sessions) {
      const replies = exited ? [] : await Promise.allSettled(sessions.map(async sessionId =>
        successful(await request({ type: 'close_session', sessionId }))));
      records.push({ event: 'session-cleanup', replies });
      child.stdin.end();
      const deadline = setTimeout(() => { if (!exited) process.kill(-child.pid, 'SIGKILL'); }, 10_000);
      let exit;
      try { exit = await closed; } finally { clearTimeout(deadline); lines.close(); }
      assert.ok(replies.every(reply => reply.status === 'fulfilled'), 'session cleanup failed');
      assert.equal(exit.code, 0, 'engine did not exit cleanly');
      return { processClosed: exited, exit, sessionsClosed: replies.length };
    },
  };
}

export function successful(reply) {
  assert.equal(reply.success, true, JSON.stringify(reply));
  return reply.data;
}

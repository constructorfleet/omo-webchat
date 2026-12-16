import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openEngine, successful } from './engine-rpc.mjs';

export async function runNestedTaskRoots(values) {
  const evidence = resolve(values['evidence-dir']);
  const engineDir = resolve(values['engine-dir']);
  await mkdir(evidence, { recursive: true });
  const fixture = await mkdtemp(join(tmpdir(), 'nested-roots-'));
  const home = join(fixture, 'home');
  const agentDir = join(home, '.omo/agent');
  const workspaceRoot = join(fixture, 'project');
  const chatRoot = join(workspaceRoot, '.omo/webchat-runtime/v1/owner/chat');
  const artifactRoot = join(chatRoot, 'generations/one');
  const taskStateRoot = join(chatRoot, 'state');
  const durableSessionDir = join(agentDir, 'sessions/webchat-private/owner/chat');
  const repository = join(artifactRoot, 'repo.git');
  const primary = join(artifactRoot, 'worktrees/primary');
  const git = (cwd, args) => {
    const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', ...args],
      { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  for (const path of [workspaceRoot, agentDir, taskStateRoot, join(taskStateRoot, 'tasks'), durableSessionDir, join(agentDir, 'extensions'),
    ...['tmp', 'evidence', 'scripts', 'worktrees'].map(name => join(artifactRoot, name))]) {
    await mkdir(path, { recursive: true, mode: 0o700 });
  }
  await writeFile(join(home, 'identity'), 'durable-home-canary');
  await writeFile(join(workspaceRoot, 'source.txt'), 'original source\n');
  git(workspaceRoot, ['init', '--initial-branch=main']);
  git(workspaceRoot, ['add', 'source.txt']);
  git(workspaceRoot, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'seed']);
  const sourceHead = git(workspaceRoot, ['rev-parse', 'HEAD']);
  const sourceIndex = await readFile(join(workspaceRoot, '.git/index'));
  git(workspaceRoot, ['clone', '--bare', '--no-hardlinks', workspaceRoot, repository]);
  await chmod(repository, 0o700);
  git(repository, ['worktree', 'add', '--detach', primary, 'HEAD']);
  await chmod(primary, 0o700);
  await mkdir(join(primary, '.omo/webchat-runtime'), { recursive: true, mode: 0o700 });
  const config = JSON.stringify({ categories: { node7: { model: 'node7/mock' } }, task: { max_depth: 4, default_execution_mode: 'in-process' } });
  await writeFile(join(primary, '.omo/omo.json'), config);
  await mkdir(join(workspaceRoot, '.omo'), { recursive: true });
  await writeFile(join(workspaceRoot, '.omo/omo.json'), config);
  await writeFile(join(primary, '.omo/webchat-runtime/never-copy'), 'runtime');
  await writeFile(join(primary, 'working.txt'), 'parent working snapshot');
  const completed = Promise.withResolvers();
  const held = Promise.withResolvers();
  const recovered = Promise.withResolvers();
  const gitGate = Promise.withResolvers();
  let recovering = false, raceProof;
  const barrier = createServer((request, response) => {
    if (request.url?.startsWith('/git-added/')) {
      void (async () => {
        const taskId = request.url.slice('/git-added/'.length);
        assert.match(taskId, /^st_[a-zA-Z0-9_-]+$/);
        const taskBeforeChild = JSON.parse(await readFile(join(taskStateRoot, 'tasks', `${taskId}.json`), 'utf8'));
        assert.equal(taskBeforeChild.child_session_id, undefined, 'Git publication must precede child engine creation');
        const record = JSON.parse(await readFile(join(taskStateRoot, 'worktrees', `${taskId}.json`), 'utf8'));
        assert.equal(record.status, 'preparing', 'owner registration must precede Git and child creation');
        assert.equal(record.repository, repository);
        assert.equal((await lstat(join(record.cwd, '.git'))).isFile(), true, 'child must remain a registered worktree');
        assert.equal((await lstat(join(repository, 'webchat-worktrees.lock'))).isFile(), true, 'publication must hold the common-dir mutation lock');
        const before = git(repository, ['worktree', 'list', '--porcelain']);
        git(repository, ['worktree', 'prune']);
        const after = git(repository, ['worktree', 'list', '--porcelain']);
        assert.equal(after, before, 'adversarial prune must not detach or lose the unpublished child');
        raceProof = { taskId, taskBeforeChild, registrationBeforeChild: record, commonDirLockHeld: true, before, after };
        response.end('release Git publication');
        gitGate.resolve();
      })().catch(error => { response.writeHead(500).end(String(error)); gitGate.reject(error); });
      return;
    }
    if (request.url === '/hold') {
      if (recovering) recovered.resolve();
      else held.resolve();
      return;
    }
    if (request.url !== '/done') { response.writeHead(400).end(); return; }
    response.end('ready'); completed.resolve();
  });
  const listening = once(barrier, 'listening');
  barrier.listen(0, '127.0.0.1'); await listening;
  const port = barrier.address().port;
  const fixtureBin = join(fixture, 'bin');
  await mkdir(fixtureBin, { mode: 0o700 });
  await writeFile(join(fixtureBin, 'package.json'), '{"type":"module"}');
  await writeFile(join(fixtureBin, 'git'), `#!${process.execPath}\nimport {spawnSync} from 'node:child_process';import {writeFileSync} from 'node:fs';import {basename} from 'node:path';
const args=process.argv.slice(2);const result=spawnSync('/usr/bin/git',args,{stdio:'inherit'});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status??1);
if(args.includes('worktree')&&args.includes('add')&&args.includes('--no-checkout')){let first=true;try{writeFileSync(${JSON.stringify(join(fixture, 'git-gate-claimed'))},'claimed',{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;first=false;}if(first){const reply=await fetch('http://127.0.0.1:${port}/git-added/'+basename(args.at(-2)),{signal:AbortSignal.timeout(60000)});if(!reply.ok)throw new Error(await reply.text());}}
`, { mode: 0o700 });
  await writeFile(join(evidence, 'provider-trace.jsonl'), '');
  const program = `const fs=require('node:fs'),p=require('node:path');const d={cwd:process.cwd(),home:process.env.HOME,tmp:process.env.TMPDIR,evidence:process.env.OMO_EVIDENCE_ROOT,scripts:process.env.OMO_SCRIPT_ROOT,state:process.env.OMO_TASK_STATE_ROOT};fs.writeFileSync(p.join(d.evidence,'roots.json'),JSON.stringify(d));fs.writeFileSync('unmerged.txt','retained work');fs.writeFileSync(p.join(d.tmp,'actual-temp'),'temp');fs.writeFileSync(p.join(d.scripts,'actual-script.js'),'process.exit(0)');console.log(JSON.stringify(d));`;
  const provider = `export default function(pi){pi.registerProvider('node7',{name:'node7',api:'openai-completions',baseUrl:'file://node7',apiKey:'fixture',models:[{id:'mock',name:'mock',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:200000,maxTokens:4096}],streamSimple(model,context,options){
const users=(context.messages??[]).filter(m=>m.role==='user').map(m=>typeof m.content==='string'?m.content:m.content.map(p=>p.text??'').join('')).join('\\n');
const lane=users.includes('N7_HOLD')?'hold':users.includes('N7_GRAND')?'grand':users.includes('N7_CHILD')?'child':'parent';
const index=(context.messages??[]).filter(m=>m.role==='assistant'&&m.provider==='node7').length;
process.getBuiltinModule('fs').appendFileSync(${JSON.stringify(join(evidence, 'provider-trace.jsonl'))},JSON.stringify({lane,index,results:(context.messages??[]).filter(m=>m.role==='toolResult')})+'\\n');
const task=(prompt,name)=>({type:'toolCall',id:lane+'-'+index,name:'task',arguments:{category:'node7',prompt,name,run_in_background:prompt==='N7_HOLD',isolated:true}});
const probe={type:'toolCall',id:lane+'-probe',name:'eval',arguments:{language:'js',summary:'Record private task roots',code:${JSON.stringify(`print(await tool.bash({command:${JSON.stringify(`node -e ${JSON.stringify(program)}`)}}));`)}}};
const steps=lane==='parent'?[task('N7_CHILD','child'),task('N7_HOLD','parked')]:lane==='child'?[task('N7_GRAND','grand'),probe]:[probe];
const content=steps[index]??{type:'text',text:'node7 complete'};
const message={role:'assistant',content:[content],api:'openai-completions',provider:'node7',model:'mock',usage:{input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:content.type==='toolCall'?'toolUse':'stop',timestamp:Date.now()};
return {result:async()=>message,async *[Symbol.asyncIterator](){if(lane==='hold'&&index>0)await fetch('http://127.0.0.1:${port}/hold',{signal:options?.signal});yield {type:'start',partial:{...message,content:[]}};if(content.type==='toolCall'){yield {type:'toolcall_start',contentIndex:0,partial:{...message,content:[]}};yield {type:'toolcall_delta',contentIndex:0,delta:JSON.stringify(content.arguments),partial:message};yield {type:'toolcall_end',contentIndex:0,toolCall:content,partial:message};}else{yield {type:'text_start',contentIndex:0,partial:message};yield {type:'text_delta',contentIndex:0,delta:content.text,partial:message};yield {type:'text_end',contentIndex:0,content:content.text,partial:message};}yield {type:'done',reason:message.stopReason,message};if(lane==='parent'&&content.type==='text')await fetch('http://127.0.0.1:${port}/done');}};
}});}`;
  await writeFile(join(agentDir, 'extensions/node7-provider.mjs'), provider);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(OMO_|SENPI_|PI_|OSC7577|NODE_OPTIONS|BUN_OPTIONS)/.test(key)));
  Object.assign(env, { HOME: home, PATH: `${fixtureBin}:${process.env.PATH}`, OMO_CODING_AGENT_DIR: agentDir, SENPI_CODING_AGENT_DIR: agentDir,
    OMO_RUNTIME: 'node', SENPI_RUNTIME: 'node', OMO_DISABLE_POSTHOG: '1' });
  let engine = openEngine({ engineDir, cwd: fixture, env, runtime: values.runtime });
  const engines = [engine];
  const sessions = [];
  let outcome, cleanup, ownerDeath;
  try {
    const manifest = JSON.parse(await readFile(join(engineDir, 'engine-manifest.json'), 'utf8'));
    const protocol = successful(await engine.request({ type: 'get_protocol_info' }));
    assert.equal(protocol.runtimeIdentity.artifactId, manifest.artifactId, 'loaded runtime must match the selected node7 artifact');
    const profile = { version: 1, workspaceId: 'workspace', workspaceRoot, chatId: 'chat', generation: 'one',
      artifactRoot, taskStateRoot, durableSessionDir, mode: 'isolated' };
    const opened = successful(await engine.request({ type: 'open_session', cwd: primary, workspaceRuntime: profile,
      auto_title: false, provider: 'node7', modelId: 'mock' }));
    sessions.push(opened.sessionId);
    const timer = setTimeout(() => {
      const error = new Error('nested tasks did not reach completion and held-child barriers');
      completed.reject(error); held.reject(error); gitGate.reject(error);
    }, 90_000);
    const arrivals = Promise.all([completed.promise, held.promise, gitGate.promise]);
    try {
      successful(await engine.request({ type: 'prompt', sessionId: opened.sessionId, message: 'N7_PARENT' }));
      await arrivals;
    } finally { clearTimeout(timer); }
    const taskFiles = (await readdir(join(taskStateRoot, 'tasks'))).filter(name => name.endsWith('.json'));
    const beforeDeath = await Promise.all(taskFiles.map(async name => JSON.parse(await readFile(join(taskStateRoot, 'tasks', name), 'utf8'))));
    const parked = beforeDeath.find(record => record.name === 'parked');
    assert.ok(parked && Number.isInteger(parked.host_pid), 'held child has a recorded live owner');
    assert.equal(parked.status, 'running');
    assert.equal(parked.residency_state, 'resident');
    const ownerEnvironment = (await readFile(`/proc/${parked.host_pid}/environ`, 'utf8')).split('\0');
    assert.ok(ownerEnvironment.includes(`HOME=${home}`), 'kill only the recorded owner in this unique fixture HOME');
    process.kill(parked.host_pid, 'SIGKILL');
    await assert.rejects(engine.close([]), /engine did not exit cleanly/);
    sessions.length = 0;
    ownerDeath = { pid: parked.host_pid, taskId: parked.task_id, before: parked, exit: engine.records.findLast(record => record.event === 'process-closed') };
    recovering = true;
    barrier.closeAllConnections();
    engine = openEngine({ engineDir, cwd: fixture, env, runtime: values.runtime }); engines.push(engine);
    const resumed = successful(await engine.request({ type: 'open_session', cwd: primary, workspaceRuntime: profile,
      sessionPath: opened.state.sessionFile, auto_title: false, provider: 'node7', modelId: 'mock' }));
    sessions.push(resumed.sessionId);
    assert.equal(resumed.state.sessionId, opened.state.sessionId);
    const recoveryTimer = setTimeout(() => recovered.reject(new Error('retained child did not resume after owner death')), 90_000);
    try { await recovered.promise; } finally { clearTimeout(recoveryTimer); }
    cleanup = await engine.close(sessions); sessions.length = 0;
    const recoveredRecord = JSON.parse(await readFile(join(taskStateRoot, 'tasks', `${parked.task_id}.json`), 'utf8'));
    assert.equal(recoveredRecord.status, 'running');
    assert.equal(recoveredRecord.residency_state, 'persisted_only');
    assert.equal(recoveredRecord.isolation.merged_dir, parked.isolation.merged_dir);
    ownerDeath.after = recoveredRecord;
    const registrations = await Promise.all((await readdir(join(taskStateRoot, 'worktrees'))).filter(name => name.endsWith('.json'))
      .map(async name => JSON.parse(await readFile(join(taskStateRoot, 'worktrees', name), 'utf8'))));
    assert.equal(registrations.length, 3, 'actual nested and recovered children must be registered');
    const observations = [];
    for (const registration of registrations) {
      assert.equal(registration.repository, repository);
      assert.equal(registration.backend, 'git-worktree-v1');
      assert.equal(registration.owner, 'owner');
      assert.equal(registration.status, registration.taskId === ownerDeath.taskId ? 'ready' : 'retained');
      assert.equal(git(registration.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']), repository);
      assert.equal(git(registration.cwd, ['rev-parse', '--abbrev-ref', 'HEAD']), 'HEAD');
      const roots = JSON.parse(await readFile(join(registration.runtimeRoot, 'evidence/roots.json'), 'utf8'));
      assert.deepEqual(roots, { cwd: registration.cwd, home, tmp: join(registration.runtimeRoot, 'tmp'),
        evidence: join(registration.runtimeRoot, 'evidence'), scripts: join(registration.runtimeRoot, 'scripts'), state: taskStateRoot });
      assert.equal(await readFile(join(registration.cwd, 'working.txt'), 'utf8'), 'parent working snapshot');
      assert.equal(await readFile(join(registration.cwd, '.omo/omo.json'), 'utf8'), config);
      await assert.rejects(readFile(join(registration.cwd, '.omo/webchat-runtime/never-copy')), { code: 'ENOENT' });
      observations.push({ registration, roots });
    }
    assert.equal(new Set(registrations.map(record => record.cwd)).size, 3);
    await assert.rejects(readFile(join(repository, 'objects/info/alternates')), { code: 'ENOENT' });
    for (const entry of await readdir(join(repository, 'objects'), { recursive: true, withFileTypes: true })) {
      const info = await lstat(join(entry.parentPath, entry.name));
      assert.equal(info.isSymbolicLink(), false);
      if (info.isFile()) assert.equal(info.nlink, 1, 'private objects must not be hardlinked to shared storage');
    }
    await assert.rejects(readFile(join(primary, 'unmerged.txt')), { code: 'ENOENT' });
    await assert.rejects(readdir(join(home, '.omo/wt')), { code: 'ENOENT' });
    const homeEntries = await readdir(home, { recursive: true });
    assert.equal(homeEntries.some(path => path.endsWith('-artifacts')), false, 'eval scratch must not follow transcripts into HOME');
    assert.equal(await readFile(join(home, 'identity'), 'utf8'), 'durable-home-canary');
    assert.equal(git(workspaceRoot, ['rev-parse', 'HEAD']), sourceHead);
    assert.equal(await readFile(join(workspaceRoot, 'source.txt'), 'utf8'), 'original source\n');
    assert.equal(await readFile(join(workspaceRoot, '.omo/omo.json'), 'utf8'), config);
    assert.deepEqual(await readFile(join(workspaceRoot, '.git/index')), sourceIndex);
    outcome = { status: 'PASS', scenario: 'nested-task-roots', runtime: values.runtime, artifactId: manifest.artifactId, observations, ownerDeath, raceProof };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    outcome = { status: 'FAIL', scenario: 'nested-task-roots', error: error.stack, ownerDeath };
    process.exitCode = 1;
  } finally {
    if (cleanup === undefined) {
      try { cleanup = await engine.close(sessions); }
      catch (error) { cleanup = { error: String(error) }; process.exitCode = 1; }
    }
    barrier.closeAllConnections();
    await new Promise(resolveClose => barrier.close(resolveClose));
    await cp(taskStateRoot, join(evidence, 'fixture-state'), { recursive: true });
    await cp(durableSessionDir, join(evidence, 'fixture-transcripts'), { recursive: true });
    await cp(join(artifactRoot, 'evidence'), join(evidence, 'fixture-primary-evidence'), { recursive: true });
    await writeFile(join(evidence, 'nested-task-roots.rpc.json'), JSON.stringify(engines.flatMap(item => item.records), null, 2));
    await writeFile(join(evidence, 'nested-task-roots.stderr.log'), engines.map(item => item.stderr).join('\n'));
    await writeFile(join(evidence, 'nested-task-roots.result.json'), JSON.stringify({ ...outcome, cleanup, fixture }, null, 2));
    await rm(fixture, { recursive: true, force: true });
  }
  console.log(JSON.stringify(outcome));
}

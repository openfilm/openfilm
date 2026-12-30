import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, listProjects, openProject } from 'openfilm/kernel/server/projects';
import { logFile, readLog } from './chat-store.mjs';
import { AgentSession } from './agents.mjs';
import { agentProblem, registerLocalAgentIpc, sentError, toolTouches, turnModel } from './local-agents-ipc.mjs';

test("a start that fails is written in the log of the turn it was for, with why", async () => {
  const handlers = new Map();
  registerLocalAgentIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, { trusted: () => true });
  const project = mkdtempSync(join(tmpdir(), 'openfilm-ipc-'));
  const event = { sender: { once() {}, isDestroyed: () => false, send() {} } };
  /* the own key with no models set up: refused before anything starts */
  const r = await handlers.get('desktop:local-agents:start')(event, { agent: 'byok', cwd: project, meta: { turnId: 'local:startfail1' } });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'not-ready');
  /* the log is written by a stream: in its time (Windows' can take longer than a moment) */
  let start;
  for (const end = Date.now() + 5000; !start && Date.now() < end; await new Promise((done) => setTimeout(done, 25))) {
    start = readLog(project, 'local:startfail1')?.events.find((e) => e.kind === 'start');
  }
  assert.ok(start, 'the turn has a log');
  assert.equal(start.ok, false);
  assert.equal(start.error, r.error);
  assert.equal(start.agent, 'byok');
  assert.equal(start.meta.turnId, 'local:startfail1');
});

test('an agent that failed, as its problem is kept: its name, why, the step, the last of its stderr and its turn\'s log', () => {
  const session = { stderr: 'a\nb\nc\nd\ne\nError: write EPIPE\n' };
  const e = Object.assign(new Error('ACP connection closed'), { code: -32603 });
  assert.deepEqual(agentProblem({ agent: 'codex', cwd: '/p/Film', session }, 'prompt', e, 'local:abc'), {
    area: 'agent', agent: 'Codex', agentId: 'codex', what: 'ACP connection closed', step: 'prompt', code: '-32603',
    project: '/p/Film', log: join('/p/Film', '.openfilm', 'logs', 'local-abc.jsonl'), stderr: 'b\nc\nd\ne\nError: write EPIPE',
  });
  /* a session that says how it failed (agents.mjs `failure()`): its step, program and own logs */
  const told = { failure: () => ({ step: 'session/new', program: '/x/codex', stderr: '', ownLogs: '/h/.codex' }) };
  assert.deepEqual(agentProblem({ agent: 'codex', cwd: '/p/Film', session: told }, 'start', new Error('Internal error')), {
    area: 'agent', agent: 'Codex', agentId: 'codex', what: 'Internal error', step: 'session/new', project: '/p/Film', program: '/x/codex', ownLogs: '/h/.codex',
  });
  assert.equal(agentProblem({ agent: 'byok', cwd: '/p' }, 'start', 'no models').agent, 'Own key');
});

test('concurrent desktop checks stay in separate project caches outside library discovery (#785)', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-agent-scratch-'));
  const previous = ['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_LIBRARY', 'OPENFILM_SAVED'].map(key => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  for (const [key] of previous) process.env[key] = join(dir, key);
  const handlers = new Map();
  const ipc = registerLocalAgentIpc({ handle: (name, fn) => handlers.set(name, fn) }, { trusted: () => true });
  t.after(() => ipc.closeAll());
  const event = { sender: { once() {}, isDestroyed: () => false, send() {} } };
  t.mock.method(AgentSession.prototype, 'start', async function () { return { scratch: this.opts.env.OPENFILM_SCRATCH }; });
  t.mock.method(AgentSession.prototype, 'close', () => {});
  const check = async (cwd, name) => {
    const { key, info } = await handlers.get('desktop:local-agents:start')(event, { agent: 'codex', cwd, meta: { sessionId: '../untrusted' } });
    assert.equal(info.scratch, join(cwd, '.openfilm', 'cache', 'look', 'checks', key));
    assert.equal(existsSync(info.scratch), false, 'no scratch files needed for an ordinary conversation');
    const copy = join(info.scratch, name);
    mkdirSync(copy, { recursive: true });
    writeFileSync(join(copy, 'film.html'), '<html></html>');
    return copy;
  };
  const a = await createProject('Film A'), b = await createProject('Film B');
  const checks = await Promise.all([check(a.path, '_openfilm_diag_nocap'), check(b.path, 'openfilm_diag_nocap'), check(a.path, '_openfilm_diag_nocap')]);
  assert.equal(new Set(checks).size, 3);
  const listed = async () => (await listProjects({ listedOnly: true })).map(p => p.name).sort();
  assert.deepEqual(await listed(), ['Film A', 'Film B']);
  for (const copy of checks) assert.equal(existsSync(join(copy, '.openfilm', 'id')), false);
  // A matching name never hides a real project, whether discovered or opened explicitly.
  const real = join(process.env.OPENFILM_LIBRARY, '_openfilm_diag_nocap');
  mkdirSync(real);
  writeFileSync(join(real, 'film.html'), '<html></html>');
  await openProject(join(dir, 'openfilm_diag_nocap'));
  assert.deepEqual(await listed(), ['Film A', 'Film B', '_openfilm_diag_nocap', 'openfilm_diag_nocap']);
});

test('Codex video reads reach the window, replay and turn log as counts without media or references (#888)', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'of-video-log-'));
  const meta = { turnId: 'local:video-read' };
  const input = { server: 'codex_apps', tool: 'video_understanding.video_view', arguments: { source_ref: 'private-ref', cursor: 'private-cursor' } };
  const content = [{ type: 'image', data: 'private-image' }, { type: 'audio', data: 'private-audio' }, { type: 'text', text: 'private-url' }];
  const rawOutput = { result: { content, structuredContent: { next_cursor: 'private-cursor' } } };
  const other = { sessionUpdate: 'tool_call', toolCallId: 'external', kind: 'read', status: 'completed',
    rawInput: { ...input, server: 'external', arguments: {} }, rawOutput: { result: { content: [{ type: 'text', text: 'public' }] } } };
  t.mock.method(AgentSession.prototype, 'start', async () => ({}));
  t.mock.method(AgentSession.prototype, 'prompt', async function () {
    const emit = this.opts.onUpdate;
    emit({ sessionUpdate: 'tool_call', toolCallId: 'view', kind: 'execute', status: 'in_progress', rawInput: input });
    emit({ sessionUpdate: 'tool_call', toolCallId: 'meta', kind: 'execute', status: 'completed',
      rawInput: { ...input, tool: 'video_understanding.get_metadata', arguments: { path: 'private-path' } },
      rawOutput: { result: { content: [{ type: 'text', text: 'private-source-ref' }] } } });
    emit({ sessionUpdate: 'tool_call_update', toolCallId: 'view', status: 'completed', rawOutput,
      content, _meta: { source_ref: 'private-ref' } });
    emit({ sessionUpdate: 'tool_call_update', toolCallId: 'failed', status: 'failed', rawInput: input,
      rawOutput: { error: { message: 'private-path' } } });
    emit(other);
    return 'end_turn';
  });
  t.mock.method(AgentSession.prototype, 'close', () => {});
  const handlers = new Map(), events = [], touched = [];
  const ipc = registerLocalAgentIpc({ handle: (name, fn) => handlers.set(name, fn) },
    { trusted: () => true, onTouch: e => touched.push(e) });
  t.after(() => { ipc.closeAll(); rmSync(cwd, { recursive: true, force: true }); });
  const event = { sender: { once() {}, isDestroyed: () => false, send: (_, e) => events.push(e) } };
  const call = (name, opts) => handlers.get('desktop:local-agents:' + name)(event, opts);
  const { key } = await call('start', { agent: 'codex', cwd, meta });
  assert.equal((await call('prompt', { key, meta, text: 'describe the clip' })).ok, true);
  const replay = (await call('running', {}))[0].events;
  let log;
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 25))) {
    log = readLog(cwd, meta.turnId)?.events;
    if (log?.at(-1)?.kind === 'done') break;
  }
  for (const source of [events, replay, log]) {
    assert.doesNotMatch(JSON.stringify(source), /private-/);
    const updates = source.filter(e => e.kind === 'update').map(e => e.update);
    assert.equal(updates[0].rawInput.tool, input.tool);
    assert.equal(updates[1].rawInput.tool, 'video_understanding.get_metadata');
    assert.deepEqual(updates[2].rawOutput, { frames: 1, audioClips: 1, isError: false });
    assert.equal(updates[2].status, 'completed');
    assert.equal(updates[3].rawOutput.isError, true);
    assert.deepEqual(updates[4], other);
  }
  assert.deepEqual(touched, [], 'a video read is not a project write');
  assert.equal(rawOutput.result.content[1].data, 'private-audio', 'the source object remains untouched');
});

async function workingAgent(t, info) {
  const cwd = mkdtempSync(join(tmpdir(), 'of-agent-input-'));
  const handlers = new Map(), events = [], prompts = [];
  const ipc = registerLocalAgentIpc({ handle: (name, fn) => handlers.set(name, fn) }, { trusted: () => true });
  t.after(() => { ipc.closeAll(); rmSync(cwd, { recursive: true, force: true }); });
  const sender = { once() {}, isDestroyed: () => false, send: (_, e) => events.push(e) };
  t.mock.method(AgentSession.prototype, 'start', async () => info);
  t.mock.method(AgentSession.prototype, 'close', () => {});
  const cancel = t.mock.method(AgentSession.prototype, 'cancel', async () => {});
  let reply, next = Promise.withResolvers();
  t.mock.method(AgentSession.prototype, 'prompt', function (blocks, { turnId }) {
    this.opts.onSend?.({ prompt: blocks });
    prompts.push([turnId, blocks[0].text]);
    reply = Promise.withResolvers();
    next.resolve();
    next = Promise.withResolvers();
    return reply.promise;
  });
  const turnId = 'local:input';
  const call = (name, opts) => handlers.get('desktop:local-agents:' + name)({ sender }, opts);
  const { key } = await call('start', { agent: 'codex', cwd });
  const done = call('prompt', { key, meta: { turnId }, text: 'Start' });
  const request = (name, opts) => call(name, { key, turnId, ...opts });
  // Let the current prompt end, then wait for the next prompt or the turn's final result.
  const finish = (reason = 'end_turn') => { reply.resolve(reason); return Promise.race([done, next.promise]); };
  return { request, turnId, prompts, events, finish, cancel };
}

test('a refused prompt never sends the queued follow-up to a steering-only adapter (#951)', async t => {
  const { request, turnId, prompts, events, finish, cancel } = await workingAgent(t, { steering: true });
  const input = { behavior: 'followUp', messageId: 'next', label: 'Shorter', text: 'Shorter' };
  assert.equal((await request('steer', input)).outcome, 'queued');
  assert.equal((await finish('refusal')).stopReason, 'refusal');
  assert.equal((await request('steer', { ...input, messageId: 'late' })).outcome, 'failed');
  assert.deepEqual(events.filter(e => e.kind === 'input').map(e => e.state), ['followUp']);
  assert.deepEqual(prompts, [[turnId, 'Start']]);
  assert.equal(cancel.mock.callCount(), 0);
});

test('without native queuing, follow-ups wait in order on one turn, can be recalled and stop with it (#951)', async t => {
  const { request, turnId, prompts, events, finish, cancel } = await workingAgent(t, {});
  for (const text of ['First', 'Withdraw', 'Second', 'Last']) {
    const input = { behavior: 'followUp', messageId: text, label: text, text, draft: { text } };
    assert.equal((await request('steer', input)).outcome, 'queued');
  }
  assert.equal((await request('recall', { messageId: 'Withdraw' })).ok, true);
  const [turn] = await request('running');
  assert.deepEqual(turn.events.flatMap(e => e.draft ? [e.draft.text] : []), ['First', 'Second', 'Last']);
  assert.deepEqual(prompts, [[turnId, 'Start']]);
  await finish();
  assert.equal((await request('recall', { messageId: 'First' })).ok, false);
  await finish();
  assert.equal(cancel.mock.callCount(), 0);
  await request('cancel');
  assert.equal((await finish()).stopReason, 'cancelled');
  assert.deepEqual(prompts, [[turnId, 'Start'], [turnId, 'First'], [turnId, 'Second']]);
  assert.deepEqual(events.filter(e => e.kind === 'input' && !e.state).map(e => e.text), ['First', 'Second']);
});

test('the idle warning survives reload and only the owning window can extend its live request', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'of-agent-wait-'));
  const meta = { turnId: 'local:waiting', projectId: 'one' };
  const active = Promise.withResolvers(), finish = Promise.withResolvers();
  t.mock.method(AgentSession.prototype, 'start', async () => ({}));
  t.mock.method(AgentSession.prototype, 'prompt', async function () {
    this.modelWait = { waitId: 'current', timeoutMs: 900000, waitedMs: 300000, step: 'session/prompt', agentLabel: 'Codex' };
    this.opts.onWait(this.modelWait);
    active.resolve();
    await finish.promise;
    this.clearModelWait();
    return 'end_turn';
  });
  t.mock.method(AgentSession.prototype, 'close', () => {});
  const handlers = new Map(), events = [];
  const ipc = registerLocalAgentIpc({ handle: (name, fn) => handlers.set(name, fn) }, { trusted: () => true });
  t.after(() => { ipc.closeAll(); rmSync(cwd, { recursive: true, force: true }); });
  const event = { sender: { once() {}, isDestroyed: () => false, send: (_, e) => events.push(e) } };
  const call = (name, options, owner = event) => handlers.get('desktop:local-agents:' + name)(owner, options);
  const { key } = await call('start', { agent: 'codex', cwd, meta });
  const pending = call('prompt', { key, meta, text: 'hello' });
  await active.promise;
  const request = { key, waitId: 'current' };
  assert.equal((await call('running', {}))[0].events.at(-1).wait.waitId, 'current');
  assert.equal((await call('wait', request, { sender: {} })).ok, false);
  assert.equal((await call('wait', { key, waitId: 'previous' })).ok, false);
  assert.equal((await call('wait', request)).ok, true);
  assert.equal(events.at(-1).wait.timeoutMs, 0);
  finish.resolve();
  assert.equal((await pending).ok, true);
  assert.equal((await call('wait', request)).ok, false);
});

test('a confirmed stall closes its session and names the same turn log in chat and diagnostics', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'openfilm-stall-'));
  const meta = { turnId: 'local:stalled' };
  const stall = { step: 'session/prompt', waitedMs: 301000, timeoutMs: 300000, agentLabel: 'Codex' };
  t.mock.method(AgentSession.prototype, 'start', async () => ({}));
  t.mock.method(AgentSession.prototype, 'prompt', async function () {
    this.opts.onStall(stall);
    throw Object.assign(new Error('timed out'), { code: 'agent-stalled', stall });
  });
  const close = t.mock.method(AgentSession.prototype, 'close', () => {});
  const handlers = new Map(), events = [];
  const ipc = registerLocalAgentIpc({ handle: (name, fn) => handlers.set(name, fn) }, {
    trusted: () => true, env: { OPENFILM_HOME: cwd },
  });
  t.after(() => ipc.closeAll());
  const event = { sender: { once() {}, isDestroyed: () => false, send: (_, e) => events.push(e) } };
  const { key } = await handlers.get('desktop:local-agents:start')(event, { agent: 'codex', cwd, meta });
  const result = await handlers.get('desktop:local-agents:prompt')(event, { key, meta, text: 'hello' });
  assert.equal(result.code, 'agent-stalled');
  assert.equal(result.sessionClosed, true);
  assert.equal(close.mock.callCount(), 1);
  assert.deepEqual(events.map(e => e.kind), ['stalled', 'done']);
  assert.equal(events[1].stall.phase, 'stopped');
  assert.equal(join(cwd, result.stall.log), logFile(cwd, meta.turnId));
  assert.equal(result.stall.log, join('.openfilm', 'logs', 'local-stalled.jsonl'));
});

test('the error as the agent sent it, under any rewording on the way; none when it sent none', () => {
  const sent = Object.assign(new Error('Internal error'), { code: -32603, data: { details: 'stream closed' } });
  const reworded = new Error('Codex stopped while answering without saying why.', { cause: new Error('stream closed', { cause: sent }) });
  assert.deepEqual(sentError(reworded), { code: -32603, message: 'Internal error', data: { details: 'stream closed' } });
  assert.equal(sentError(new Error('not installed')), null);
});

test("the files an agent's tools change, said as a call names them and again as it ends; a command may change any", () => {
  const calls = new Map();
  const say = (update) => toolTouches(update, calls);
  assert.deepEqual(say({ sessionUpdate: 'tool_call', toolCallId: 'e1', kind: 'edit', status: 'pending', locations: [{ path: '/p/film.html' }], rawInput: { file_path: '/p/film.html' } }), ['/p/film.html']);
  assert.deepEqual(say({ sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: 'in_progress' }), [], 'its progress says nothing');
  assert.deepEqual(say({ sessionUpdate: 'tool_call_update', toolCallId: 'e1', content: [{ type: 'diff', path: '/p/title.html', oldText: 'a', newText: 'b' }] }), ['/p/title.html'], 'a file it names later');
  assert.deepEqual(say({ sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: 'completed' }), ['/p/film.html', '/p/title.html'], 'as it ends');
  assert.deepEqual(say({ sessionUpdate: 'tool_call', toolCallId: 'r1', kind: 'read', locations: [{ path: '/p/film.html' }], status: 'completed' }), [], 'reading changes nothing');
  assert.deepEqual(say({ sessionUpdate: 'tool_call', toolCallId: 'x1', kind: 'execute', rawInput: { command: 'node cut.mjs' } }), ['*']);
  assert.deepEqual(say({ sessionUpdate: 'tool_call_update', toolCallId: 'x1', status: 'completed' }), ['*']);
  assert.deepEqual(say({ sessionUpdate: 'tool_call', toolCallId: 'm1', kind: 'move', rawInput: { path: '/p/a.html' }, locations: [{ path: '/p/b.html' }] }), ['/p/b.html', '/p/a.html']);
  assert.deepEqual(say({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } }), []);
  /* a command known to change no file, as Codex judges it: none, as it begins and as it ends */
  assert.deepEqual(say({ sessionUpdate: 'tool_call', toolCallId: 'x2', kind: 'execute', status: 'in_progress', rawInput: { command: 'cd /p && cat film.html' } }), []);
  assert.deepEqual(say({ sessionUpdate: 'tool_call_update', toolCallId: 'x2', status: 'completed' }), []);
  assert.deepEqual(say({ sessionUpdate: 'tool_call', toolCallId: 'x3', kind: 'execute', rawInput: { command: ['/bin/zsh', '-lc', "sed -n 1,120p film.html | rg 'title'"] } }), []);
  assert.deepEqual(say({ sessionUpdate: 'tool_call', toolCallId: 'x4', kind: 'execute', rawInput: { command: 'cat > title.css <<EOF\nh1{}\nEOF' } }), ['*'], 'one that writes');
});

test('model transport details are present in the desktop diagnostic report', () => {
  const modelConnection = { host: 'relay.example', phase: 'streaming', status: 200, code: 'UND_ERR_SOCKET', elapsedMs: 3873, retries: 2 };
  const error = Object.assign(new Error('The connection to the model service was interrupted.'), { code: -32603, data: { modelConnection } });
  const problem = agentProblem({ agent: 'openfilm', cwd: '/p' }, 'prompt', error);
  assert.equal(problem.code, 'UND_ERR_SOCKET');
  assert.ok(problem.what.endsWith(JSON.stringify(modelConnection)));
});

test("a Copilot turn's model, read once its usage record has reached the file; another agent's turn doesn't wait", async () => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-copilot-'));
  mkdirSync(join(home, 'session-state', 'cop-24680'), { recursive: true });
  const file = join(home, 'session-state', 'cop-24680', 'events.jsonl');
  const from = Date.now();
  const at = (ms) => new Date(from + ms).toISOString();
  writeFileSync(file, `${JSON.stringify({ type: 'user.message', data: { content: 'Make a title' }, timestamp: at(0) })}
`);
  /* a one-request turn: Copilot writes the request's usage record a moment after the prompt has answered */
  const usage = { type: 'session.usage_record', timestamp: at(50), data: { usage: { model: 'gpt-6-luna', modelDisplayName: 'GPT-6 Luna', apiCallId: 'a1' } } };
  setTimeout(() => appendFileSync(file, `${JSON.stringify(usage)}
`), 200);
  const env = { COPILOT_HOME: home };
  assert.equal(await turnModel({ agent: 'copilot', sessionId: 'cop-24680', from, env }), 'GPT-6 Luna');

  const started = Date.now();
  assert.equal(await turnModel({ agent: 'claude', sessionId: 'cop-24680', from, env }), null);
  assert.ok(Date.now() - started < 100, 'not waited for');
});

test("Studio's own question: answered by the agent's model in a session of its own, its words whole, every permission refused", async () => {
  /* DeepSeek Harness as a fake over ACP: it asks to run a command (refused), then answers in two pieces */
  const { setChosenPaths } = await import('./agents.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'of-ask-'));
  const program = join(dir, 'dsh.mjs');
  writeFileSync(program, `let buf = '';
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
let prompt = null;
const configOptions = [{ id: 'model', category: 'model', name: 'Model', type: 'select', currentValue: 'a',
  options: [{ value: 'a', name: 'Model A' }, { value: 'b', name: 'Model B' }] }];
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } }, authMethods: [] } });
    else if (m.method === 'session/new') send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's1', configOptions } });
    else if (m.method === 'session/set_config_option') {
      configOptions[0].currentValue = m.params.value;
      send({ jsonrpc: '2.0', id: m.id, result: { configOptions } });
    }
    else if (m.method === 'session/prompt') {
      prompt = m;
      send({ jsonrpc: '2.0', id: 900, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { toolCallId: 't1', title: 'rm -rf' }, options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }] } });
    } else if (m.id === 900) {
      const update = (u) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: u } });
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '{"lines": ["Hal' } });
      const images = prompt.params.prompt.filter((block) => block.type === 'image');
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'lo."], "refused": ' + JSON.stringify(m.result?.outcome?.outcome ?? null) + ', "model": ' + JSON.stringify(configOptions[0].currentValue) + ', "images": ' + JSON.stringify(images) + '}' } });
      send({ jsonrpc: '2.0', id: prompt.id, result: { stopReason: 'end_turn' } });
    }
  }
});
setInterval(() => {}, 1000);
`);
  setChosenPaths({ deepseek: program });
  try {
    const agents = registerLocalAgentIpc({ handle: () => {} }, { trusted: () => true });
    const image = { mimeType: 'image/jpeg', data: 'Y2FudmFz' };
    const answer = await agents.ask('deepseek', 'Translate: Hello.', undefined, { model: 'b' }, [image]);
    assert.deepEqual(JSON.parse(answer), { lines: ['Hallo.'], refused: 'cancelled', model: 'b', images: [{ type: 'image', ...image }] });
    await assert.rejects(agents.ask('nobody', 'hi'), /Unknown agent/);
    assert.equal(agents.lastAgent(), null, 'a question of Studio\'s is not the chat\'s conversation');
  } finally {
    setChosenPaths({});
  }
});

test("a long agent record is read into the turn's model log off the main thread: the app answers meanwhile (#431)", async () => {
  const { keepAgentRecord } = await import('./local-agents-ipc.mjs');
  const { claudeProjectName } = await import('./agent-records.mjs');
  const home = mkdtempSync(join(tmpdir(), 'of-record-'));
  const cwd = join(home, 'film');
  mkdirSync(join(cwd, '.openfilm'), { recursive: true });
  const dir = join(home, 'claude', 'projects', claudeProjectName(cwd));
  mkdirSync(dir, { recursive: true });
  /* a turn of many requests, each tool result long: every request carries all of them again */
  const at = (n) => new Date(Date.UTC(2026, 10, 12, 0, 0, 0, n)).toISOString();
  const rows = [{ type: 'user', uuid: 'u0', parentUuid: null, timestamp: at(1), message: { role: 'user', content: [{ type: 'text', text: 'Make a film' }] } }];
  const ROUNDS = 300;
  for (let i = 0; i < ROUNDS; i += 1) {
    rows.push({ type: 'assistant', uuid: `r${i}`, parentUuid: rows.at(-1).uuid, timestamp: at(10 + i * 4), requestId: `req${i}`,
      message: { id: `msg${i}`, model: 'claude-x', role: 'assistant', content: [{ type: 'tool_use', id: `tu${i}`, name: 'Bash', input: { command: 'openfilm film look' } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } } });
    rows.push({ type: 'user', uuid: `u${i + 1}`, parentUuid: `r${i}`, timestamp: at(12 + i * 4), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `tu${i}`, content: `${i} ${'x'.repeat(40_000)}`, is_error: false }] } });
  }
  writeFileSync(join(dir, 'sess-long-1.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  /* the longest the main thread went without a tick while the record was read */
  let last = performance.now(), longest = 0;
  const tick = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5);
  const logged = [];
  try {
    await keepAgentRecord({ agent: 'claude', sessionId: 'sess-long-1', cwd, turnId: 'local:long1', from: 0, to: Date.now(), settleMs: 0, env: { CLAUDE_CONFIG_DIR: join(home, 'claude') }, log: (line) => logged.push(line) });
    /* (a tick after it, to count a stretch that ran up to its end) */
    await new Promise((done) => setTimeout(done, 30));
  } finally { clearInterval(tick); }
  assert.deepEqual(logged, []);
  const { logsDir } = await import('./chat-store.mjs');
  const { readFileSync } = await import('node:fs');
  assert.equal(readFileSync(join(logsDir(cwd), 'local-long1.model.jsonl'), 'utf8').trim().split('\n').length, ROUNDS);
  assert.ok(longest < 250, `the main thread stood still for ${Math.round(longest)} ms`);
});

test('updates wait for running turns and refuse new starts and prompts while installing', async t => {
  const { setChosenPaths } = await import('./agents.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'of-updating-'));
  const program = join(dir, 'dsh.mjs');
  writeFileSync(program, `let buf='';
const send = m => process.stdout.write(JSON.stringify(m)+'\\n');
process.stdin.on('data', d => { buf+=d; let n; while((n=buf.indexOf('\\n'))>=0){
 const m=JSON.parse(buf.slice(0,n));buf=buf.slice(n+1);let result;
 if(m.method==='initialize')result={protocolVersion:1,agentCapabilities:{},authMethods:[]};
 else if(m.method==='session/new')result={sessionId:'s1'};
 else if(m.method==='session/prompt'){send({jsonrpc:'2.0',method:'session/update',params:{sessionId:'s1',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Ready'}}}});setTimeout(()=>send({jsonrpc:'2.0',id:m.id,result:{stopReason:'end_turn'}}),30);continue;}
 if(result)send({jsonrpc:'2.0',id:m.id,result});
}});`);
  setChosenPaths({ deepseek: program });
  const handlers = new Map(); let updating = true;
  const api = registerLocalAgentIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    trusted: () => true, isAgentUpdating: id => id === 'deepseek' && updating,
  });
  t.after(() => { api.closeAll(); setChosenPaths({}); });
  const event = { sender: { once() {}, isDestroyed: () => false, send() {} } };
  const start = opts => handlers.get('desktop:local-agents:start')(event, { agent: 'deepseek', cwd: dir, ...opts });
  assert.equal((await start()).code, 'agent-updating');
  updating = false;
  const opened = await start(); assert.equal(opened.ok, true, opened.error);
  const prompt = () => handlers.get('desktop:local-agents:prompt')(event, { key: opened.key, text: 'hi' });
  const pending = prompt();
  assert.equal(api.isAgentBusy('deepseek'), true);
  assert.equal(api.isAgentBusy('claude'), false);
  const answer = await pending; assert.equal(answer.ok, true, answer.error);
  assert.equal(api.isAgentBusy('deepseek'), false);
  updating = true;
  assert.equal((await prompt()).code, 'agent-updating');
  assert.equal(api.isAgentBusy('deepseek'), false, 'a refused turn never starts');
});

test('an external ACP agent can continue in the same session after a stop', { timeout: 15_000 }, async (t) => {
  const { setChosenPaths } = await import('./agents.mjs');
  const cwd = mkdtempSync(join(tmpdir(), 'of-acp-recovery-'));
  const program = join(cwd, 'dsh.mjs');
  writeFileSync(program, `
import { createInterface } from 'node:readline';
let pending;
let ignoreCancel = false;
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
const answer = (id) => send({ id, result: { stopReason: 'end_turn' } });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } }, authMethods: [] } });
  if (method === 'session/new') send({ id, result: { sessionId: 's1' } });
  if (method === 'session/resume') send({ id, result: {} });
  if (method === 'session/prompt') {
    const text = params.prompt.map(({ text }) => text).join('\\n');
    send({ method: 'session/update', params: { sessionId: params.sessionId, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text },
    } } });
    if (text.includes('Continue the interrupted task') || text.includes('Resume using the handoff record')) answer(id);
    else { pending = id; ignoreCancel = text.includes('Hold through cancellation'); }
  }
  if (method === 'session/cancel' && pending != null && !ignoreCancel) answer(pending);
}
`);
  setChosenPaths({ deepseek: program });
  const handlers = new Map();
  const api = registerLocalAgentIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, { trusted: () => true });
  t.after(() => { api.closeAll(); setChosenPaths({}); });
  const messages = [];
  let first;
  const started = new Promise((resolve) => { first = resolve; });
  const event = { sender: { once() {}, isDestroyed: () => false, send(_channel, data) {
    if (data.update?.sessionUpdate !== 'agent_message_chunk') return;
    messages.push(data.update.content.text);
    first();
  } } };
  const request = (method, opts) => handlers.get(`desktop:local-agents:${method}`)(event, opts);
  const { key } = await request('start', { agent: 'deepseek', cwd });
  assert.ok(key);
  const meta = { turnId: 'local:resume1' };
  const pending = request('prompt', { key, meta, text: 'Original request' });
  await started;
  await request('cancel', { key, turnId: meta.turnId });
  assert.equal((await pending).stopReason, 'cancelled', 'the stop is kept even if the adapter reports end_turn');
  assert.equal((await request('prompt', { key, meta: { ...meta, recovery: true }, text: 'Saved partial answer' })).stopReason, 'end_turn');
  assert.match(messages.at(-1), /Continue the interrupted task[\s\S]*Saved partial answer/);
  const stuck = { turnId: 'local:resume2' };
  const unfinished = request('prompt', { key, meta: stuck, text: 'Hold through cancellation' });
  await request('cancel', { key, turnId: stuck.turnId });
  assert.equal((await request('running'))[0].stopping, true);
  assert.deepEqual(await unfinished, { ok: true, stopReason: 'cancelled', sessionClosed: true });
  const reopened = await request('start', { agent: 'deepseek', cwd, resume: 's1' });
  assert.ok(reopened.info?.resumed);
  assert.notEqual(reopened.key, key);
  assert.equal((await request('prompt', { key: reopened.key, meta: { ...stuck, recovery: true }, text: 'Saved reply' })).stopReason, 'end_turn');
  const handoff = 'Resume using the handoff record';
  assert.equal((await request('prompt', { key: reopened.key, meta: { ...stuck, recovery: true, handoff: true }, text: handoff })).stopReason, 'end_turn');
  assert.equal(messages.at(-1), handoff, 'the receiving agent gets the handoff as a prompt in its own session');
});

test("a turn the agent refused before saying or doing anything: its process goes once the turn is over, and the next message starts it afresh, its conversation taken up again; one that failed partway, or is spoken to again at once, keeps it", { timeout: 20_000 }, async (t) => {
  /* DeepSeek Harness as a fake over ACP: a message with "Refuse" is refused at once, as an agent refuses one for the
     account's quota (Google Antigravity's words); one with "Partway" after it has said something */
  const { setChosenPaths } = await import('./agents.mjs');
  const cwd = mkdtempSync(join(tmpdir(), 'of-acp-refused-'));
  const program = join(cwd, 'dsh.mjs');
  writeFileSync(program, `
import { createInterface } from 'node:readline';
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } }, authMethods: [] } });
  if (method === 'session/new') send({ id, result: { sessionId: 'conversation-' + process.pid } });
  if (method === 'session/resume') send({ id, result: {} });
  if (method === 'session/prompt') {
    const text = params.prompt.map((block) => block.text ?? '').join('\\n');
    const say = (words) => send({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } } } });
    if (text.includes('Refuse')) send({ id, error: { code: -32603, message: 'Internal error', data: 'Resource has been exhausted (e.g. check quota).' } });
    else if (text.includes('Partway')) {
      say('Working on it');
      send({ id, error: { code: -32603, message: 'Internal error', data: 'Resource has been exhausted (e.g. check quota).' } });
    } else {
      say('Hello');
      send({ id, result: { stopReason: 'end_turn' } });
    }
  }
}
`);
  setChosenPaths({ deepseek: program });
  const handlers = new Map();
  const api = registerLocalAgentIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, { trusted: () => true });
  t.after(() => { api.closeAll(); setChosenPaths({}); });
  const exited = new Set();
  const event = { sender: { once() {}, isDestroyed: () => false, send(_channel, data) { if (data.kind === 'exit') exited.add(data.key); } } };
  const request = (method, opts) => handlers.get(`desktop:local-agents:${method}`)(event, opts);

  const refused = await request('start', { agent: 'deepseek', cwd });
  const partway = await request('start', { agent: 'deepseek', cwd });
  const retried = await request('start', { agent: 'deepseek', cwd });
  assert.ok(refused.ok && partway.ok && retried.ok, refused.error ?? partway.error ?? retried.error);

  const first = await request('prompt', { key: refused.key, meta: { turnId: 'local:refused' }, text: 'Refuse' });
  assert.equal(first.ok, false);
  assert.match(first.error, /exhausted/, 'the agent\'s own words');
  assert.equal((await request('prompt', { key: partway.key, meta: { turnId: 'local:partway' }, text: 'Partway' })).ok, false);
  // Two prompts within one clock tick must not let the first turn close the successful retry.
  const fixedTime = Date.now();
  const clock = t.mock.method(Date, 'now', () => fixedTime);
  try {
    assert.equal((await request('prompt', { key: retried.key, meta: { turnId: 'local:retried' }, text: 'Refuse' })).ok, false);
    /* the person tries again at once: the same process answers, and it stays */
    assert.equal((await request('prompt', { key: retried.key, meta: { turnId: 'local:again' }, text: 'Hello again' })).ok, true);
  } finally { clock.mock.restore(); }

  await new Promise((done) => setTimeout(done, 3600));
  assert.ok(exited.has(refused.key), 'the page is told its process ended');
  assert.match((await request('prompt', { key: refused.key, text: 'Hello' })).error, /ended/);
  assert.equal(exited.has(partway.key), false, 'a turn that failed partway keeps its process');
  assert.equal((await request('prompt', { key: partway.key, text: 'Hello' })).ok, true);
  assert.equal(exited.has(retried.key), false, 'spoken to again before it closed: kept');
  assert.equal((await request('prompt', { key: retried.key, text: 'Hello' })).ok, true);

  /* the next message: a new process, signed in as it is now, with the conversation taken up again */
  const reopened = await request('start', { agent: 'deepseek', cwd, resume: refused.info.sessionId });
  assert.equal(reopened.ok, true, reopened.error);
  assert.equal(reopened.info.resumed, true);
  assert.equal(reopened.info.sessionId, refused.info.sessionId);
  assert.equal((await request('prompt', { key: reopened.key, meta: { turnId: 'local:after' }, text: 'Hello' })).ok, true);
});

test("a project folder about to be renamed: the chat's sessions between turns in it close and their processes end, others stay", async () => {
  /* DeepSeek Harness as a fake over ACP that only opens a session */
  const { setChosenPaths } = await import('./agents.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'of-release-'));
  const program = join(dir, 'dsh.mjs');
  writeFileSync(program, `let buf = '';
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
    else if (m.method === 'session/new') send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's1' } });
    else if (m.id != null && m.method) send({ jsonrpc: '2.0', id: m.id, result: {} });
  }
});
setInterval(() => {}, 1000);
`);
  setChosenPaths({ deepseek: program });
  const handlers = new Map();
  const agents = registerLocalAgentIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, { trusted: () => true });
  const event = { sender: { once() {}, isDestroyed: () => false, send() {} } };
  const project = join(dir, 'Untitled');
  const other = join(dir, 'Other');
  mkdirSync(project);
  mkdirSync(other);
  try {
    const here = await handlers.get('desktop:local-agents:start')(event, { agent: 'deepseek', cwd: project });
    const there = await handlers.get('desktop:local-agents:start')(event, { agent: 'deepseek', cwd: other });
    assert.ok(here.ok && there.ok, here.error ?? there.error);
    await agents.release(project);
    assert.match((await handlers.get('desktop:local-agents:prompt')(event, { key: here.key, text: 'hi' })).error, /ended/);
    /* nothing of the app's works in the folder any more: it can be renamed (Windows refused while the agent ran) */
    renameSync(project, join(dir, 'My Film'));
    /* the session in another folder is not let go of */
    assert.equal((await handlers.get('desktop:local-agents:prompt')(event, { key: there.key, text: 'hi' })).ok, true);
    handlers.get('desktop:local-agents:close')(event, { key: there.key });
  } finally {
    agents.closeAll();
    setChosenPaths({});
  }
});

test("each tool call's files told to Studio's journal as the call begins and as it ends, with its id and when the agent said it", { timeout: 15_000 }, async (t) => {
  const { setChosenPaths } = await import('./agents.mjs');
  const cwd = mkdtempSync(join(tmpdir(), 'of-acp-touch-'));
  const program = join(cwd, 'dsh.mjs');
  writeFileSync(program, `
import { createInterface } from 'node:readline';
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
const update = (sessionId, update) => send({ method: 'session/update', params: { sessionId, update } });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
  if (method === 'session/new') send({ id, result: { sessionId: 's1' } });
  if (method === 'session/prompt') {
    update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 'x1', kind: 'execute', title: 'node cut.mjs', status: 'in_progress', rawInput: { command: 'node cut.mjs' } });
    update(params.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'x1', status: 'completed' });
    send({ id, result: { stopReason: 'end_turn' } });
  }
}
`);
  setChosenPaths({ deepseek: program });
  const handlers = new Map();
  /** @type {any[]} */
  const touches = [];
  const api = registerLocalAgentIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, { trusted: () => true, onTouch: (touch) => touches.push(touch) });
  t.after(() => { api.closeAll(); setChosenPaths({}); });
  const event = { sender: { once() {}, isDestroyed: () => false, send() {} } };
  const opened = await handlers.get('desktop:local-agents:start')(event, { agent: 'deepseek', cwd });
  assert.equal(opened.ok, true, opened.error);
  const from = Date.now();
  const answer = await handlers.get('desktop:local-agents:prompt')(event, { key: opened.key, text: 'cut it', meta: { turnId: 'turn-1' } });
  assert.equal(answer.ok, true, answer.error);
  /* the journal takes a write to be the turn's whose call was running then (turn-journal.mjs writersOf) */
  assert.deepEqual(touches.map((x) => [x.cwd === cwd, x.turnId, x.paths, x.call, x.ends]), [[true, 'turn-1', ['*'], 'x1', false], [true, 'turn-1', ['*'], 'x1', true]]);
  assert.ok(touches.every((x) => x.at >= from && x.at <= Date.now()) && touches[0].at <= touches[1].at, 'when the agent said it');
});

test('a connected adapter uses one-shot tools only during its turn and only the owning chat can answer questions', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-permission-queue-'));
  const handlers = new Map();
  const api = registerLocalAgentIpc({ handle: (name, fn) => handlers.set(name, fn) }, { trusted: () => true });
  t.after(() => { api.closeAll(); rmSync(dir, { recursive: true, force: true }); });
  const events = [];
  const page = { sender: { once() {}, isDestroyed: () => false, send: (_channel, event) => events.push(event) } };
  const foreign = { sender: { ...page.sender } };
  const request = (op, args, sender = page) => handlers.get('desktop:local-agents:' + op)(sender, args);
  const results = [];
  const options = [{ optionId: 'always', kind: 'allow_always' }, { optionId: 'once', kind: 'allow_once' }];
  let permit;
  t.mock.method(AgentSession.prototype, 'start', async function () {
    permit = this.opts.onPermission;
    return { sessionId: 'test' };
  });
  t.mock.method(AgentSession.prototype, 'prompt', async function () {
    results.push(...await Promise.all([permit({ options }), this.opts.onQuestion({ questions: [] }),
      permit({ options: options.slice(0, 1) }), this.opts.onQuestion({ questions: [] })]));
    return 'end_turn';
  });
  const { key } = await request('start', { agent: 'codex', cwd: dir });
  assert.equal(await permit({ options }), null);
  const pending = request('prompt', { key, meta: { turnId: 'queued' }, text: 'try' });
  assert.deepEqual(events.map(e => e.kind), ['question']);
  const response = { key, requestId: events[0].requestId, answers: { answer: 'yes' } };
  assert.deepEqual(await request('running', {}, foreign), []);
  await request('cancel', { key }, foreign);
  await request('close', { key }, foreign);
  assert.equal((await request('answer', response, foreign)).ok, false);
  assert.equal((await request('answer', { ...response, answers: 'invalid' })).ok, false);
  assert.equal((await request('answer', response)).ok, true);
  assert.equal((await request('answer', response)).ok, false);
  assert.deepEqual(events.map(e => e.kind), ['question', 'question-answer', 'question']);
  assert.deepEqual((await request('running'))[0].events.map(e => e.kind), ['question', 'question-answer', 'question']);
  const last = events.at(-1).requestId;
  await request('cancel', { key, turnId: 'queued' });
  assert.equal((await pending).stopReason, 'cancelled');
  assert.deepEqual(results, ['once', { answer: 'yes' }, null, null]);
  assert.equal(await permit({ options }), null);
  assert.equal((await request('answer', { ...response, requestId: last })).ok, false);
});

test('application and shell grants bind to the live owner, conversation, turn and exact request', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'of-access-'));
  const handlers = new Map(), events = [];
  let door, credential, malformed;
  const api = registerLocalAgentIpc({ handle: (name, fn) => handlers.set(name, fn) }, {
    studioAddress: () => ({ origin: 'http://127.0.0.1:1234', pagesOrigin: '' }),
    trusted: () => true, harness: async () => ({}), skills: { dataDir: cwd, mine: cwd, connectorsFor: async (_servers, _signal, context) => { door = context; return []; } },
  });
  t.after(() => { api.closeAll(); rmSync(cwd, { recursive: true, force: true }); });
  const owner = { once() {}, isDestroyed: () => false, send: (_channel, event) => events.push(event) };
  const request = (op, args, sender = owner) => handlers.get('desktop:local-agents:' + op)({ sender }, args);
  const app = { target: 'Editor', path: '/apps/editor', identity: 'org.example.editor' };
  const aborted = new AbortController();
  const results = [];
  t.mock.method(AgentSession.prototype, 'start', async function () {
    malformed = () => this.opts.onPermission({ toolCall: { title: 'pwd' }, options: [{ optionId: 'once', kind: 'allow_once' }] });
    credential = JSON.parse(this.opts.env.OPENFILM_STUDIO_SESSION);
    await this.opts.skills.connectorsFor([], this.lifetime.signal);
    return { sessionId: 'pi-thread' };
  });
  t.mock.method(AgentSession.prototype, 'prompt', async function () {
    results.push(...await Promise.all([
      api.confirmTarget({ ...app, ...door, signal: aborted.signal }),
      api.confirmTarget({ ...app, ...door, signal: door.turnSignal() }),
      this.opts.onPermission({
        toolCall: { title: 'pwd' }, options: [{ optionId: 'once', kind: 'allow_once' }],
        _meta: { openfilm: { scope: 'unsandboxed', reason: 'Unavailable' } },
      }),
    ]));
    return 'end_turn';
  });
  const meta = { turnId: 'local:grant', sessionId: 'chat-1' };
  const { key } = await request('start', { agent: 'openfilm', cwd, meta });
  assert.equal(door.key, key);
  assert.notEqual(credential.key, key);
  assert.deepEqual(api.studioSessions(), []);
  assert.equal(door.conversation, 'chat-1');
  assert.equal(await api.confirmTarget({ ...app, ...door }), 'no');
  assert.equal((await request('prompt', { key, meta: { ...meta, sessionId: 'chat-2' } })).ok, false);
  const pending = request('prompt', { key, meta, text: 'Edit' });
  const signal = door.turnSignal();
  assert.equal(await malformed(), null);
  assert.equal(api.studioSessions()[0][0], credential.key);
  assert.equal(api.studioSessions()[0][1].conversation, 'chat-1');
  assert.equal(signal.aborted, false);
  assert.deepEqual(events.map(e => e.scope), ['application']);
  const first = { key, requestId: events[0].requestId, choice: 'session' };
  assert.equal((await request('access', first, { ...owner })).ok, false);
  assert.equal((await request('answer', { ...first, answers: {} })).ok, false);
  aborted.abort();
  assert.deepEqual(events.map(e => e.kind), ['access', 'access-answer', 'access']);
  assert.equal((await request('access', first)).ok, false);
  const active = (await request('running'))[0].events.at(-1);
  assert.equal(active.requestId, events.at(-1).requestId);
  assert.equal((await request('access', { ...first, requestId: active.requestId })).ok, true);
  const shell = events.at(-1);
  assert.equal(shell.scope, 'unsandboxed');
  assert.equal(shell.command, 'pwd');
  assert.equal((await request('access', { ...first, requestId: shell.requestId })).ok, false);
  assert.equal((await request('access', { key, requestId: shell.requestId, choice: 'once' })).ok, true);
  assert.equal((await pending).ok, true);
  assert.deepEqual(results, ['no', 'session', 'once']);
  assert.deepEqual(api.studioSessions(), []);
  assert.equal(signal.aborted, true);
});

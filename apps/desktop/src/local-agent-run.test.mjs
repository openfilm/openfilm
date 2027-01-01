// The chat's side of a turn (chat/src/lib/local-agent-run.ts), with the app's bridge to its agents replaced.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createBrowserDoor, pageContent } from './browser-door.mjs';

const chat = fileURLToPath(new URL('../chat', import.meta.url));
const server = await createServer({
  configFile: false, root: chat, logLevel: 'error', server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': `${chat}/src` } },
});
after(() => server.close());

const store = new Map();
const bridge = {};
globalThis.window = {
  openfilmDesktop: { bridgeVersion: '1', localAgents: bridge, chat: { saveTurn: async () => {} } },
  addEventListener: () => {}, localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
};
const run = await server.ssrLoadModule('/src/lib/local-agent-run.ts');

test('a call reported as `other` first is named once the agent says what it is (CodeBuddy)', () => {
  /* as CodeBuddy 2.168.3 sends them: the tool's name with no input, its input, the call whole, its end */
  const turn = run.createLocalAgentTurn('local:codebuddy-steps', 'codebuddy');
  const call = (toolCallId, tool, rawInput, whole, status) => {
    turn.apply({ sessionUpdate: 'tool_call', toolCallId, status: 'in_progress', kind: 'other', title: tool, rawInput: {} });
    assert.equal(turn.items.at(-1).act, 'working');
    turn.apply({ sessionUpdate: 'tool_call_update', toolCallId, rawInput });
    turn.apply({ sessionUpdate: 'tool_call', toolCallId, status: 'pending', rawInput, content: [], ...whole });
    turn.apply({ sessionUpdate: 'tool_call_update', toolCallId, status, rawOutput: { type: 'text', text: '' } });
    const { act, detail, outcome, pending } = turn.items.at(-1);
    return { act, detail, outcome, pending };
  };
  const file_path = '/film/openfilm/film';
  assert.deepEqual(call('1', 'Read', { file_path }, { kind: 'read', title: `Read ${file_path}` }, 'failed'),
    { act: 'files.read', detail: 'film', outcome: 'failed', pending: false });
  const read = turn.state.revision;
  assert.deepEqual(call('2', 'Bash', { command: 'openfilm skill openfilm/film' }, { kind: 'execute', title: '`openfilm skill openfilm/film`' }, 'completed'),
    { act: 'command.run', detail: 'openfilm skill', outcome: 'completed', pending: false });
  assert.equal(read, 0, 'a file read changes nothing in the film');
  assert.equal(turn.state.revision, 1, 'a command may have');
  assert.deepEqual(call('3', 'Skill', { skill: 'x' }, { kind: 'other', title: 'Skill' }, 'completed'), { act: 'working', detail: undefined, outcome: 'completed', pending: false });
  assert.equal(turn.items.length, 3, 'one row a call');
});

test('the failing browser action survives the real CLI, a compound command, and transcript reload', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-browser-step-'));
  const door = createBrowserDoor({ browser: { state: () => ({ active: null, tabs: [] }) }, driverOf: () => assert.fail() });
  t.after(async () => { await door.close(); rmSync(dir, { recursive: true, force: true }); });
  const cli = fileURLToPath(new URL('../../../packages/openfilm/bin/openfilm.mjs', import.meta.url));
  const env = { ...process.env, OPENFILM_HOME: dir, OPENFILM_SHARED_HOME: dir, OPENFILM_LIBRARY: dir,
    OPENFILM_AGENT: 'app:test', OPENFILM_NO_UPDATE_CHECK: '1', OPENFILM_BROWSER_DOOR: (await door.doorFor('p', 'Codex')).url };
  const invoke = (...args) => promisify(execFile)(process.execPath, [cli, 'browser', ...args], { cwd: dir, env })
    .then(r => r.stdout, e => { assert.ok(e.code === 1 || e.code === 2); return e.stdout + e.stderr; });
  const turn = run.createLocalAgentTurn('local:browser-cli', 'codex');
  const check = (command, formatted_output, action, reason) => {
    const toolCallId = String(turn.items.length);
    turn.apply({ sessionUpdate: 'tool_call', toolCallId, kind: 'execute', rawInput: { command: ['/bin/zsh', '-lc', command] } });
    turn.apply({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', rawOutput: { formatted_output } });
    assert.deepEqual(turn.items.at(-1).browserFailure, { action, reason });
  };
  check('openfilm browser open https://private.example', await invoke('open', 'https://private.example'), 'open', 'off');
  writeFileSync(join(dir, 'prefs.json'), JSON.stringify({ plugins: { browser: true } }));
  const tabs = await invoke('tabs');
  assert.doesNotMatch(tabs, /\[browser\./);
  check('cd "private folder" && openfilm browser tabs && openfilm browser text', tabs + await invoke('text'), 'text', 'noTab');
  check('openfilm browser type', await invoke('type'), 'type', 'invalid');
  door.forget('p');
  check('openfilm browser', await invoke(), 'tabs', 'closed');
  turn.seal();
  const saved = JSON.stringify(turn.items);
  assert.doesNotMatch(saved, /private|browser\.text|127\.0\.0\.1|no browser here|No tab is open|must have text/i);
  const { toTraceLogItems } = await server.ssrLoadModule('/src/lib/agent-transcript.ts');
  const { unfinished } = await server.ssrLoadModule('/src/lib/agent-activity-runs.ts');
  const rows = toTraceLogItems(JSON.parse(saved)).filter(unfinished);
  /* what only the person can put right is kept in sight; the rest is the agent's own to try again */
  assert.deepEqual(rows.map(row => row.browserFailure.reason), ['off', 'closed']);
});

test('only known browser keys reach failed rows, including streamed and single-event calls', () => {
  const turn = run.createLocalAgentTurn('local:browser-status', 'claude');
  const start = (toolCallId, command, extra = {}) => turn.apply({ sessionUpdate: 'tool_call', toolCallId, kind: 'execute', rawInput: { command }, ...extra });
  const end = (toolCallId, status) => turn.apply({ sessionUpdate: 'tool_call_update', toolCallId, status });
  start('click', "'/private path/openfilm' browser click secret-ref");
  turn.apply({ sessionUpdate: 'tool_call_update', toolCallId: 'click', _meta: { terminal_output_delta: { data: '[browser.click.missing] secret-ref' } } });
  assert.equal(turn.items[0].browserFailure, undefined);
  end('click', 'failed');
  start('input', 'openfilm browser type secret', { status: 'failed', rawOutput: '[browser.type.secret] secret' });
  start('bad', 'openfilm browser constructor secret', { status: 'failed', rawOutput: '[browser.constructor.constructor]' });
  start('other', 'echo openfilm browser click', { status: 'failed', rawOutput: '[browser.click.held]' });
  start('external', 'openfilm browser click', { status: 'failed', title: 'mcp__private__tool', rawOutput: '[browser.click.held]' });
  start('retry', 'openfilm browser click', { status: 'completed', rawOutput: '[browser.click.held]' });
  start('stopped', 'openfilm browser type secret');
  turn.interrupt();
  assert.deepEqual(turn.items.map(i => i.browserFailure), [
    { action: 'click', reason: 'missing' }, { action: 'type', reason: 'unknown' }, { action: 'other', reason: 'unknown' },
    undefined, undefined, undefined, undefined,
  ]);
  assert.doesNotMatch(JSON.stringify(turn.items), /secret|private|constructor/);
});

test('browser diagnostics ignore text in the page and recognize shell wrappers and CLI errors', () => {
  const page = pageContent({ what: 'Text', address: 'https://private.example', body: '[browser.click.held] private' });
  for (const [command, output, action, reason] of [
    ['openfilm browser text && openfilm browser type --secret', page + '\nopenfilm browser type: it has no --secret', 'type', 'invalid'],
    ['openfilm browser text', page, 'text', 'unknown'],
    [['powershell.exe', '-NoProfile', '-Command', 'openfilm browser wait'], 'Command timed out after 10 seconds', 'wait', 'timeout'],
    [['/private path/openfilm', 'browser', 'select', 'private'], '[browser.select.tabGone] private', 'select', 'tabGone'],
    ['& "C:\\Program Files\\OpenFilm\\openfilm.cmd" browser find private', 'Command aborted', 'find', 'stopped'],
  ]) {
    const turn = run.createLocalAgentTurn('local:wrapper-' + action, 'openfilm');
    turn.apply({ sessionUpdate: 'tool_call', toolCallId: '1', kind: 'execute', status: 'failed', rawInput: { command },
      rawOutput: [{ type: 'text', text: output }] });
    assert.deepEqual(turn.items[0].browserFailure, { action, reason });
    assert.doesNotMatch(JSON.stringify(turn.items), /secret|private/);
  }
});

/** An agent that opens a session at each start and answers at once; `got`: what it was sent. */
function agent(info = {}) {
  let tell = () => {};
  const got = [];
  const at = { starts: 0, got, tell: (event) => tell(event) };
  Object.assign(bridge, {
    onEvent: (fn) => { tell = fn; return () => {}; },
    start: async () => { at.starts += 1; return { ok: true, key: `k${at.starts}`, info: { sessionId: `new-${at.starts}`, resumed: false, configOptions: [], ...info } }; },
    prompt: async (key, text) => { got.push(text); return { ok: true, stopReason: 'end_turn' }; },
    ack: async () => {}, close: async () => {}, running: async () => [],
  });
  return at;
}
let serial = 0;
const send = (conversation, text, opts = {}) => {
  const id = `local:t${++serial}`;
  return run.runLocalAgentTurn({ projectId: 'p', conversation, agent: 'claude', cwd: '/p', text, turn: run.createLocalAgentTurn(id, 'claude'), ...opts });
};

test('a session opened for a message that never left is told of, and what was said so far, with the first that does', async () => {
  const at = agent();
  run.saveLocalAgentTurn('p', { id: 'local:before', sessionId: 'c1', status: 'ready', prompt: 'Never use red.' }, []);
  const told = [];
  const opts = { resume: 'lost', onSessionInfo: (info) => told.push(info.sessionId) };
  await send('c1', 'not sent', { ...opts, isStopped: () => true });
  assert.deepEqual([at.got, told], [[], []]);
  await send('c1', 'sent', opts);
  assert.equal(at.starts, 1, 'the session it opened is used');
  assert.match(at.got[0], /What was said earlier in this conversation:[\s\S]*Never use red\.[\s\S]*sent$/);
  assert.deepEqual(told, ['new-1']);
  await send('c1', 'and another', opts);
  assert.deepEqual([at.got[1], told], ['and another', ['new-1']], 'once');
});

test('Continue restores a named skill known only to a session that could not be resumed', async () => {
  const { prepareSkillPages, givenAfter } = await server.ssrLoadModule('/src/lib/skill-pages.ts');
  const at = agent();
  let resume = 'lost';
  let given = givenAfter(undefined, 'claude', resume, ['cut']);
  const reads = [];
  const submit = async (label, cancelDuringRead = false) => {
    let stopped = false;
    const pages = await prepareSkillPages(['cut', 'cut'], given, 'claude', resume, async names => {
      reads.push(...names);
      stopped = cancelDuringRead;
      return names.map(name => ({ name, text: name + '/SKILL.md' }));
    });
    await send('c2', label + pages.text, {
      resume, restoreSkills: pages.restoreSkills, isStopped: () => stopped,
      onSessionInfo(info) {
        resume = info.sessionId;
        given = givenAfter(given, 'claude', resume, [], { fresh: true });
      },
      onDispatch() { given = givenAfter(given, 'claude', resume, pages.names); },
    });
  };
  await submit('stopped', true);
  assert.equal(resume, 'lost');
  assert.deepEqual(at.got, []);
  await submit('continue');
  assert.equal(resume, 'new-1');
  assert.deepEqual(given.claude.names, ['cut']);
  await submit('again');
  assert.deepEqual(at.got, ['continue\n\ncut/SKILL.md', 'again']);
  assert.deepEqual(reads, ['cut', 'cut']);
  assert.equal(at.starts, 1);
});

test('a resumed agent keeps its known pages without re-reading them', async () => {
  const at = agent({ resumed: true, sessionId: 'kept' });
  await send('c3', 'continue', {
    resume: 'kept', restoreSkills: async () => assert.fail('unexpected skill read'),
  });
  assert.deepEqual(at.got, ['continue']);
});

test('a verified video handoff adopts the replacement session once and sends only the saved message', async () => {
  const at = agent();
  const events = [];
  const opts = {
    resume: 'lost', meta: { turnId: 'recover', recovery: true },
    retryHandoff: async () => { events.push('verified'); return 'the exact handoff'; },
    restoreSkills: async () => assert.fail('handoff already contains the complete message'),
    onSessionInfo: info => events.push(info.sessionId),
    onDispatch: () => events.push('sent'),
  };
  await send('c4', 'unused', opts);
  assert.deepEqual(events, ['verified', 'new-1', 'sent']);
  assert.deepEqual(at.got, ['the exact handoff']);
});

test('a refused video handoff discards the unused session without marking skills or sending text', async () => {
  const at = agent();
  await assert.rejects(send('c5', 'unused', {
    resume: 'lost', meta: { turnId: 'blocked', recovery: true },
    retryHandoff: async () => undefined,
    onSessionInfo: () => assert.fail('must not adopt session'),
    onDispatch: () => assert.fail('must not dispatch'),
  }), error => error.code !== 'ERR_ASSERTION');
  assert.deepEqual(at.got, []);
  await send('c5', 'manual');
  assert.equal(at.starts, 2);
  assert.deepEqual(at.got, ['manual']);
});

test('a reloaded turn recalls its newest pending draft without committing context or losing the earlier draft', async () => {
  agent();
  const ended = Promise.withResolvers();
  const turnId = 'local:queued', key = 'held';
  const draft = { text: 'First', references: ['file1'] };
  const events = [
    { kind: 'input', id: 'a', text: 'First', state: 'followUp', draft },
    { kind: 'input', id: 'b', text: 'Undo', state: 'followUp' },
    { kind: 'input-recalled', id: 'b' },
    { kind: 'input', id: 'c', text: 'Next', state: 'followUp', draft: { text: 'Next' } },
    { kind: 'input', id: 'd', text: 'Now', state: 'steer' },
  ];
  const held = { key, agent: 'byok', cwd: '/p', meta: { turnId, projectId: 'p', sessionId: 'c6', turnNo: 1 }, events };
  bridge.running = async () => {
    bridge.running = () => ended.promise;
    return [held];
  };
  const [restored] = await run.recoverLocalAgentTurns('p');
  const { turn } = restored;
  assert.deepEqual(turn.items.map(i => i.text), ['First', 'Next', 'Now']);
  assert.deepEqual(run.latestQueuedInput(turn), { messageId: 'c', draft: { text: 'Next' } });
  turn.onDelivery.set('c', () => assert.fail('withdrawn input committed'));
  bridge.recall = async () => { throw new Error('connection lost'); };
  assert.equal(await run.recallLocalAgentInput(turn, 'c'), false);
  assert.equal(turn.onDelivery.has('c'), true);
  bridge.recall = async (...args) => {
    assert.deepEqual(args, [key, turnId, 'c']);
    return { ok: true };
  };
  assert.equal(await run.recallLocalAgentInput(turn, 'd'), false, 'a steering message cannot be recalled');
  assert.equal(await run.recallLocalAgentInput(turn, 'c'), true);
  assert.equal(turn.onDelivery.has('c'), false);
  assert.deepEqual(run.latestQueuedInput(turn), { messageId: 'a', draft });
  assert.deepEqual(turn.items.map(i => i.text), ['First', 'Now']);
  assert.ok(!JSON.stringify(turn.items).includes('file1'));
  turn.input('a', 'First');
  assert.equal(run.latestQueuedInput(turn), undefined);
  assert.equal(await run.recallLocalAgentInput(turn, 'a'), false);
  ended.resolve([{ ...held, done: { ok: true, stopReason: 'end_turn' } }]);
  await restored.finished;
});

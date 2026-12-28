/* `openfilm mcp` as a host meets it: a tool longer than a host waits, one taken back, several messages in one, and what
   is offered to an agent outside the app. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerMcp } from '../../packages/openfilm/src/mcp-server.mjs';
import { OWN_TOOLS } from '../../packages/openfilm/src/mcp-tools.mjs';
import { setPluginOn } from '../../packages/openfilm/src/plugins.mjs';

const BIN = fileURLToPath(new URL('../../packages/openfilm/bin/openfilm.mjs', import.meta.url));

/** A tool that says how far it is, and is done when it is told; or stops when it is taken back. */
function slowTool() {
  const slow = { stopped: false, finish: () => {} };
  const tool = {
    name: 'slow', title: 'Slow', description: 'Takes its time.', effects: 'read', input: { type: 'object', properties: {}, additionalProperties: false },
    run: (_input, { say, signal }) => new Promise((done) => {
      say('  40 %');
      slow.finish = () => done({ ok: true, lines: ['the answer'] });
      signal.addEventListener('abort', () => { slow.stopped = true; done({ ok: false, lines: ['stopped'] }); });
    }),
  };
  OWN_TOOLS.push(tool);
  return Object.assign(slow, { away: () => { OWN_TOOLS.splice(OWN_TOOLS.indexOf(tool), 1); } });
}

test('a tool longer than a host waits is said to go on, others work meanwhile, and `wait` has its answer; stopped while it is waited for, it stops', async () => {
  const slow = slowTool();
  try {
    const said = [];
    const where = { cwd: tmpdir(), run: 'openfilm', say: () => {}, going: new Set(), patience: 60, tell: (m) => said.push(m.params) };
    const call = async (name, more = {}, extra = {}) => (await answerMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {}, ...extra } }, { ...where, ...more })).result;
    const text = (r) => r.content.map((c) => c.text).join('\n');
    assert.equal(text(await call('wait')), 'Nothing is still going.');
    const first = await call('slow', {}, { _meta: { progressToken: 'p' } });
    assert.deepEqual([first.isError, text(first)], [false, 'Still going: slow (40 %). Call wait for the answer; other tools may be used meanwhile.']);
    assert.deepEqual(said, [{ progressToken: 'p', progress: 1, message: '40 %' }]);
    assert.match(text(await call('wait')), /^Still going: slow/);
    const waiting = call('wait', { patience: 5000 });
    slow.finish();
    assert.equal(text(await waiting), 'the answer');
    assert.equal(text(await call('wait')), 'Nothing is still going.');

    await call('slow');
    const stop = new AbortController();
    const stopped = call('wait', { patience: 5000, signal: stop.signal });
    stop.abort();
    assert.equal(text(await stopped), 'stopped');
    assert.equal(slow.stopped, true);
  } finally { slow.away(); }
});

test('several messages in one are answered in one, a wrong one is said, and one taken back has no answer', { timeout: 30_000 }, async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'of-mcp-server-')));
  try {
    const child = spawn(process.execPath, [BIN, 'mcp'], { cwd: home, env: { ...process.env, OPENFILM_HOME: home, OPENFILM_SHARED_HOME: home, OPENFILM_NO_UPDATE_CHECK: '1', OPENFILM_NO_STATS: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    const ask = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
    child.stdin.end([
      [ask(1, 'initialize', {}), { jsonrpc: '2.0', method: 'notifications/initialized' }, ask(2, 'ping')], 5, [],
      ask(3, 'tools/list'), { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 3 } }, ask(4, 'ping'),
    ].map((m) => JSON.stringify(m)).join('\n'));
    assert.equal(await new Promise((done) => child.on('exit', done)), 0);
    const answers = out.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(answers.find(Array.isArray).map((a) => a.id), [1, 2]);
    assert.equal(answers.filter((a) => a.error?.code === -32600).length, 2);
    assert.deepEqual(answers.filter((a) => !Array.isArray(a) && a.id !== null).map((a) => a.id), [4]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('what works only for the app\'s own agents is not offered to one outside, nor its skill', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'of-mcp-server-')));
  const names = ['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_SKILLS', 'OPENFILM_AGENT'];
  const saved = names.map((n) => process.env[n]);
  Object.assign(process.env, { OPENFILM_HOME: home, OPENFILM_SHARED_HOME: home, OPENFILM_SKILLS: join(home, 'skills') });
  delete process.env.OPENFILM_AGENT;
  try {
    setPluginOn('browser', true, home);
    const given = async () => {
      const ask = async (method) => (await answerMcp({ jsonrpc: '2.0', id: 1, method, params: {} }, { cwd: home, home, run: 'openfilm', say: () => {} })).result;
      return [(await ask('tools/list')).tools.some((t) => t.name.startsWith('browser_')), (await ask('initialize')).instructions.includes('`openfilm/browser`')];
    };
    assert.deepEqual(await given(), [false, false]);
    process.env.OPENFILM_AGENT = 'app:one';
    assert.deepEqual(await given(), [true, true]);
  } finally {
    names.forEach((n, i) => { if (saved[i] === undefined) delete process.env[n]; else process.env[n] = saved[i]; });
    rmSync(home, { recursive: true, force: true });
  }
});

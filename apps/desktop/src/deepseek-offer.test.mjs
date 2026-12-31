import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopFestival, freeOnlyRequested } from './festival-status.mjs';
import { quickAsk } from './agent-quick-ask.mjs';
import { AgentSession } from './agents.mjs';
import { registerLocalAgentIpc } from './local-agents-ipc.mjs';
import { firstMessageOf } from './first-message.mjs';
import { agentOffer } from './openfilm-agent.mjs';
import { deepSeekModelOffer, deepSeekPause, freeDeepSeekTurn, offerEndsAt } from './deepseek-offer.mjs';

const model = 'deepseek/deepseek-v4.1-flash-1214';
const start = Date.parse('2026-12-30T00:00:00+08:00');
const builtIn = { model, keyEnv: 'OPENFILM_ACCOUNT_KEY' };
test('An official free-only response protects only the three built-in models', () => {
  assert.equal(freeDeepSeekTurn(builtIn), false);
  for (const suffix of ['', '-1214', '-1017']) {
    assert.equal(freeDeepSeekTurn({ ...builtIn, model: 'deepseek/deepseek-v4.1-flash' + suffix }, true), true);
  }
  assert.equal(freeDeepSeekTurn({ ...builtIn, model: 'deepseek/other' }, true), false);
  assert.equal(freeDeepSeekTurn({ ...builtIn, keyEnv: 'OPENFILM_BYOK_KEY_x' }, true), false);
});

const live = {enabled:true, startsAt:start, now:start + 3000, freeChat:true, sale:false};
test('Picker follows confirmed campaign state, account readiness and catalog visibility, never a model name', () => {
  const festival = { visible: true, phase: 'early', freeChat: true, preview: false };
  const account = { id: 'openfilm', shown: true, status: 'ready' };
  const picked = (id, changes = {}) => ({ ...account, openfilm: { models: [{ id, shown: true, available: true, ...changes }] } });
  for (const suffix of ['', '-1214', '-1017']) {
    const id = 'deepseek/deepseek-v4.1-flash' + suffix;
    for (const phase of ['early', 'open']) {
      assert.equal(deepSeekModelOffer({ ...festival, phase }, picked(id), id), 'free');
      assert.equal(deepSeekModelOffer({ ...festival, phase, preview: true }, picked(id), id), 'preview');
    }
  }
  for (const phase of ['before', 'review', 'payout', 'ended']) {
    assert.equal(deepSeekModelOffer({ ...festival, phase }, picked(model), model), null);
  }
  for (const event of [null, {}, { ...festival, visible: false }, { ...festival, freeChat: false }]) {
    assert.equal(deepSeekModelOffer(event, picked(model), model), null);
  }
  for (const agent of [null, account, { ...picked(model), id: 'byok' }, { ...picked(model), id: 'deepseek' },
    { ...picked(model), shown: false }, { ...picked(model), status: 'sign-in' }, { ...picked(model), status: 'offline' },
    picked('other'), picked(model, { shown: false }), picked(model, { available: false })]) {
    assert.equal(deepSeekModelOffer(festival, agent, model), null);
  }
  assert.equal(deepSeekModelOffer(festival, picked('other', { name: 'DeepSeek V4.1 Flash' }), 'other'), null);
});

function statusFixture(t, read) {
  const folder = mkdtempSync(join(tmpdir(), 'ny27-'));
  t.after(() => {
    rmSync(folder, {recursive:true, force:true});
    desktopFestival(join(folder, 'missing'), read);
  });
  const path = join(folder, 'guard');
  return { status: desktopFestival(path, read), path };
}

test('No guard without confirmation. A confirmed guard survives revocation, restart and outage', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: start - 500_000 });
  let reply = null;
  const { status, path } = statusFixture(t, async () => reply);
  for (reply of [null, {}, {...live, enabled:false}, {...live, startsAt:null}, {...live, now:start-1},
    {...live, now:offerEndsAt}, {...live, freeChat:false}]) {
    assert.equal((await status()).freeChat, false);
    assert.equal(freeOnlyRequested(), false);
  }
  reply = live;
  assert.deepEqual(await status(), live);
  assert.equal(freeOnlyRequested(), true);
  reply = {...live, enabled:false};
  assert.equal((await status()).enabled, false);
  // Closed only when the service says so: an answer without a word on it is none.
  for (reply of [null, {}, {error:'busy'}]) assert.equal((await status()).enabled, null);
  assert.equal(freeOnlyRequested(), true);
  const unavailable = desktopFestival(path, () => { throw Error('offline'); });
  await assert.rejects(unavailable(), /offline/);
  assert.equal(freeOnlyRequested(), true);
  t.mock.timers.tick(offerEndsAt - live.now + 70000);
  assert.equal(freeOnlyRequested(), false);
});

test('A click before sleep, a queued input and a resumed attempt keep free-only through launch delays', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: offerEndsAt - 1000 });
  const { status, path } = statusFixture(t, async () => ({ ...live, now: Date.now() }));
  await status();
  const clicked = { submittedAt: Date.now() };
  const home = firstMessageOf({ text: 'Hi', freeOnly: true, paidResume: true });
  assert.deepEqual(home, { text: 'Hi', freeOnly: true });
  assert.deepEqual(firstMessageOf({ text: 'Hi', freeOnly: 'true' }), { text: 'Hi' });
  t.mock.timers.tick(1500);
  assert.equal(freeOnlyRequested(), true);
  assert.equal(freeOnlyRequested({ paidResume: true }), false);
  t.mock.timers.tick(3_600_000);
  desktopFestival(path, async () => null);
  assert.equal(freeOnlyRequested(), false);
  assert.equal(freeOnlyRequested({ submittedAt: start - 1 }), false);

  const handlers = new Map();
  const ipc = registerLocalAgentIpc({ handle: (key, fn) => handlers.set(key, fn) }, { trusted: () => true, harness: async () => ({}) });
  t.after(() => ipc.closeAll());
  const sender = { once() {}, send() {}, isDestroyed: () => false };
  const call = (name, opts) => handlers.get('desktop:local-agents:' + name)({ sender }, opts);
  const sent = [];
  const pending = Promise.withResolvers();
  t.mock.method(AgentSession.prototype, 'start', async () => ({ sessionId: 's', followUp: true }));
  t.mock.method(AgentSession.prototype, 'prompt', async function (_, { freeOnly, turnId }) {
    sent.push(freeOnly);
    this.opts.onSend({ prompt: [] });
    if (turnId === 'first') await pending.promise;
    return 'end_turn';
  });
  t.mock.method(AgentSession.prototype, 'steer', async (_, { freeOnly }) => { sent.push(freeOnly); return 'queued'; });
  const cwd = join(path, '..');
  const { key } = await call('start', { agent: 'openfilm', cwd });
  const first = call('prompt', { key, text: 'Hello', meta: { turnId: 'first', offer: clicked } });
  const queued = await call('steer', { key, turnId: 'first', messageId: 'second', label: 'Later', text: 'Later', behavior: 'followUp', offer: clicked });
  pending.resolve();
  assert.equal((await first).ok, true);
  assert.equal(queued.outcome, 'queued');
  for (const [turnId, offer] of [['retry', clicked], ['home', home], ['confirmed', { paidResume: true }], ['new', { submittedAt: Date.now() }]]) {
    const reply = await call('prompt', { key, text: 'Hi', meta: { turnId, offer, recovery: turnId === 'retry' } });
    assert.equal(reply.ok, true, reply.error);
  }
  const own = await call('start', { agent: 'byok', cwd });
  await call('prompt', { key: own.key, text: 'Hi', meta: { turnId: 'own', offer: clicked } });
  assert.deepEqual(sent, [true, true, true, true, false, false, false]);
});

const busy = 'Free DeepSeek: hourly limit reached. Try again in 1 second. No credits were charged.';
const closed = 'Free DeepSeek: 24-hour limit reached. The free offer ends before you can retry. New requests after the offer are billed normally. No credits were charged.';
const unavailable = 'Free DeepSeek: temporarily unavailable. Try again in 60 seconds. No credits were charged.';
test('Pause uses server timestamps or the time of the original refusal, ignores ordinary errors', () => {
  assert.equal(deepSeekPause('429: Too Many Requests'), null);
  assert.equal(deepSeekPause('503: {"error":{"code":"overloaded","message":"try later"}}'), null);
  assert.equal(deepSeekPause('409: Free DeepSeek: unknown'), null);
  assert.deepEqual(deepSeekPause('429: ' + JSON.stringify({ error: { code: 'festival_busy', message: busy, metadata: {
    reason: 'hourly', retry_at: start + 800, charged_credits: 0,
  } } }), start), { reason: 'hourly', retryAt: start + 800, end: offerEndsAt, closed: false });
  assert.equal(deepSeekPause(busy, start).retryAt, start + 1000);
  assert.equal(deepSeekPause('429 ' + busy, offerEndsAt - 200).closed, true);
  assert.equal(deepSeekPause(closed, start).closed, true);
  /* signed in, yet not as this computer: said as such, not as trouble with the account */
  const signin = 'Sign in again on OpenFilm Desktop for free DeepSeek. No credits were charged.';
  for (const error of [signin, '403: ' + signin, '403: ' + JSON.stringify({ error: { code: 'festival_desktop_required', message: signin } })]) {
    assert.deepEqual(deepSeekPause(error, start), { reason: 'signin', retryAt: null, end: offerEndsAt, closed: false });
  }
  assert.equal(deepSeekPause('403: Forbidden'), null);
});

for (const [status, code, message, reason] of [[429, 'festival_busy', busy, 'hourly'], [503, 'festival_unavailable', unavailable, 'unavailable'], [409, 'festival_closed', closed, 'daily']]) {
  test('Pi sends the offer marker and pauses on ' + code + ' without retry or fallback', { timeout: 30_000 }, async () => {
    const work = mkdtempSync(join(tmpdir(), 'of-offer-'));
    const requests = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        requests.push({ model: JSON.parse(body).model, offer: req.headers['x-openfilm-free-offer'] });
        res.writeHead(status, { 'content-type': 'application/json', 'retry-after': '1' })
          .end(JSON.stringify({ error: { code, type: code, message, metadata: { reason, charged_credits: 0 } } }));
      });
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    const offer = agentOffer({ default: model, data: [{ id: model, name: 'DeepSeek V4.1 Flash' }] }, 'http://127.0.0.1:' + server.address().port + '/v1');
    const session = new AgentSession({ agent: 'openfilm', cwd: work,
      harness: { home: join(work, 'home'), ...offer, env: { OPENFILM_ACCOUNT_KEY: 'ofk-test-account' } } });
    try {
      await session.start();
      const error = await session.prompt([{ type: 'text', text: 'hi' }], { freeOnly: true }).then(() => null, e => e);
      assert.deepEqual(requests, [{ model, offer: 'ny27' }]);
      assert.equal(deepSeekPause(error?.message, start)?.reason, reason, String(error?.message));
    } finally {
      session.close();
      server.close();
      rmSync(work, { recursive: true, force: true });
    }
  });
}

test('Studio quick requests use the same header and do not fall back on a refusal', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const { status } = statusFixture(t, async () => live);
  await status();
  const offer = agentOffer({ default: model, data: [{ id: model }, { id: 'other' }] }, 'https://openfilm.test/v1');
  const harness = { ...offer, env: { OPENFILM_ACCOUNT_KEY: 'test' } };
  const headers = [];
  const fetch = async (url, init) => {
    headers.push(init.headers['x-openfilm-free-offer']);
    return new Response(JSON.stringify({ error: { code: 'festival_busy', message: busy } }), { status: 429 });
  };
  for (const selected of [model, 'other']) {
    await assert.rejects(quickAsk({ harness, text: 'Translate', options: { model: selected }, fetch }),
      { status: 429, message: busy });
  }
  assert.deepEqual(headers, ['ny27', undefined]);
});

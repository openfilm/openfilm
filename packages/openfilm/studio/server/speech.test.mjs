import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { HttpError } from './http.mjs';
import { speechProblem, speechRoute } from './speech.mjs';

/** What the service was asked, and what it says; `key`, the account's. */
const asked = [];
let answer = async () => Response.json({ text: ' Cut the opening. ' });
let key = 'ofk_mine';
/** The model on this computer chosen (none: the service hears), whether it is there, and what it was given. */
let chosen = null, there = true, heardHere = [];
const local = { warm: (model) => { heardHere.push(['warm', model]); }, hear: async (model, samples) => { heardHere.push(['hear', model, samples.length]); if (model === 'broken') throw new Error('the model stopped'); return '在本机听的。'; } };
/** A second of 16 kHz WAV, as the page writes it: a tone, or a silent room. */
const wav = (loud = 0.2, rate = 16_000) => {
  const at = Buffer.alloc(44 + 32_000);
  at.write('RIFF', 0, 'latin1'); at.write('WAVEfmt ', 8, 'latin1'); at.write('data', 36, 'latin1');
  at.writeUInt16LE(1, 20); at.writeUInt16LE(1, 22); at.writeUInt32LE(rate, 24); at.writeUInt16LE(16, 34); at.writeUInt32LE(32_000, 40);
  for (let i = 0; i < 16_000; i++) at.writeInt16LE(Math.round(Math.sin(i / 8) * loud * 0x7fff), 44 + i * 2);
  return at.toString('base64');
};
let server, at;
before(async () => {
  server = createServer((req, res) => {
    speechRoute(req, res, { settings: async () => ({ keys: key ? { openfilm: key } : {}, off: ['openfilm'], voiceInput: chosen }), local, hears: async () => there, fetch: async (url, init) => { asked.push({ url, init }); return answer(init); } })
      .catch((e) => { res.writeHead(e instanceof HttpError ? e.status : 500); res.end(); });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  at = `http://127.0.0.1:${server.address().port}/`;
});
after(() => server.close());
const say = async (body = { audio: 'QUJD', format: 'webm' }, init = {}) => {
  const res = await fetch(at, { method: 'POST', body: JSON.stringify(body), ...init });
  return { status: res.status, body: await res.json() };
};

test('a recording goes to the service with the key of this computer, and its words come back', async () => {
  assert.deepEqual(await say(), { status: 200, body: { text: 'Cut the opening.' } });
  const { url, init } = asked.at(-1);
  assert.match(url, /\/v1\/agent\/audio\/transcriptions$/);
  assert.equal(init.headers.authorization, 'Bearer ofk_mine');
  assert.equal(init.redirect, 'error', 'the key goes nowhere else');
  assert.deepEqual(JSON.parse(init.body), { input_audio: { data: 'QUJD', format: 'webm' } });
  answer = async () => Response.json({ text: '' });
  assert.deepEqual(await say(), { status: 200, body: { text: '' } }, 'nobody spoke');
});

test('whether there is an account to hear with is told without asking the service, and nothing is sent without one', async () => {
  const before = asked.length;
  assert.deepEqual(await (await fetch(at)).json(), { ready: true });
  key = null;
  assert.deepEqual(await (await fetch(at)).json(), { ready: false, code: 'signIn' });
  const { status, body } = await say();
  assert.deepEqual([status, body.code], [409, 'signIn']);
  key = 'ofk_mine';
  assert.equal((await say({ audio: 'QUJD', format: 'exe' })).status, 400);
  assert.equal((await say({ format: 'webm' })).status, 400);
  assert.equal(asked.length, before);
});

test('a refusal is told by a code, never by the service\'s own words or the key', async () => {
  for (const [status, code, want] of [[401, 'key_revoked', 'signIn'], [402, 'insufficient_credits', 'credits'], [402, 'daily_limit', 'dailyLimit'], [429, 'free_limit', 'freeLimit'], [404, undefined, 'unavailable'],
    [503, 'not_configured', 'unavailable'], [429, 'rate_limited', 'busy'], [503, 'upstream_error', 'busy'], [504, 'upstream_timeout', 'busy'], [400, 'invalid_request', 'failed'], [403, 'suspended', 'failed']]) {
    assert.equal(speechProblem(status, code), want);
    answer = async () => Response.json({ error: { code, message: 'ofk_mine is wrong' } }, { status });
    const said = await say();
    assert.deepEqual([said.status, said.body.code], [status, want]);
    assert.doesNotMatch(JSON.stringify(said.body), /ofk_/);
  }
  answer = async () => new Response('<html>a gateway</html>', { status: 200 });
  assert.equal((await say()).body.code, 'failed');
  answer = async () => { throw new TypeError('fetch failed'); };
  assert.deepEqual([(await say()).status, (await say()).body.code], [502, 'offline']);
  answer = async () => { throw new DOMException('too long', 'TimeoutError'); };
  assert.equal((await say()).body.code, 'busy');
});

test('taken back by the person, the service is no longer asked', async () => {
  let stopped;
  const over = new Promise((done) => { stopped = done; });
  const begun = new Promise((go) => {
    answer = (init) => new Promise((_, fail) => { init.signal.addEventListener('abort', () => { stopped(); fail(init.signal.reason); }); go(); });
  });
  const mine = new AbortController();
  const asking = say(undefined, { signal: mine.signal }).catch((e) => e.name);
  await begun;
  mine.abort();
  assert.equal(await asking, 'AbortError');
  await over;
});

test('a model on this computer hears instead, without an account, and nothing is sent anywhere, whatever becomes of it', async () => {
  const before = asked.length;
  key = null; chosen = 'whisper-small'; heardHere = [];
  try {
    assert.deepEqual(await (await fetch(at)).json(), { ready: true, wav: true });
    assert.deepEqual(heardHere, [['warm', 'whisper-small']], 'it loads while one speaks');
    assert.deepEqual(await say({ audio: wav(), format: 'wav' }), { status: 200, body: { text: '在本机听的。' } });
    assert.deepEqual(heardHere.at(-1), ['hear', 'whisper-small', 32_000]);
    /* a silent room: no words are made up */
    assert.deepEqual(await say({ audio: wav(0), format: 'wav' }), { status: 200, body: { text: '' } });
    assert.equal(heardHere.length, 2);
    for (const other of [{ audio: 'QUJD', format: 'webm' }, { audio: wav(0.2, 48_000), format: 'wav' }, { audio: 'QUJD', format: 'wav' }]) assert.equal((await say(other)).status, 400);
    key = 'ofk_mine'; chosen = 'broken';
    assert.deepEqual([(await say({ audio: wav(), format: 'wav' })).body.code], ['local']);
    there = false;
    assert.deepEqual(await (await fetch(at)).json(), { ready: false, code: 'local', wav: true });
    assert.deepEqual([(await say({ audio: wav(), format: 'wav' })).status, (await say({ audio: wav(), format: 'wav' })).body.code], [409, 'local']);
    assert.equal(asked.length, before, 'the service was never asked');
  } finally { key = 'ofk_mine'; chosen = null; there = true; }
});

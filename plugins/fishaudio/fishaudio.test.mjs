import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { wav } from 'openfilm/service';
import fish from './fishaudio.mjs';

const key = 'fish-local-test-0123456789';
const ctx = () => ({ key, root: '/project', signal: new AbortController().signal, say() {}, read: async () => new Uint8Array() });
const voice = 'abc123abc123abc123abc123abc123ab';
const args = { voice, out: 'intro', text: '早上好！' };
const seen = [];
let reply;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  seen.push({ url: new URL(req.url, 'http://localhost'), method: req.method, headers: req.headers, body: Buffer.concat(chunks) });
  const [status, data] = reply;
  if (data instanceof Uint8Array) res.writeHead(status, { 'content-type': 'audio/wav' }).end(data);
  else res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
});
before(async () => {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  process.env.OPENFILM_FISHAUDIO_URL = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('voice searches Fish Audio by language and title and returns only usable voice IDs', async () => {
  reply = [200, { items: [
    { _id: 'blocked', dmca_taken_down: true }, { _id: 'busy', state: 'training' }, null,
    { _id: voice, title: 'Morning', state: 'trained', languages: ['zh', 'en'], description: 'Calm' },
    { _id: 'another' },
  ] }];
  const found = await fish.run('voice', { language: 'zh-CN', prompt: '早 & 晚', limit: 1 }, ctx());
  const { url, headers, method } = seen.at(-1);
  assert.equal(method, 'GET');
  assert.equal(headers.authorization, `Bearer ${key}`);
  assert.equal(url.pathname, '/model');
  assert.deepEqual(Object.fromEntries(url.searchParams), { title: '早 & 晚', language: 'zh', page_size: '1', sort_by: 'score' });
  assert.deepEqual(found.receipt.voices, [{ voiceId: voice, name: 'Morning', language: 'zh, en', gender: null, description: 'Calm' }]);
  reply = [200, { items: [] }];
  assert.deepEqual((await fish.run('voice', {}, ctx())).receipt.voices, []);
  reply = [200, {}];
  await assert.rejects(fish.run('voice', {}, ctx()), /invalid voice list/);
});

test('tts sends only the script and saved voice ID and returns a timed WAV with provenance', async () => {
  const bytes = wav(new Uint8Array(24000), 24000);
  reply = [200, bytes];
  const result = await fish.run('tts', args, { ...ctx(), model: 's2.1-pro' });
  const { url, headers, body, method } = seen.at(-1);
  assert.equal(method, 'POST');
  assert.equal(url.pathname, '/v1/tts');
  assert.equal(headers.model, 's2.1-pro');
  assert.equal(headers['content-type'], 'application/json');
  assert.equal(headers.authorization, `Bearer ${key}`);
  assert.deepEqual(JSON.parse(body), { text: args.text, reference_id: voice, format: 'wav' });
  assert.equal(result.files[0].path, 'assets/audio/vo/intro.wav');
  assert.deepEqual(result.files[0].bytes, new Uint8Array(bytes));
  assert.equal(result.receipt.dur, 0.5);
  assert.deepEqual(result.index[0].from, { mode: 'synth', provider: 'fishaudio', model: 's2.1-pro', text: args.text, voice });
});

test('bad input makes no request, and failures never land a bogus file or expose a key', async () => {
  const before = seen.length;
  for (const flag of ['voice', 'text', 'out']) {
    await assert.rejects(fish.run('tts', { ...args, [flag]: '' }, ctx()), new RegExp('--' + flag));
  }
  assert.equal(seen.length, before);
  reply = [200, { error: 'not audio' }];
  await assert.rejects(fish.run('tts', args, ctx()), /no playable WAV/);
  reply = [402, { message: 'No credit' }];
  await assert.rejects(fish.run('tts', args, ctx()), e => e.code === 'balance');
  reply = [401, { message: 'Invalid key ' + key }];
  await assert.rejects(fish.run('tts', args, ctx()), e => /401/.test(e.message) && !e.message.includes(key));
});

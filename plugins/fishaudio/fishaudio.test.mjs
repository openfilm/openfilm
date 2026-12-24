import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { wav } from 'openfilm/service';
import fishaudio from './fishaudio.mjs';

const KEY = 'sk-fish-test-0123456789';
/** A fake Fish Audio on 127.0.0.1: `reply` answers each request ([status, body, type]); `seen` keeps them. */
let server;
let reply = () => [404, {}];
const seen = [];

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers, body: Buffer.concat(chunks) };
    seen.push(call);
    const [status, body, type = 'application/json'] = await reply(call);
    res.writeHead(status, { 'content-type': type }).end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  process.env.OPENFILM_FISHAUDIO_URL = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const ctx = (files = {}, more = {}) => ({ key: KEY, root: '/project', signal: new AbortController().signal, say: () => {}, read: async (p) => files[p], ...more });
const form = (call) => new Request('http://x', { method: 'POST', headers: { 'content-type': call.headers['content-type'] }, body: call.body }).formData();
/** Server-sent events as Fish Audio sends them: each a `message` unless it names another. */
const stream = (...events) => events.map(([name, data]) => `event: ${name}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`).join('');
/* half a second of 16-bit PCM at 44.1 kHz */
const HALF = Buffer.alloc(44100, 2).toString('base64');

test('voice-over: streamed with each word\'s time, a part\'s later timings in place of its earlier ones, its PCM joined into a WAV', async () => {
  reply = () => [200, stream(
    ['message', { audio_base64: HALF, content: 'Hello world.', chunk_seq: 0, chunk_audio_offset_sec: 0, alignment: { audio_duration: 0.4, segments: [{ text: 'Hello', start: 0.05, end: 0.4 }] } }],
    ['message', { audio_base64: '', content: 'Hello world.', chunk_seq: 0, chunk_audio_offset_sec: 0, alignment: { audio_duration: 0.5, segments: [{ text: 'Hello', start: 0.05, end: 0.3 }, { text: 'world', start: 0.3, end: 0.48 }] } }],
    ['message', { audio_base64: HALF, content: '你好。', chunk_seq: 1, chunk_audio_offset_sec: 0.5, alignment: null }],
    ['message', { audio_base64: '', content: '你好。', chunk_seq: 1, chunk_audio_offset_sec: 0.5, alignment: { audio_duration: 0.5, segments: [{ text: '你', start: 0, end: 0.2 }, { text: '好', start: 0.2, end: 0.45 }] } }],
  ), 'text/event-stream'];
  const result = await fishaudio.run('tts', { out: 'intro', text: 'Hello world. 你好。', voice: '933563129e564b19a115bedd57b7406a' }, ctx());
  const call = seen.at(-1);
  assert.equal(call.url.pathname, '/v1/tts/stream/with-timestamp');
  assert.equal(call.headers.authorization, `Bearer ${KEY}`);
  assert.equal(call.headers.model, 's3-pro');
  assert.deepEqual(JSON.parse(call.body), { text: 'Hello world. 你好。', reference_id: '933563129e564b19a115bedd57b7406a', format: 'pcm', sample_rate: 44100, latency: 'normal' });
  const [file] = result.files;
  assert.equal(file.path, 'assets/audio/vo/intro.wav');
  assert.equal(Buffer.from(file.bytes).toString('ascii', 0, 4), 'RIFF');
  const [row] = result.index;
  assert.equal(row.dur, 1);
  assert.deepEqual(row.words, [
    { token: 'Hello', start: 0.05, end: 0.3 }, { token: 'world', start: 0.3, end: 0.48 },
    { token: '你', start: 0.5, end: 0.7 }, { token: '好', start: 0.7, end: 0.95 },
  ]);
  assert.deepEqual(row.from, { mode: 'synth', text: 'Hello world. 你好。', voice: '933563129e564b19a115bedd57b7406a', provider: 'fishaudio', model: 's3-pro' });
  assert.equal(result.cost.note, 'billed by Fish Audio to your key');
});

test('voice-over: Drama 3 when the person chose it; with no timings the voice-over has no words', async () => {
  reply = () => [200, stream(['message', { audio_base64: HALF, content: '[sighs]', chunk_seq: 0, chunk_audio_offset_sec: 0, alignment: null }]), 'text/event-stream'];
  const result = await fishaudio.run('tts', { out: 'sigh', text: '[sighs]', voice: 'v-1' }, ctx({}, { model: 'drama-3' }));
  assert.equal(seen.at(-1).headers.model, 'drama-3');
  assert.equal(result.index[0].dur, 0.5);
  assert.equal(result.index[0].words, undefined);
  assert.equal(result.receipt.model, 'drama-3');
});

test('voice-over: an error in the stream is said; no balance is the balance; an unknown voice says what to choose', async () => {
  reply = () => [200, stream(['message', { audio_base64: HALF, chunk_seq: 0, chunk_audio_offset_sec: 0, alignment: null }], ['error', { status: 500, message: 'Generation failed' }]), 'text/event-stream'];
  await assert.rejects(fishaudio.run('tts', { out: 'x', text: 'Hi.', voice: 'v-1' }, ctx()), /^Error: Fish Audio answered 500: Generation failed$/);
  reply = () => [402, { status: 402, message: 'Insufficient credits' }];
  await assert.rejects(fishaudio.run('tts', { out: 'x', text: 'Hi.', voice: 'v-1' }, ctx()), (e) => e.code === 'balance');
  reply = () => [200, stream(['error', { status: 402, message: 'Payment required' }]), 'text/event-stream'];
  await assert.rejects(fishaudio.run('tts', { out: 'x', text: 'Hi.', voice: 'v-1' }, ctx()), (e) => e.code === 'balance');
  reply = () => [400, { status: 400, message: 'Reference not found' }];
  await assert.rejects(fishaudio.run('tts', { out: 'x', text: 'Hi.', voice: 'nope' }, ctx()), /Fish Audio answered 400: Reference not found\. Choose a Fish Audio voice and use its voice ID\./);
  await assert.rejects(fishaudio.run('tts', { out: 'x', text: 'Hi.', voice: 'audio/me.wav' }, ctx()), /--voice-sample/);
});

test('a request the plan has no room for yet (429) is sent again: Fish Audio started nothing and charged nothing', async () => {
  let asked = 0;
  reply = () => (++asked === 1 ? [429, { status: 429, message: 'Too many requests. You have exceeded your current concurrency limit.' }]
    : [200, stream(['message', { audio_base64: HALF, chunk_seq: 0, chunk_audio_offset_sec: 0, alignment: null }]), 'text/event-stream']);
  const result = await fishaudio.run('tts', { out: 'again', text: 'Hi.', voice: 'v-1' }, ctx());
  assert.equal(asked, 2);
  assert.equal(result.index[0].dur, 0.5);
});

test('voices: the person\'s own first, then the library\'s; searched, narrowed by language and gender; clones of recordings never listed', async () => {
  const own = [
    { _id: 'mine-1', title: 'My narrator', description: '', tags: ['male'], languages: ['en'] },
    { _id: 'clone-1', title: 'openfilm-0123456789abcdef0123456789abcdef', description: 'OpenFilm voice sample', tags: [], languages: [] },
  ];
  const library = [
    { _id: 'lib-1', title: 'Sarah', description: 'An engaged speaker. ', tags: ['female', 'young', 'narration'], languages: ['en'] },
    { _id: 'lib-2', title: 'Ming', description: 'Warm', tags: ['male', 'calm'], languages: ['zh'] },
  ];
  reply = (call) => {
    const q = call.url.searchParams;
    if (call.url.pathname !== '/model') return [404, {}];
    if (q.get('title') === 'pirate') return [200, { items: [], has_more: false }];
    return [200, { items: q.get('self') === 'true' ? own : library, has_more: false }];
  };
  const all = await fishaudio.run('voice', { limit: 10 }, ctx());
  assert.deepEqual(all.receipt.voices.map((v) => v.voiceId), ['mine-1', 'lib-1', 'lib-2']);
  assert.deepEqual(all.receipt.voices[1], { voiceId: 'lib-1', name: 'Sarah', language: 'en', gender: 'f', description: 'An engaged speaker. — young, narration' });
  const before = seen.length;
  const men = await fishaudio.run('voice', { language: 'en-US', gender: 'male', prompt: 'calm' }, ctx());
  assert.deepEqual(men.receipt.voices.map((v) => v.voiceId), ['mine-1']);
  const [mine, publicOnes] = seen.slice(before);
  assert.deepEqual(Object.fromEntries(mine.url.searchParams), { page_size: '100', self: 'true', title: 'calm' });
  assert.deepEqual(Object.fromEntries(publicOnes.url.searchParams), { page_size: '100', sort_by: 'score', title: 'calm', language: 'en', tag: 'male' });
  const others = await fishaudio.run('voice', { prompt: 'pirate' }, ctx());
  assert.deepEqual(others.receipt.notes, ['no voice matched "pirate"; these are others']);
  assert.equal(others.receipt.voices.length, 3);
});

test('voices: one taken down or still being made is not listed, nor an empty row', async () => {
  reply = (call) => [200, { items: call.url.searchParams.get('self') === 'true' ? [{ _id: 'busy', title: 'Not ready', state: 'training' }]
    : [{ _id: 'gone', title: 'Taken down', dmca_taken_down: true }, null, { _id: 'lib-1', title: 'Morning', state: 'trained', languages: ['zh', 'en'] }], has_more: false }];
  const found = await fishaudio.run('voice', {}, ctx());
  assert.deepEqual(found.receipt.voices.map((v) => v.voiceId), ['lib-1']);
});

test('voice-over in a recording\'s voice (one of My voices): cloned once as a private voice, then spoken in it', async () => {
  const before = seen.length;
  let made = 0;
  reply = (call) => {
    if (call.url.pathname === '/model' && call.method === 'GET') return [200, { items: [], has_more: false }];
    if (call.url.pathname === '/model' && call.method === 'POST') { made++; return [201, { _id: 'cloned-1', title: 'x', state: 'trained' }]; }
    return [200, stream(['message', { audio_base64: HALF, chunk_seq: 0, chunk_audio_offset_sec: 0, alignment: null }]), 'text/event-stream'];
  };
  const sample = wav(new Uint8Array(32000), 16000);
  const files = { 'voice-sample.wav': sample };
  const result = await fishaudio.run('tts', { out: 'mine', text: 'Hi.', voice: 'my:abc', 'voice-sample': 'voice-sample.wav' }, ctx(files));
  const calls = seen.slice(before);
  const clone = calls.find((c) => c.method === 'POST' && c.url.pathname === '/model');
  const sent = await form(clone);
  assert.equal(sent.get('type'), 'tts');
  assert.equal(sent.get('train_mode'), 'fast');
  assert.equal(sent.get('visibility'), 'private');
  assert.match(sent.get('title'), /^openfilm-[0-9a-f]{32}$/);
  assert.equal((await sent.get('voices').arrayBuffer()).byteLength, sample.length);
  assert.equal(JSON.parse(calls.at(-1).body).reference_id, 'cloned-1');
  assert.equal(result.index[0].voice, 'my:abc');
  /* the same recording again: the clone it made is used, not made again */
  await fishaudio.run('tts', { out: 'mine2', text: 'Hi again.', voice: 'my:abc', 'voice-sample': 'voice-sample.wav' }, ctx(files));
  assert.equal(made, 1);
});

test('transcription: the speech uploaded with its model named, each word\'s time, no speaker marks or cues', async () => {
  reply = () => [200, {
    text: 'Hello, welcome.', duration: 1.4, language: 'English', language_code: 'en',
    segments: [{ text: 'Hello', start: 0, end: 0.5 }, { text: 'welcome', start: 0.6, end: 1.2 }, { text: '', start: 1.2, end: 1.2 }],
  }];
  const speech = wav(new Uint8Array(16000), 16000);
  const result = await fishaudio.run('asr', { src: 'assets/talk.mp4', language: 'en' }, ctx({ 'assets/talk.mp4': speech }));
  const call = seen.at(-1);
  assert.equal(call.url.pathname, '/v1/asr');
  assert.equal(call.headers.model, 'transcribe-2-pro');
  const sent = await form(call);
  assert.equal(sent.get('ignore_timestamps'), 'false');
  assert.equal(sent.get('diarize'), 'false');
  assert.equal(sent.get('tag_audio_events'), 'false');
  assert.equal(sent.get('language'), 'en');
  assert.equal(sent.get('audio').name, 'talk.wav');
  assert.deepEqual(result.index, [{ src: 'assets/talk.mp4', text: 'Hello, welcome.', words: [{ token: 'Hello', start: 0, end: 0.5 }, { token: 'welcome', start: 0.6, end: 1.2 }], transcribed: true }]);
  assert.equal(result.receipt.language, 'en');
  assert.equal(result.receipt.words, 2);
});

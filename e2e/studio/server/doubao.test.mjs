import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import doubao, { doubaoResult } from '../../../plugins/doubao/doubao.mjs';
import { providerKey, changeSettings } from '../../../packages/openfilm/studio/server/keys.mjs';
import { chooseProvider } from '../../../packages/openfilm/studio/server/providers/index.mjs';
import { runGet } from '../../../packages/openfilm/studio/server/get.mjs';
import { readTranscript } from '../../../packages/openfilm/studio/server/transcripts.mjs';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';

/* OpenFilm's service is asked what it offers: nowhere here (a port that refuses at once) */
process.env.OPENFILM_API_URL ??= 'http://127.0.0.1:9';

const fixture = () => ({ audio_info: { duration: 2000 }, result: { text: '你好，AI native。', utterances: [{ words: [
  { text: '你', start_time: 100, end_time: 300 }, { text: '好', start_time: 300, end_time: 600 },
  { text: ' ', start_time: -1, end_time: -1 }, { text: 'AI', start_time: 800, end_time: 1000 },
  { text: 'native', start_time: 1100, end_time: 1800 },
] }] } });
let server;
/** @type {Awaited<ReturnType<typeof startStudio>> | undefined} the Studio whose plugin host runs Doubao's code, as in the app */
let studio;
let reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000' }).end(JSON.stringify(fixture()));
const seen = [];
const oldUrl = process.env.OPENFILM_DOUBAO_URL;
const oldAsrUrl = process.env.OPENFILM_DOUBAO_ASR_URL;
before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    seen.push({ url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks)) });
    reply(req, res);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  process.env.OPENFILM_DOUBAO_URL = `http://127.0.0.1:${server.address().port}/recognize/flash`;
  process.env.OPENFILM_DOUBAO_ASR_URL = `http://127.0.0.1:${server.address().port}`;
  /* a Studio of the test's own: never the person's home, library or skills */
  const scratch = mkdtempSync(join(tmpdir(), 'openfilm-doubao-studio-'));
  for (const [name, dir] of Object.entries({ OPENFILM_HOME: 'home', OPENFILM_SHARED_HOME: 'shared', OPENFILM_LIBRARY: 'library', OPENFILM_SKILLS: 'Skills' })) process.env[name] = join(scratch, dir);
  process.env.OPENFILM_NO_UPDATE_CHECK = '1';
  studio = await startStudio({ port: 0, openBrowser: () => {} });
});
after(async () => {
  await studio?.close();
  await new Promise(done => server.close(done));
  if (oldUrl === undefined) delete process.env.OPENFILM_DOUBAO_URL;
  else process.env.OPENFILM_DOUBAO_URL = oldUrl;
  if (oldAsrUrl === undefined) delete process.env.OPENFILM_DOUBAO_ASR_URL;
  else process.env.OPENFILM_DOUBAO_ASR_URL = oldAsrUrl;
});

test('word timings are real and numeric; whitespace-only tokens are ignored', () => {
  const result = doubaoResult(fixture(), '20000000');
  assert.deepEqual(result.words[2], { token: 'AI', start: 0.8, end: 1 });
  assert.equal(result.words.length, 4);
  assert.throws(() => doubaoResult(fixture(), '45000001'));
  for (const change of [
    b => b.result.utterances[0].words = [],
    b => b.result.utterances[0].words[0].end_time = 9000,
    b => b.result.utterances[0].words[1].start_time = 0,
    b => b.result.utterances[0].words[0].start_time = null,
    b => b.result.utterances[0].words = {},
  ]) {
    const body = fixture(); change(body);
    assert.throws(() => doubaoResult(body, '20000000'));
  }
});

test('normalized numbers and symbols may differ from spoken word tokens', () => {
  const body = { result: { text: 'AI 增长了 20%。', utterances: [{ words: [
    { text: 'AI', start_time: 0, end_time: 300 },
    { text: '增长了', start_time: 300, end_time: 800 },
    { text: '百分之二十', start_time: 800, end_time: 1600 },
  ] }] } };
  const result = doubaoResult(body, '20000000');
  assert.equal(result.text, body.result.text);
  assert.deepEqual(result.words[2], { token: '百分之二十', start: 0.8, end: 1.6 });
});

test('replays word timings from a real Doubao response for non-sensitive synthetic speech', () => {
  // Recorded 2026-10-15, volc.bigasr.auc_turbo, 4.623-second synthesized English audio.
  // No credentials, request identifiers, source paths or user recordings are included.
  const tokens = [['Hello', 210, 530], ['This', 1370, 1610], ['is', 1610, 1810],
    ['an', 1810, 2090], ['audio', 2130, 2450], ['transcription', 2610, 3290], ['test', 3450, 3730]];
  const words = tokens.flatMap(([text, start_time, end_time], i) => [
    ...(i ? [{ text: ' ', start_time: -1, end_time: -1 }] : []), { text, start_time, end_time },
  ]);
  const result = doubaoResult({ audio_info: { duration: 4623 }, result: {
    text: 'Hello. This is an audio transcription test.', utterances: [{ words }],
  } }, '20000000');
  assert.equal(result.text, 'Hello. This is an audio transcription test.');
  assert.deepEqual(result.words, tokens.map(([token, start, end]) => ({ token, start: start / 1000, end: end / 1000 })));
});

test('native key settings honor explicit keys, environment keys and disconnect', () => {
  const settings = { keys: {}, use: {}, model: {}, off: [], custom: [] };
  const env = { DOUBAO_ASR_API_KEY: 'fake-env-key' };
  assert.equal(providerKey(doubao, settings, env).source, 'env');
  assert.equal(providerKey(doubao, { ...settings, off: ['doubao'] }, env), null);
  assert.equal(providerKey(doubao, { ...settings, keys: { doubao: 'fake-explicit-key' } }, env).key, 'fake-explicit-key');
});

test('MP4 to fake Doubao to word-timed VTT; cache reuse, HTTP failures and uncertain requests', async () => {
  // Retain this isolated synthetic project for inspection; never use an installed Studio or real credentials.
  const root = mkdtempSync(join(tmpdir(), 'openfilm-doubao-test-'));
  mkdirSync(join(root, 'assets'));
  const oldHome = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(root, 'settings');
  try {
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', join(root, 'assets', 'speech.mp4')], { windowsHide: true });
    await changeSettings(s => { s.keys.doubao = 'fake-test-key'; s.use.asr = 'doubao'; });
    assert.equal((await chooseProvider('asr')).id, 'doubao');
    await runGet(root, 'asr', { src: 'assets/speech.mp4' });
    assert.equal(seen.length, 1);
    const sent = seen[0];
    assert.equal(sent.url, '/recognize/flash');
    assert.equal(sent.headers['x-api-key'], 'fake-test-key');
    assert.equal(sent.headers['x-api-resource-id'], 'volc.bigasr.auc_turbo');
    assert.equal(sent.headers['x-api-sequence'], '-1');
    assert.ok(sent.headers['x-api-request-id']);
    assert.equal(sent.body.request.show_utterances, true);
    assert.equal(sent.body.request.enable_ddc, false);
    const audio = Buffer.from(sent.body.audio.data, 'base64');
    assert.ok(audio.toString('ascii', 0, 3) === 'ID3' || audio[0] === 255);
    const transcript = await readTranscript(root, 'assets/speech.mp4');
    assert.ok(transcript.lines.some(l => l.text.includes('AI native')));
    const vtt = readFileSync(join(root, 'assets', 'speech.vtt'), 'utf8');
    assert.ok(vtt.includes('<00:00:00.800>AI'));
    assert.equal(existsSync(join(root, 'assets', 'asr')), false, 'provider does not write response files');
    await runGet(root, 'asr', { src: 'assets/speech.mp4' });
    assert.equal(seen.length, 1);
    const force = () => runGet(root, 'asr', { src: 'assets/speech.mp4', force: true });
    for (const status of [401, 403, 429, 500]) {
      reply = (_req, res) => res.writeHead(status).end('fake-test-key');
      const count = seen.length;
      await assert.rejects(force(), e => e.message.includes(`HTTP ${status}`) && !e.message.includes('fake-test-key'));
      assert.equal(seen.length, count + 1);
    }
    reply = (_req, res) => res.writeHead(402).end();
    await assert.rejects(force(), /balance/);
    reply = (_req, res) => res.writeHead(302, { location: process.env.OPENFILM_DOUBAO_URL }).end();
    const beforeRedirect = seen.length;
    await assert.rejects(force(), /Request id: [0-9a-f-]+\. Not retried/);
    assert.equal(seen.length, beforeRedirect + 1, 'redirects do not resend credentials');
    reply = (_req, res) => res.writeHead(200, { 'X-Api-Status-Code': '45000001' }).end(JSON.stringify(fixture()));
    await assert.rejects(force(), /did not report recognition success/);
    reply = (req) => req.socket.destroy();
    const count = seen.length;
    await assert.rejects(force(), /Not retried/);
    assert.equal(seen.length, count + 1);
    assert.equal(readFileSync(join(root, 'assets', 'speech.vtt'), 'utf8'), vtt);
    assert.equal(existsSync(join(root, 'assets', 'asr')), false);
  } finally {
    if (oldHome === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = oldHome;
  }
});

test('a real mixed-language response lands a VTT whose cues contain all timed words', async () => {
  // Sanitized response from the 2026-10-15 live run on synthetic Chinese/English speech with numbers.
  const text = '今天测试 AI native 价格是20元，增长20%，一共有三个视频。';
  const tokens = [
    ['今', 180, 420], ['天', 420, 660], ['测', 660, 900], ['试', 900, 1060],
    ['AI', 1260, 1460], ['native', 1660, 1780], ['价', 2460, 2700], ['格', 2700, 2900],
    ['是', 2900, 3220], ['20', 3220, 3580], ['元', 3580, 3860], ['增', 4220, 4540],
    ['长', 4540, 4780], ['20%', 4820, 5860], ['一', 6220, 6460], ['共', 6460, 6660],
    ['有', 6660, 6900], ['三', 6900, 7100], ['个', 7100, 7340], ['视', 7340, 7580], ['频', 7580, 7860],
  ];
  const body = { audio_info: { duration: 8676 }, result: { text, utterances: [{
    text, start_time: 180, end_time: 7860,
    words: tokens.map(([text, start_time, end_time]) => ({ text, start_time, end_time })),
  }] } };
  const root = mkdtempSync(join(tmpdir(), 'openfilm-doubao-mixed-'));
  mkdirSync(join(root, 'assets'));
  const oldHome = process.env.OPENFILM_HOME, oldReply = reply;
  process.env.OPENFILM_HOME = join(root, 'settings');
  try {
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=9', '-c:a', 'aac', join(root, 'assets', 'speech.mp4')], { windowsHide: true });
    await changeSettings(s => { s.keys.doubao = 'fake-test-key'; s.use.asr = 'doubao'; });
    reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000' }).end(JSON.stringify(body));
    await runGet(root, 'asr', { src: 'assets/speech.mp4' });
    const { lines } = await readTranscript(root, 'assets/speech.mp4');
    assert.equal(lines[0].endMs, 6220, 'the first cue lasts until the next cue, past its last word at 5860 ms');
    assert.equal(lines.flatMap(l => l.marks ?? []).length, tokens.length);
    for (const [, start, end] of tokens) {
      const line = lines.find(l => l.marks?.some(m => m.startMs === start));
      assert.ok(line && line.startMs <= start && line.endMs >= end, `word at ${start}–${end} is contained in its cue`);
    }
    for (const line of lines) assert.ok(line.marks.every(m => m.startMs < line.endMs));
    assert.deepEqual(readdirSync(join(root, 'assets')).sort(), ['speech.mp4', 'speech.vtt']);
  } finally {
    reply = oldReply;
    if (oldHome === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = oldHome;
  }
});

test('ASR 2.0 submits a public or official link and resumes the same task', async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const previous = process.env.OPENFILM_DOUBAO_ASR_URL;
  process.env.OPENFILM_DOUBAO_ASR_URL = origin;
  let asked = 0;
  reply = (req, res) => {
    if (req.url.endsWith('/submit')) return res.writeHead(200, { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000', 'X-Api-Message': 'OK' }).end('{}');
    asked++;
    if (asked === 1) return res.writeHead(200, { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000001' }).end('{}');
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000' }).end(JSON.stringify(fixture()));
  };
  const from = seen.length;
  const kept = [];
  try {
    const { polling } = await import('../../../plugins/doubao/doubao.mjs');
    polling.ms = 1;
    const ctx = { key: 'speech-key', model: 'volc.seedasr.auc', root: '', signal: AbortSignal.timeout(10_000), say: () => {},
      read: async () => { throw new Error('ASR 2.0 reads from the address'); }, link: async (path) => `https://relay.example/${path}`,
      checkpoint: async (job) => { kept.push(job); } };
    const result = await doubao.run('asr', { src: 'assets/talk.mp3' }, ctx);
    const calls = seen.slice(from);
    assert.deepEqual(calls.map((c) => c.url), ['/api/v3/auc/bigmodel/submit', '/api/v3/auc/bigmodel/query', '/api/v3/auc/bigmodel/query']);
    assert.equal(calls[0].headers['x-api-resource-id'], 'volc.seedasr.auc');
    assert.equal(calls[0].headers['x-api-key'], 'speech-key');
    assert.deepEqual(calls[0].body.audio, { url: 'https://relay.example/assets/talk.mp3', format: 'mp3' });
    assert.ok(calls.every((c) => c.headers['x-api-request-id'] === calls[0].headers['x-api-request-id']));
    assert.deepEqual(kept, [{ task: calls[0].headers['x-api-request-id'] }]);
    assert.equal(result.index[0].text, '你好，AI native。');
    assert.equal(result.receipt.model, 'volc.seedasr.auc');

    const resumed = seen.length;
    asked = 1;
    await doubao.run('asr', { src: 'assets/talk.mp3' }, { ...ctx, resume: kept[0] });
    assert.deepEqual(seen.slice(resumed).map((c) => c.url), ['/api/v3/auc/bigmodel/query'], 'a task taken before is asked after, not submitted again');

    const url = 'https://example.org/talk.wav?token=sample';
    const direct = seen.length;
    await doubao.run('asr', { src: url }, { ...ctx, link: undefined });
    assert.deepEqual(seen[direct].body.audio, { url, format: 'wav' });

    reply = (_req, res) => res.writeHead(502, {
      'Content-Type': 'application/json', 'X-Api-Status-Code': '45000151',
      'X-Api-Message': 'Download timed out', 'X-Tt-Logid': 'test-log',
    }).end(JSON.stringify({ detail: 'upstream download failed' }));
    await assert.rejects(doubao.run('asr', { src: url }, ctx), error =>
      /submit HTTP 502/.test(error.message) && /45000151.*Download timed out.*test-log.*upstream download failed/s.test(error.message));
  } finally {
    reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000' }).end(JSON.stringify(fixture()));
    if (previous === undefined) delete process.env.OPENFILM_DOUBAO_ASR_URL; else process.env.OPENFILM_DOUBAO_ASR_URL = previous;
  }
});

test('ASR 2.0 sends local audio to a public relay only after opt-in and falls back on upload failure', async (t) => {
  const previousUrl = process.env.OPENFILM_DOUBAO_ASR_URL;
  const previousConsent = process.env.OPENFILM_DOUBAO_ASR_PUBLIC_RELAY;
  t.after(() => {
    if (previousUrl === undefined) delete process.env.OPENFILM_DOUBAO_ASR_URL;
    else process.env.OPENFILM_DOUBAO_ASR_URL = previousUrl;
    if (previousConsent === undefined) delete process.env.OPENFILM_DOUBAO_ASR_PUBLIC_RELAY;
    else process.env.OPENFILM_DOUBAO_ASR_PUBLIC_RELAY = previousConsent;
  });
  process.env.OPENFILM_DOUBAO_ASR_URL = `http://127.0.0.1:${server.address().port}`;
  delete process.env.OPENFILM_DOUBAO_ASR_PUBLIC_RELAY;
  const src = 'assets/talk.mp4';
  const mp3 = Uint8Array.from([73, 68, 51]);
  let reads = 0;
  const ctx = { key: 'speech-key', model: 'volc.seedasr.auc', root: '', signal: AbortSignal.timeout(10_000), say: () => {},
    read: async (path) => { assert.equal(path, src); reads++; return mp3; } };
  await assert.rejects(doubao.run('asr', { src }, ctx), /OPENFILM_DOUBAO_ASR_PUBLIC_RELAY=1/);
  assert.equal(reads, 0);

  process.env.OPENFILM_DOUBAO_ASR_PUBLIC_RELAY = '1';
  const fetch = globalThis.fetch;
  const uploaded = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    if (url.hostname === 'tmpfiles.org') {
      assert.equal(init.body.get('expire'), '300');
      assert.deepEqual(new Uint8Array(await init.body.get('file').arrayBuffer()), mp3);
      uploaded.push('tmpfiles');
      return new Response('Unavailable', { status: 503 });
    }
    if (url.hostname === 'litterbox.catbox.moe') {
      assert.equal(init.body.get('reqtype'), 'fileupload');
      assert.equal(init.body.get('time'), '1h');
      assert.deepEqual(new Uint8Array(await init.body.get('fileToUpload').arrayBuffer()), mp3);
      uploaded.push('litterbox');
      return new Response('https://litter.catbox.moe/test.mp3\n');
    }
    return fetch(input, init);
  });
  const start = seen.length;
  const result = await doubao.run('asr', { src }, ctx);
  assert.equal(reads, 1);
  assert.deepEqual(uploaded, ['tmpfiles', 'litterbox']);
  assert.deepEqual(seen[start].body.audio, { url: 'https://litter.catbox.moe/test.mp3', format: 'mp3' });
  assert.deepEqual(result.index[0].words[0], { token: '你', start: 0.1, end: 0.3 });
});

test('the configured Doubao ASR 2.0 model lands a WebVTT for a public URL', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-doubao-url-'));
  const oldHome = process.env.OPENFILM_HOME, oldReply = reply;
  t.after(() => { process.env.OPENFILM_HOME = oldHome; reply = oldReply; });
  process.env.OPENFILM_HOME = join(root, 'settings');
  await changeSettings(s => { s.keys.doubao = 'fake-test-key'; s.use.asr = 'doubao'; s.model.asr = 'volc.seedasr.auc'; });
  const src = 'https://example.org/voice.mp3?token=sample';
  const start = seen.length;
  const receipt = JSON.parse(await runGet(root, 'asr', { src }));
  assert.equal(receipt.src, src);
  assert.match(receipt.transcript, /^assets\/asr\/[a-f0-9]{64}\.vtt$/);
  assert.match(readFileSync(join(root, receipt.transcript), 'utf8'), /<00:00:00\.800>AI/);
  assert.deepEqual(seen[start].body.audio, { url: src, format: 'mp3' });
  await assert.rejects(runGet(root, 'asr', { src }, { via: 'doubao', model: 'volc.bigasr.auc_turbo' }), /requires Doubao ASR 2\.0/);
});

test('Seed-Audio 1.0: sound effects and music from one prompt, a length asked said in the prompt\'s language, the billed length kept', async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const previous = process.env.OPENFILM_DOUBAO_AUDIO_URL;
  process.env.OPENFILM_DOUBAO_AUDIO_URL = `${origin}/api/v3/tts/create`;
  reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ audio: Buffer.alloc(32000, 1).toString('base64'), duration: 2.01, original_duration: 2 }));
  try {
    const ctx = { key: 'speech-key', root: '', signal: AbortSignal.timeout(10_000), say: () => {}, read: async () => new Uint8Array() };
    const from = seen.length;
    const sfx = await doubao.run('sfx', { prompt: '雨夜，远处有雷声', sec: 8, out: 'rain' }, { ...ctx, model: 'seed-audio-1.0' });
    const [call] = seen.slice(from);
    assert.equal(call.url, '/api/v3/tts/create');
    assert.equal(call.body.model, 'seed-audio-1.0');
    assert.equal(call.body.text_prompt, '雨夜，远处有雷声\n\n总时长 8 秒。');
    assert.equal(call.body.audio_config.format, 'mp3');
    assert.equal(sfx.files[0].path, 'assets/audio/sfx/rain.mp3');
    assert.equal(sfx.index[0].dur, 2.01);
    assert.equal(sfx.receipt.billedSeconds, 2);
    const music = await doubao.run('music', { prompt: 'A calm marimba loop', sec: 500, out: 'loop' }, { ...ctx, model: 'seed-audio-1.0' });
    assert.equal(seen.at(-1).body.text_prompt, 'A calm marimba loop\n\nTotal length: 120 seconds.');
    assert.equal(music.files[0].path, 'assets/audio/music/loop.mp3');
    reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code: 45000001, message: 'invalid prompt' }));
    await assert.rejects(doubao.run('sfx', { prompt: 'x' }, ctx), /could not make it: invalid prompt/);
  } finally {
    reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000' }).end(JSON.stringify(fixture()));
    if (previous === undefined) delete process.env.OPENFILM_DOUBAO_AUDIO_URL; else process.env.OPENFILM_DOUBAO_AUDIO_URL = previous;
  }
});

test('a dialogue of two voices: the podcast model speaks the script turn by turn; each turn timed from its audio, the tokens kept', async () => {
  const { doubaoDialogue, turnsOf, pairOf, quotaWaits, DIALOGUE_REFUSED } = await import('../../../plugins/doubao/doubao-dialogue.mjs');
  quotaWaits.ms = [1, 1, 1];
  assert.deepEqual(pairOf('a+b'), ['a', 'b']); assert.deepEqual(pairOf(['a', 'b']), ['a', 'b']); assert.equal(pairOf('a'), null);
  assert.deepEqual(turnsOf('你好。\n\n2：我也好。\n1: 那就开始吧。\n好。'), [{ who: 0, text: '你好。' }, { who: 1, text: '我也好。' }, { who: 0, text: '那就开始吧。' }, { who: 1, text: '好。' }]);
  assert.throws(() => turnsOf(`1: ${'字'.repeat(301)}`), /more than 300 characters/);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const previous = process.env.OPENFILM_DOUBAO_PODCAST_URL;
  process.env.OPENFILM_DOUBAO_PODCAST_URL = `${origin}/api/v3/podcast/sse`;
  const sse = (events) => events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  const half = Buffer.alloc(24000).toString('base64');
  let events = [
    ['150', { session_id: 's1' }], [':', null],
    ['360', { payload: { round_id: 0, speaker: 'a', text: '你好。' } }], ['361', { data: half }], ['361', { data: half }], ['362', { payload: { round_id: 0 } }],
    ['154', { payload: { usage: { input_text_tokens: 12, output_audio_tokens: 25 } } }],
    ['360', { payload: { round_id: 1, speaker: 'b', text: '我也好。' } }], ['361', { data: half }], ['362', { payload: { round_id: 1 } }],
    ['154', { payload: { usage: { output_audio_tokens: 13 } } }],
    ['152', { code: 20000000 }],
  ];
  reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(sse(events.filter(([e]) => e !== ':')) + ':keep-alive\n\n');
  try {
    const ctx = { key: 'speech-key', root: '', signal: AbortSignal.timeout(10_000), say: () => {}, read: async () => new Uint8Array() };
    const from = seen.length;
    const r = await doubaoDialogue({ text: '你好。\n我也好。', voice: 'a+b', out: 'talk' }, ctx);
    const [call] = seen.slice(from);
    assert.equal(call.url, '/api/v3/podcast/sse');
    assert.equal(call.headers['x-api-key'], 'speech-key');
    assert.equal(call.body.action, 3);
    assert.deepEqual(call.body.nlp_texts, [{ speaker: 'a', text: '你好。' }, { speaker: 'b', text: '我也好。' }]);
    assert.equal(r.files[0].path, 'assets/audio/vo/talk.wav');
    assert.equal(r.index[0].dur, 1.5);
    assert.deepEqual(r.index[0].lines, [{ voice: 'a', text: '你好。', start: 0, end: 1 }, { voice: 'b', text: '我也好。', start: 1, end: 1.5 }]);
    assert.deepEqual(r.index[0].words, [{ token: '你好。', start: 0, end: 1 }, { token: '我也好。', start: 1, end: 1.5 }]);
    assert.deepEqual(r.receipt.tokens, { text: 12, audio: 38 });
    events = [['153', { code: 40000010, message: 'PodcastTTS invalid param' }]];
    await assert.rejects(doubaoDialogue({ text: 'x', voice: 'a+b' }, ctx), /could not make it: PodcastTTS invalid param/);
    events = [['153', { message: 'resource ID is mismatched with speaker related resource' }]];
    await assert.rejects(doubaoDialogue({ text: 'x', voice: 'a+b' }, ctx), /does not speak one of these voices: choose another Doubao voice/);
    /* a voice its podcast model refuses is said before anything is asked */
    DIALOGUE_REFUSED.add('z');
    const asked = seen.length;
    await assert.rejects(doubaoDialogue({ text: 'x', voice: 'a+z' }, ctx), /does not speak z in a dialogue/);
    assert.equal(seen.length, asked);
    DIALOGUE_REFUSED.delete('z');
    /* done said with 0, as its other events say fine */
    events = [['360', { payload: { speaker: 'a', text: 'x' } }], ['361', { data: half }], ['362', { payload: {} }], ['152', { code: 0 }]];
    assert.equal((await doubaoDialogue({ text: 'x', voice: 'a+b', out: 'zero' }, ctx)).index[0].dur, 0.5);
    /* the requests a minute used up: asked again, then made */
    let busy = 2;
    const made = events;
    reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      .end(sse(busy-- > 0 ? [['153', { message: 'quota exceeded for types: qpm' }]] : made));
    const before = seen.length;
    assert.equal((await doubaoDialogue({ text: 'x', voice: 'a+b', out: 'busy' }, ctx)).index[0].dur, 0.5);
    assert.equal(seen.length - before, 3, 'twice refused, the third made it');
    busy = 9;
    await assert.rejects(doubaoDialogue({ text: 'x', voice: 'a+b' }, ctx), /quota exceeded/);
    reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(sse(events.filter(([e]) => e !== ':')) + ':keep-alive\n\n');
    events = [['360', { payload: { speaker: 'a', text: 'x' } }], ['361', { data: half }]];
    await assert.rejects(doubaoDialogue({ text: 'x', voice: 'a+b' }, ctx), (e) => e.mediaUncertain === true);
    /* two voices take the dialogue, whatever voice-over model was named */
    events = [['360', { payload: { speaker: 'a', text: 'x' } }], ['361', { data: half }], ['362', { payload: {} }], ['152', { code: 20000000 }]];
    await doubao.run('tts', { text: '你好。\n我也好。', voice: 'a+b', out: 'again' }, { ...ctx, model: 'seed-tts-2.0' });
    assert.equal(seen.at(-1).url, '/api/v3/podcast/sse');
  } finally {
    reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000' }).end(JSON.stringify(fixture()));
    if (previous === undefined) delete process.env.OPENFILM_DOUBAO_PODCAST_URL; else process.env.OPENFILM_DOUBAO_PODCAST_URL = previous;
  }
});

test('a Doubao TTS internal speech error keeps the provider code and request ID', async (t) => {
  const origin = 'http://127.0.0.1:' + server.address().port;
  const previous = process.env.OPENFILM_DOUBAO_TTS_URL;
  process.env.OPENFILM_DOUBAO_TTS_URL = origin + '/api/v3/tts/unidirectional';
  const savedReply = reply;
  t.after(() => {
    reply = savedReply;
    if (previous === undefined) delete process.env.OPENFILM_DOUBAO_TTS_URL;
    else process.env.OPENFILM_DOUBAO_TTS_URL = previous;
  });
  reply = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"code":55000000}\n');
  const ctx = { key: 'speech-key', model: 'seed-tts-2.0', root: '', signal: AbortSignal.timeout(10_000), say: () => {}, read: async () => new Uint8Array() };
  await assert.rejects(doubao.run('tts', { text: 'Hello', voice: 'a' }, ctx), /55000000.*Request: .*internal speech service error/);
});

/* the library's catalog (packages/openfilm/library/voices.json), made by the repository's scripts/library-voices.mjs from Doubao's tables */
test('the shipped catalog contains the complete main and multilingual TTS 2.0 tables and real Vivi audio', async () => {
  const { doubaoSampleUrl } = await import('../../../plugins/doubao/doubao-samples.mjs');
  const catalog = JSON.parse(readFileSync(new URL('../../../packages/openfilm/library/voices.json', import.meta.url), 'utf8'));
  const provider = catalog.providers.find((p) => p.id === 'doubao');
  assert.equal(provider.name, 'Doubao');
  assert.deepEqual(provider.models.map((m) => m.id), ['seed-tts-2.0']);
  const voices = catalog.voices.filter((v) => v.provider === 'doubao');
  assert.ok(voices.length >= 473);
  assert.equal(new Set(voices.map((v) => v.id)).size, voices.length);
  assert.ok(voices.some((v) => v.language === 'ja') && voices.some((v) => v.language === 'fr'));
  assert.ok(voices.every((v) => v.language), 'Mexican Spanish and Filipino IDs have normalized language tags too');
  assert.ok(voices.find((v) => v.id === 'zh_female_vv_uranus_bigtts').sampleSource.endsWith('.wav'));
  assert.ok(voices.find((v) => v.id === 'en_male_brad_pitt_p1_uranus_bigtts').sampleSource.startsWith('https://sf-bpcms.bytepluscdn.com/'));
  assert.ok(voices.every((v) => v.sampleSource ? doubaoSampleUrl(v.sampleSource) : v.sample === `voices/doubao/${v.id}.m4a`));
});

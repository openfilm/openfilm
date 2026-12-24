import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { wav } from 'openfilm/service';
import dashscope, { speechWindows } from './dashscope.mjs';

test('Qwen Audio is offered for sound effects, not music (its docs never offer music), and downloads the generated WAV without the key', async (t) => {
  const manifest = JSON.parse(await readFile(new URL('./plugin.json', import.meta.url), 'utf8'));
  const model = 'qwen-audio-3.1-tts-next';
  const bytes = wav(new Uint8Array(48_000));
  const unfinished = Buffer.from(bytes);
  unfinished.writeUInt32LE(0x7fffffbf, 4);
  unfinished.writeUInt32LE(0x7fffff9b, 40);
  const signed = 'https://example.oss-cn-beijing.aliyuncs.com/sound.wav?signature=fixture';
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (address, init) => {
    const url = new URL(address);
    const headers = new Headers(init.headers);
    assert.equal(init.redirect, 'error');
    if (url.pathname === '/api/v1/services/audio/tts/SpeechSynthesizer') {
      assert.equal(url.hostname, 'example.cn-beijing.maas.aliyuncs.com');
      assert.equal(headers.get('authorization'), 'Bearer test-token');
      sent.push(JSON.parse(init.body));
      return Response.json({ output: { audio: { url: signed.replace('https:', 'http:') } } });
    }
    assert.equal(url.href, signed);
    assert.equal(headers.has('authorization'), false);
    return new Response(unfinished, { headers: { 'content-type': 'audio/wav' } });
  });
  const advertised = manifest.extensions['dev.openfilm'].service;
  assert.deepEqual(advertised.verbs, ['asr', 'sfx']);
  assert.equal(advertised.models.music, undefined);
  assert.ok(advertised.models.sfx.some(option => option.id === model));
  const ctx = { key: 'example.cn-beijing.maas.aliyuncs.com:test-token', model, signal: AbortSignal.timeout(5000) };
  const prompt = 'A knock on a wooden door.';
  const result = await dashscope.run('sfx', { prompt, out: 'track', sec: 4 }, ctx);
  assert.deepEqual(sent, [{ model, input: { text_prompt: `${prompt}\n\nAim for a total length of 4 seconds.`, format: 'wav' } }]);
  assert.equal(result.files[0].path, 'assets/audio/sfx/track.wav');
  assert.deepEqual(Buffer.from(result.files[0].bytes), Buffer.from(bytes));
  assert.equal(result.index[0].dur, 1);
  await assert.rejects(dashscope.run('music', { prompt: 'Instrumental piano.', out: 'bed' }, ctx), /Alibaba does not do music/);
  assert.equal(sent.length, 1, 'music is refused before anything is sent');
});

test('a Qwen Audio sound effect is any length up to 120 seconds', async (t) => {
  const posted = t.mock.method(globalThis, 'fetch', async () => { throw new Error('no network in this test'); });
  const ctx = { key: 'test-token', model: 'qwen-audio-3.1-tts-next', signal: AbortSignal.timeout(5000) };
  await assert.rejects(dashscope.run('sfx', { prompt: 'A knock.', out: 'knock', sec: 0 }, ctx), /up to 120 seconds of sound effects/);
  await assert.rejects(dashscope.run('sfx', { prompt: 'A knock.', out: 'knock', sec: 121 }, ctx), /up to 120 seconds of sound effects/);
  /* a one-second effect is asked for: it fails only on the way out (this test's network), not for its length */
  await assert.rejects(dashscope.run('sfx', { prompt: 'A knock.', out: 'knock', sec: 1 }, ctx), (e) => !/seconds of/.test(e.message));
  assert.equal(posted.mock.callCount(), 1);
});

test('Qwen Audio resumes a download without submitting a second generation', async (t) => {
  const url = 'https://example.oss-cn-beijing.aliyuncs.com/sound.wav';
  let job;
  let submissions = 0;
  let downloads = 0;
  t.mock.method(globalThis, 'fetch', async (address, init) => {
    if (init.method === 'POST') {
      submissions++;
      return Response.json({ output: { audio: { url } } });
    }
    assert.equal(String(address), url);
    if (++downloads === 1) return new Response('Temporary download error', { status: 503 });
    return new Response(wav(new Uint8Array(48_000)));
  });
  const args = { out: 'rain', prompt: 'Soft rain on a window.' };
  const ctx = { key: 'test-token', signal: AbortSignal.timeout(5000), checkpoint: async value => { job = value; } };
  await assert.rejects(dashscope.run('sfx', args, ctx), /could not download/);
  assert.ok(job);
  const result = await dashscope.run('sfx', args, { ...ctx, resume: job });
  assert.equal(result.receipt.dur, 1);
  assert.equal(submissions, 1);
});

test('DashScope caps each upload at five minutes and overlaps the cut', () => {
  assert.deepEqual(speechWindows(300), [{ start: 0, end: 300, from: 0, to: 300 }]);
  assert.deepEqual(speechWindows(312), [
    { start: 0, end: 285, from: 0, to: 287 },
    { start: 285, end: 312, from: 283, to: 312 },
  ]);
  assert.ok(speechWindows(1200).every(({ from, to }) => to - from < 300));
});

test('DashScope offsets word timings and keeps overlap words in only one core', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-dashscope-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const src = 'sample.mp3';
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono',
    '-t', '312', '-c:a', 'libmp3lame', '-b:a', '32k', join(dir, src)]);

  const word = (text, begin_time, end_time, punctuation = '') => ({ text, begin_time, end_time, punctuation, fixed: true });
  const result = (words, sentence_end = true) => ({ output: { text: words.map(w => w.text).join(' '),
    sentence: { sentence_id: 1, sentence_end, words } } });
  const chunks = [
    [result([word('Interim', 20, 100)], false), result([word('Before', 284620, 284950), word('After', 285210, 285580, '.')])],
    [result([word('Before', 1620, 1950), word('After', 2210, 2580, '.'), word('End', 27320, 27600, '.')])],
  ];
  const received = [];
  const server = createServer(async (req, res) => {
    const buffers = [];
    for await (const bytes of req) buffers.push(bytes);
    received.push({ path: req.url, headers: req.headers, payload: JSON.parse(Buffer.concat(buffers).toString()) });
    res.setHeader('content-type', 'text/event-stream');
    res.end(chunks.shift().map(event => `event:result\r\ndata:${JSON.stringify(event)}\r\n\r\n`).join(''));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const fetchLocal = globalThis.fetch;
  const send = t.mock.method(globalThis, 'fetch', async (address, init) => {
    const url = new URL(address);
    assert.equal(url.hostname, 'example.cn-beijing.maas.aliyuncs.com');
    assert.equal(init.redirect, 'error');
    return fetchLocal(`http://127.0.0.1:${server.address().port}${url.pathname}`, init);
  });

  const { receipt, index } = await dashscope.run('asr', { src }, {
    root: dir, key: 'example.cn-beijing.maas.aliyuncs.com:test-token', model: 'qwen-audio-3.0-asr-flash',
    read: async path => new Uint8Array(await readFile(join(dir, path))), signal: AbortSignal.timeout(20_000), say() {},
  });
  assert.equal(send.mock.callCount(), 2);
  for (const request of received) {
    assert.equal(request.path, '/api/v1/services/aigc/multimodal-generation/generation');
    assert.equal(request.headers.authorization, 'Bearer test-token');
    assert.equal(request.payload.model, 'qwen-audio-3.0-asr-flash');
    assert.match(request.payload.input.messages[0].content[0].input_audio.data, /^data:audio\/mpeg;base64,/);
  }
  assert.equal(receipt.text, 'Before After. End.');
  assert.deepEqual(index[0].words.map(w => [w.token, Math.round(w.start * 1000), Math.round(w.end * 1000)]),
    [['Before', 284620, 284950], ['After.', 285210, 285580], ['End.', 310320, 310600]]);
});

test('DashScope rejects a lookalike host before loading speech or sending the key', async () => {
  const read = () => { throw new Error('should not read or send audio'); };
  await assert.rejects(dashscope.run('asr', { src: 'sample.mp3' }, {
    key: 'example.cn-beijing.maas.aliyuncs.com.invalid:test-token', read,
  }), /DashScope HTTPS API host/);
});


test('DashScope offers the tested timestamp models with the synchronous 3.1 model first', () => {
  assert.deepEqual(dashscope.models.asr.map(model => model.id), [
    'qwen-audio-3.1-asr-flash', 'qwen-audio-3.0-asr-flash',
    'qwen-audio-3.1-asr-flash-filetrans', 'qwen-audio-3.0-asr-flash-filetrans',
  ]);
});

test('a refusal says the service\'s own reason, and an overdue bill is the account\'s balance', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-dashscope-refusal-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const src = 'short.mp3';
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono',
    '-t', '2', '-c:a', 'libmp3lame', '-b:a', '32k', join(dir, src)]);
  let answer;
  const server = createServer(async (req, res) => {
    for await (const _ of req) { /* drained */ }
    const [status, type, body] = answer;
    res.writeHead(status, { 'content-type': type }).end(body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const fetchLocal = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (address, init) =>
    fetchLocal(`http://127.0.0.1:${server.address().port}${new URL(address).pathname}`, init));
  const run = () => dashscope.run('asr', { src }, {
    root: dir, key: 'example.cn-beijing.maas.aliyuncs.com:test-token-0123', model: 'qwen-audio-3.1-asr-flash',
    read: async (path) => new Uint8Array(await readFile(join(dir, path))), signal: AbortSignal.timeout(20_000), say() {},
  });

  answer = [400, 'application/json', JSON.stringify({ code: 'Arrearage', message: 'Access denied, please make sure your account is in good standing.' })];
  await assert.rejects(run(), (e) => e.code === 'balance' && /Alibaba/.test(e.message));

  answer = [400, 'application/json', JSON.stringify({ code: 'InvalidParameter', message: 'The audio format is not supported.' })];
  await assert.rejects(run(), /Alibaba answered 400: .*The audio format is not supported/);

  answer = [200, 'text/event-stream', `data:${JSON.stringify({ code: 'DataInspectionFailed', message: 'Input data may contain inappropriate content.' })}\n\n`];
  await assert.rejects(run(), /Alibaba could not transcribe it: Input data may contain inappropriate content/);

  answer = [200, 'text/event-stream', `data:${JSON.stringify({ code: 'Arrearage', message: 'Access denied.' })}\n\n`];
  await assert.rejects(run(), (e) => e.code === 'balance');
});

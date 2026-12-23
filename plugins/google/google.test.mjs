import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { steadily, takenJob } from 'openfilm/service';
import google, { polling } from './google.mjs';

const KEY = 'AIza-test-0123456789';
/** A fake Gemini API on 127.0.0.1: `reply` answers each request; `seen` keeps them. */
let server, base;
let reply = () => [404, {}];
const seen = [];

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers, body: Buffer.concat(chunks) };
    seen.push(call);
    const [status, body, headers = {}] = await reply(call);
    if (Buffer.isBuffer(body)) res.writeHead(status, { 'content-type': 'video/mp4', ...headers }).end(body);
    else res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.OPENFILM_GOOGLE_URL = base;
  polling.ms = 5;
  steadily.first = 5;
  takenJob.patience = 30;
});
after(() => server.close());

const ctx = (files = {}, signal = new AbortController().signal) => ({ key: KEY, root: '/project', signal, say: () => {}, read: async (p) => files[p] });
const inline = (mimeType, data) => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType, data: Buffer.from(data).toString('base64') } }] } }] });

test('voice-over: the raw PCM wrapped as a WAV, its length from the samples', async () => {
  reply = () => [200, inline('audio/L16;codec=pcm;rate=24000', Buffer.alloc(48000))];
  const result = await google.run('tts', { out: 'line', text: 'Hello.', voice: 'Kore' }, ctx());
  const call = seen.at(-1);
  assert.equal(call.url.pathname, '/v1beta/models/gemini-3.8-flash-tts:generateContent');
  assert.equal(call.headers['x-goog-api-key'], KEY);
  assert.deepEqual(JSON.parse(call.body).generationConfig, { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } });
  assert.equal(result.files[0].path, 'assets/audio/vo/line.wav');
  assert.equal(Buffer.from(result.files[0].bytes).toString('ascii', 0, 4), 'RIFF');
  assert.equal(result.index[0].dur, 1);
});

test('transcription: speech is uploaded, word timestamps returned, and the temporary file deleted', async () => {
  reply = (call) => {
    if (call.url.pathname === '/upload/v1beta/files') {
      return [200, {}, { 'x-goog-upload-url': `${base}/upload/session-1` }];
    }
    if (call.url.pathname === '/upload/session-1') {
      assert.equal(call.headers['x-goog-upload-command'], 'upload, finalize');
      assert.equal(call.headers['content-type'], 'audio/mpeg');
      return [200, { file: { name: 'files/audio-1', uri: `${base}/v1beta/files/audio-1`, mimeType: 'audio/mpeg' } }];
    }
    if (call.url.pathname === '/v1beta/interactions') {
      return [200, { status: 'completed', steps: [{ type: 'model_output', content: [{
        type: 'text', text: 'Hello world.', annotations: [
          { type: 'word_info', text: 'Hello', start_offset: '0.100s', end_offset: '0.450s' },
          { type: 'word_info', text: 'world.', start_offset: '0.500s', end_offset: '0.850s' },
        ],
      }] }] }];
    }
    if (call.method === 'DELETE' && call.url.pathname === '/v1beta/files/audio-1') return [200, {}];
    return [404, {}];
  };
  const mp3 = new Uint8Array(Buffer.from('ID3 speech bytes'));
  const result = await google.run('asr', { src: 'assets/interview.mp3' }, ctx({ 'assets/interview.mp3': mp3 }));
  const interaction = seen.findLast((call) => call.url.pathname === '/v1beta/interactions');
  const sent = JSON.parse(interaction.body);
  assert.equal(sent.model, 'gemini-3.5-transcribe');
  assert.deepEqual(sent.generation_config.transcription_config.mode, { type: 'verbatim', timestamp_granularities: ['word'] });
  assert.deepEqual(result.index, [{ src: 'assets/interview.mp3', text: 'Hello world.', words: [
    { token: 'Hello', start: 0.1, end: 0.45 }, { token: 'world.', start: 0.5, end: 0.85 },
  ], transcribed: true }]);
  assert.ok(seen.some((call) => call.method === 'DELETE' && call.url.pathname === '/v1beta/files/audio-1'));
});

test('a picture: the ratio and size asked, the extension from what came back, transparency noted', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x02, 0xd0, 0x05, 0x00, 3, 0, 0, 0, 0]);
  reply = () => [200, inline('image/jpeg', jpeg)];
  const result = await google.run('image', { out: 'hero', prompt: 'a key', ratio: '16:9', quality: 'high', transparent: true }, ctx());
  assert.deepEqual(JSON.parse(seen.at(-1).body).generationConfig, { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9', imageSize: '2K' } });
  assert.equal(result.files[0].path, 'assets/image/hero.jpg');
  assert.equal(result.index[0].w, 1280);
  assert.match(result.receipt.notes[0], /--transparent/);
  assert.equal(seen.at(-1).url.pathname, '/v1beta/models/gemini-nano-banana-3:generateContent');
  /* the drafts it sends while it thinks are not the picture it made */
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
  const part = (data, thought) => ({ ...(thought ? { thought: true } : {}), inlineData: { mimeType: 'image/png', data: Buffer.from(data).toString('base64') } });
  reply = () => [200, { candidates: [{ content: { parts: [part('draft 1', true), part('draft 2', true), part(png)] } }] }];
  const made = await google.run('image', { out: 'final', prompt: 'a key' }, ctx());
  assert.deepEqual(Buffer.from(made.files[0].bytes), png);
  reply = () => [200, { promptFeedback: { blockReason: 'SAFETY' } }];
  await assert.rejects(google.run('image', { out: 'x', prompt: 'y' }, ctx()), /no image \(SAFETY\)/);
});

test('a picture from reference pictures: each sent inline after the prompt, as many as the model takes', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
  reply = () => [200, inline('image/png', png)];
  const files = { 'assets/image/duck.png': Buffer.from('duck'), 'assets/image/cup.jpg': Buffer.from('cup'), 'assets/image/sun.webp': Buffer.from('sun') };
  await google.run('image', { out: 'x', prompt: 'the three together', ref: Object.keys(files) }, ctx(files));
  const parts = JSON.parse(seen.at(-1).body).contents[0].parts;
  assert.deepEqual(parts[0], { text: 'the three together' });
  assert.deepEqual(parts.slice(1).map((p) => p.inline_data.mime_type), ['image/png', 'image/jpeg', 'image/webp']);
  assert.deepEqual(parts.slice(1).map((p) => Buffer.from(p.inline_data.data, 'base64').toString()), ['duck', 'cup', 'sun']);

  /* the canvas offers as many as each model takes */
  assert.deepEqual(google.models.image.map((m) => [m.id, m.spec.refs]), [['gemini-nano-banana-3', 14], ['gemini-3-pro-image', 14], ['gemini-3.1-flash-lite-image', 1]]);
  const many = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`assets/image/r${i}.png`, Buffer.from('r')]));
  await assert.rejects(google.run('image', { out: 'x', prompt: 'y', ref: Object.keys(many) }, ctx(many)), /at most 14 pictures/);
  await assert.rejects(google.run('image', { out: 'x', prompt: 'y', ref: Object.keys(files) }, { ...ctx(files), model: 'gemini-3.1-flash-lite-image' }), /Flash-Lite Image is made from at most 1 picture\./);

  /* a picture from the prompt alone sends the prompt alone */
  await google.run('image', { out: 'x', prompt: 'y' }, ctx());
  assert.deepEqual(JSON.parse(seen.at(-1).body).contents[0].parts, [{ text: 'y' }]);
});

test('a video: asked through the Interactions API, its file asked after until ready, downloaded with the key', async () => {
  let asks = 0;
  reply = (call) => {
    if (call.url.pathname === '/v1beta/interactions') return [200, { id: 'v1_a', status: 'completed', steps: [
      { type: 'user_input', content: [{ type: 'text', text: 'a slow push in' }] },
      { type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', uri: `${base}/v1beta/files/clip1:download?alt=media` }] },
    ] }];
    if (call.url.pathname === '/v1beta/files/clip1') { asks += 1; return [200, { name: 'files/clip1', state: asks < 3 ? 'PROCESSING' : 'ACTIVE' }]; }
    if (call.url.pathname === '/v1beta/files/clip1:download') return [call.headers['x-goog-api-key'] === KEY ? 200 : 403, Buffer.from('mp4 bytes')];
    return [404, {}];
  };
  const first = Buffer.alloc(33);
  first.writeUInt32BE(0x89504e47, 0);
  first.writeUInt32BE(720, 16);
  first.writeUInt32BE(1280, 20);
  const result = await google.run('video', { out: 'shot', prompt: 'a slow push in', duration: 5, 'first-frame': 'assets/image/first.png' }, ctx({ 'assets/image/first.png': new Uint8Array(first) }));
  const sent = JSON.parse(seen.findLast((c) => c.url.pathname === '/v1beta/interactions').body);
  assert.equal(sent.model, 'gemini-omni-1.2-flash');
  assert.equal(sent.background, true);
  assert.deepEqual(sent.input.map((/** @type {any} */ p) => p.type), ['image', 'text']);
  assert.equal(sent.input[0].mime_type, 'image/png');
  assert.equal(sent.input[1].text, 'a slow push in');
  /* a tall first frame makes a tall clip, of the length asked; a single frame is the clip's first */
  assert.deepEqual(sent.response_format, { type: 'video', delivery: 'uri', aspect_ratio: '9:16', resolution: '720p', duration: '5s' });
  assert.deepEqual(sent.generation_config, { video_config: { task: 'image_to_video' } });
  assert.equal(asks, 3);
  assert.equal(result.files[0].path, 'assets/video/shot.mp4');
  assert.equal(Buffer.from(result.files[0].bytes).toString(), 'mp4 bytes');
  assert.deepEqual({ ...result.index[0], from: undefined }, { src: 'assets/video/shot.mp4', kind: 'video', w: 720, h: 1280, dur: 5, hasAudio: true, from: undefined });
  assert.equal(result.receipt.notes, undefined);
});

test('a video\'s lengths, sizes and pictures: 3 to 15 s, 10 between two frames; 6 reference pictures; a clip sent inline', async () => {
  reply = () => [200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: Buffer.from('inline mp4').toString('base64') }] }] }];
  const png = new Uint8Array(Buffer.from('89504e470d0a1a0a', 'hex'));
  const pictures = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => [`assets/image/${n}.png`, png]));
  const long = await google.run('video', { out: 'x', prompt: 'y', duration: 20, resolution: '4K', 'aspect-ratio': '1:1' }, ctx());
  let sent = JSON.parse(seen.at(-1).body);
  assert.equal(sent.input, 'y');
  assert.deepEqual(sent.response_format, { type: 'video', delivery: 'uri', aspect_ratio: '16:9', resolution: '4k', duration: '15s' });
  assert.equal(sent.generation_config, undefined);
  assert.equal(Buffer.from(long.files[0].bytes).toString(), 'inline mp4');
  assert.deepEqual([long.index[0].w, long.index[0].h, long.index[0].dur], [3840, 2160, 15]);
  assert.match(long.receipt.notes.join('\n'), /3 to 15 second clips: 15 s/);
  assert.match(long.receipt.notes.join('\n'), /16:9 or 9:16 clips: 16:9/);

  const between = await google.run('video', { out: 'x', prompt: 'y', duration: 12, 'first-frame': 'assets/image/a.png', 'last-frame': 'assets/image/b.png', 'input-reference': ['assets/image/c.png'] }, ctx(pictures));
  sent = JSON.parse(seen.at(-1).body);
  assert.deepEqual(sent.input.map((/** @type {any} */ p) => p.type), ['image', 'image', 'text']);
  assert.equal(sent.response_format.duration, '10s');
  assert.equal(sent.generation_config, undefined, 'two frames are read as a start and an end');
  assert.match(between.receipt.notes.join('\n'), /frames were used/);
  assert.match(between.receipt.notes.join('\n'), /3 to 10 second clips between two frames/);

  const refs = await google.run('video', { out: 'x', prompt: 'y', resolution: '1080p', 'input-reference': Object.keys(pictures) }, ctx(pictures));
  sent = JSON.parse(seen.at(-1).body);
  assert.equal(sent.input.filter((/** @type {any} */ p) => p.type === 'image').length, 6);
  assert.deepEqual(sent.generation_config, { video_config: { task: 'reference_to_video' } });
  assert.equal(sent.response_format.resolution, '1080p');
  assert.deepEqual(refs.index[0].from.refs, Object.keys(pictures).slice(0, 6));
  assert.match(refs.receipt.notes[0], /6 reference pictures/);

  await assert.rejects(google.run('video', { out: 'x', prompt: 'y', 'last-frame': 'assets/image/b.png' }, ctx(pictures)), /--first-frame too/);
});

test('a video that is not made says why; a file that fails says so; a cancelled run stops asking', async () => {
  reply = () => [200, { status: 'failed', steps: [] }];
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, ctx()), /Gemini Omni could not make the clip \(failed\)/);
  reply = () => [200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'I can not make that.' }] }] }];
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, ctx()), /Gemini Omni made no clip: I can not make that\./);
  reply = () => [400, { error: { message: 'prompt was blocked' } }];
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, ctx()), /400: prompt was blocked/);
  const made = { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', uri: `${base}/v1beta/files/clip2:download?alt=media` }] }] };
  reply = (call) => [200, call.url.pathname === '/v1beta/interactions' ? made : { state: 'FAILED', error: { message: 'encoding failed' } }];
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, ctx()), /could not finish the clip: encoding failed/);
  let asks = 0;
  reply = (call) => { if (call.url.pathname !== '/v1beta/interactions') asks += 1; return [200, call.url.pathname === '/v1beta/interactions' ? made : { state: 'PROCESSING' }]; };
  const stop = new AbortController();
  const run = google.run('video', { out: 'x', prompt: 'y' }, ctx({}, stop.signal));
  await new Promise((done) => setTimeout(done, 40));
  stop.abort();
  await assert.rejects(run);
  /* a poll sent just before the stop may still arrive; none may start after it */
  await new Promise((done) => setTimeout(done, 20));
  const after = asks;
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(asks, after);
});

test('a video run in the background: asked after until done, then deleted; one that fails says why; a stopped run cancels it', async () => {
  const at = '/v1beta/interactions/v1_bg';
  const isStart = (call) => call.method === 'POST' && call.url.pathname === '/v1beta/interactions';
  let asks = 0, deleted = 0;
  reply = (call) => {
    if (isStart(call)) return [200, { id: 'v1_bg', status: 'in_progress' }];
    if (call.url.pathname !== at) return [404, {}];
    if (call.method === 'DELETE') { deleted += 1; return [200, {}]; }
    asks += 1;
    return [200, asks < 3 ? { id: 'v1_bg', status: 'in_progress' }
      : { id: 'v1_bg', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', data: Buffer.from('inline mp4').toString('base64') }] }] }];
  };
  const result = await google.run('video', { out: 'x', prompt: 'y' }, ctx());
  assert.equal(Buffer.from(result.files[0].bytes).toString(), 'inline mp4');
  assert.equal(asks, 3);
  assert.equal(deleted, 1, 'the finished interaction is deleted');
  assert.equal(seen.findLast((c) => c.method === 'DELETE').headers['x-goog-api-key'], KEY);

  deleted = 0;
  reply = (call) => {
    if (isStart(call)) return [200, { id: 'v1_bg', status: 'in_progress' }];
    if (call.method === 'DELETE') { deleted += 1; return [200, {}]; }
    return [200, { id: 'v1_bg', status: 'failed', error: { message: 'prompt was blocked' } }];
  };
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, ctx()), /could not make the clip: prompt was blocked/);
  assert.equal(deleted, 1, 'a failed interaction is deleted too');

  /* a poll that fails leaves a clip that may still be being made, and paid for, alone */
  deleted = 0;
  reply = (call) => {
    if (isStart(call)) return [200, { id: 'v1_bg', status: 'in_progress' }];
    if (call.method === 'DELETE') { deleted += 1; return [200, {}]; }
    return [503, { error: { message: 'unavailable' } }];
  };
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, ctx()), /503/);
  assert.equal(deleted, 0, 'an interaction not yet at a final status is not deleted');

  reply = () => [200, { id: '../files/x', status: 'in_progress' }];
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, ctx()), /did not start the video/);

  asks = 0;
  reply = (call) => {
    if (isStart(call)) return [200, { id: 'v1_bg', status: 'in_progress' }];
    if (call.method === 'DELETE') return [200, {}];
    asks += 1;
    return [200, { id: 'v1_bg' }];
  };
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, ctx()), /Gemini Omni made no clip\./);
  assert.equal(asks, 1, 'an answer with no status is not asked after again');

  asks = 0;
  let cancelled = 0;
  reply = (call) => {
    if (isStart(call)) return [200, { id: 'v1_bg', status: 'in_progress' }];
    if (call.url.pathname === `${at}/cancel`) { cancelled += 1; return [200, {}]; }
    asks += 1;
    return [200, { id: 'v1_bg', status: 'in_progress' }];
  };
  const stop = new AbortController();
  const run = google.run('video', { out: 'x', prompt: 'y' }, ctx({}, stop.signal));
  await new Promise((done) => setTimeout(done, 40));
  stop.abort();
  await assert.rejects(run);
  await new Promise((done) => setTimeout(done, 20));
  const after = asks;
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(asks, after, 'no polls after the stop');
  assert.equal(cancelled, 1);
  assert.equal(seen.findLast((c) => c.url.pathname === `${at}/cancel`).headers['x-goog-api-key'], KEY);
});

test('a video kept with its run: kept as Google takes it; started again, the same one asked after and none started; stopped, left running', async () => {
  const at = '/v1beta/interactions/v1_kept';
  const done = { id: 'v1_kept', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', data: Buffer.from('kept mp4').toString('base64') }] }] };
  let starts = 0, asks = 0, deleted = 0, cancelled = 0;
  const fake = (finished) => (call) => {
    if (call.method === 'POST' && call.url.pathname === '/v1beta/interactions') { starts += 1; return [200, { id: 'v1_kept', status: 'in_progress' }]; }
    if (call.url.pathname === `${at}/cancel`) { cancelled += 1; return [200, {}]; }
    if (call.url.pathname !== at) return [404, {}];
    if (call.method === 'DELETE') { deleted += 1; return [200, {}]; }
    asks += 1;
    return [200, finished(asks) ? done : { id: 'v1_kept', status: 'in_progress' }];
  };
  const kept = [];
  const keeping = (signal) => ({ ...ctx({}, signal), checkpoint: async (job) => { kept.push(job); } });

  reply = fake((n) => n >= 2);
  const made = await google.run('video', { out: 'x', prompt: 'y' }, keeping());
  assert.equal(Buffer.from(made.files[0].bytes).toString(), 'kept mp4');
  assert.deepEqual(kept, [{ id: 'v1_kept' }], 'only the id is kept, as soon as Google took it');

  /* started again after a restart: the kept one is asked after at once, nothing is started or paid again */
  starts = 0; asks = 0; deleted = 0;
  reply = fake(() => true);
  const resumed = await google.run('video', { out: 'x', prompt: 'y' }, { ...keeping(), resume: { id: 'v1_kept' } });
  assert.equal(Buffer.from(resumed.files[0].bytes).toString(), 'kept mp4');
  assert.equal(starts, 0, 'no second interaction');
  assert.equal(asks, 1, 'asked at once, not after a wait');
  assert.equal(deleted, 0, 'kept at Google until the clip is saved in the project');
  await resumed.complete();
  assert.equal(deleted, 1, 'deleted once it is saved');

  /* its file could not be fetched: still there to be collected */
  asks = 0; deleted = 0;
  const lost = { ...done, steps: [{ type: 'model_output', content: [{ type: 'video', uri: `${base}/v1beta/files/lost:download?alt=media` }] }] };
  reply = (call) => call.url.pathname === at && call.method === 'GET' ? [200, lost] : fake(() => true)(call);
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, { ...keeping(), resume: { id: 'v1_kept' } }));
  assert.equal(deleted, 0);

  /* one that failed, or made no clip, is over: said so, and deleted at once */
  for (const end of [{ status: 'failed', error: { message: 'blocked' } }, { status: 'completed', steps: [] }]) {
    deleted = 0;
    reply = (call) => call.url.pathname === at && call.method === 'GET' ? [200, { id: 'v1_kept', ...end }] : fake(() => true)(call);
    await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, { ...keeping(), resume: { id: 'v1_kept' } }), (e) => e.rejected === true);
    assert.equal(deleted, 1);
  }

  /* stopped: a kept one goes on being made, to be collected; it is neither cancelled nor deleted */
  starts = 0; asks = 0; deleted = 0;
  reply = fake(() => false);
  const stop = new AbortController();
  const run = google.run('video', { out: 'x', prompt: 'y' }, keeping(stop.signal));
  await new Promise((wait) => setTimeout(wait, 40));
  stop.abort();
  await assert.rejects(run);
  await new Promise((wait) => setTimeout(wait, 40));
  assert.equal(cancelled, 0, 'a kept interaction is not cancelled');
  assert.equal(deleted, 0);

  /* what was kept is checked before it goes into an address */
  const before = seen.length;
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, { ...keeping(), resume: { id: '../files/x' } }), /can't be asked after/);
  assert.equal(seen.length, before, 'nothing asked');
});

test('translation: JSON asked for, the lines back in order', async () => {
  reply = () => [200, { candidates: [{ content: { parts: [{ text: '{"lines": ["Bonjour.", "Au revoir."]}' }] } }] }];
  const result = await google.run('translate', { lines: ['Hello.', 'Goodbye.'], language: 'fr' }, ctx());
  const sent = JSON.parse(seen.at(-1).body);
  assert.equal(seen.at(-1).url.pathname, '/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(sent.generationConfig.responseMimeType, 'application/json');
  assert.match(sent.systemInstruction.parts[0].text, /exactly 2 strings/);
  assert.deepEqual(result.receipt.lines, ['Bonjour.', 'Au revoir.']);
});

test('a video\'s address elsewhere is not downloaded with the key', async () => {
  const elsewhere = base.replace('127.0.0.1', 'localhost');
  let keyed = 0;
  reply = (call) => {
    if (call.headers.host.startsWith('localhost') && call.headers['x-goog-api-key']) keyed += 1;
    if (call.url.pathname === '/v1beta/interactions') return [200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', uri: `${elsewhere}/v1beta/files/clip.mp4:download` }] }] }];
    return [200, Buffer.from('mp4 bytes')];
  };
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y' }, ctx()), /not its own; your key was not sent there/);
  assert.equal(keyed, 0);
});

/** A minimal MP4: a movie header of this length and one track of this picture size. */
function mp4(seconds, w, h) {
  const box = (type, ...parts) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length); head.write(type, 4, 'ascii'); return Buffer.concat([head, body]); };
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(Math.round(seconds * 1000), 16);
  const tkhd = Buffer.alloc(84);
  tkhd.writeUInt32BE(w * 65536, 76);
  tkhd.writeUInt32BE(h * 65536, 80);
  return Buffer.concat([box('ftyp', Buffer.from('isom')), box('moov', box('mvhd', mvhd), box('trak', box('tkhd', tkhd)))]);
}

test('a video from a clip: uploaded, asked after until ready, edited or continued as the prompt says, the upload deleted', async () => {
  let asks = 0;
  reply = (call) => {
    if (call.url.pathname === '/upload/v1beta/files') return [200, {}, { 'x-goog-upload-url': `${base}/upload/session-2` }];
    if (call.url.pathname === '/upload/session-2') {
      assert.equal(call.headers['content-type'], 'video/mp4');
      return [200, { file: { name: 'files/clip-1', uri: `${base}/v1beta/files/clip-1`, mimeType: 'video/mp4' } }];
    }
    if (call.url.pathname === '/v1beta/files/clip-1' && call.method === 'GET') { asks += 1; return [200, { state: asks < 2 ? 'PROCESSING' : 'ACTIVE' }]; }
    if (call.url.pathname === '/v1beta/files/clip-1' && call.method === 'DELETE') return [200, {}];
    if (call.url.pathname === '/v1beta/interactions') {
      return [200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: mp4(6.5, 720, 1280).toString('base64') }] }] }];
    }
    return [404, {}];
  };
  /* a real 4 s clip in a project, so its length can be told */
  const root = mkdtempSync(join(tmpdir(), 'omni-clip-'));
  mkdirSync(join(root, 'assets/video'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=64x64:d=4', '-pix_fmt', 'yuv420p', join(root, 'assets/video/take.mp4')]);
  const files = { 'assets/video/take.mp4': new Uint8Array(readFileSync(join(root, 'assets/video/take.mp4'))), 'assets/image/a.png': new Uint8Array(Buffer.from('89504e470d0a1a0a', 'hex')) };
  const inProject = { ...ctx(files), root };
  const result = await google.run('video', { out: 'take-2', prompt: 'make the cup red', video: 'assets/video/take.mp4', 'first-frame': 'assets/image/a.png', 'input-reference': ['assets/image/a.png'] }, inProject);
  const sent = JSON.parse(seen.findLast((c) => c.url.pathname === '/v1beta/interactions').body);
  assert.deepEqual(sent.input.map((/** @type {any} */ p) => p.type), ['video', 'image', 'text']);
  assert.deepEqual(sent.input[0], { type: 'video', uri: `${base}/v1beta/files/clip-1`, mime_type: 'video/mp4' });
  /* the clip keeps its shape, none asked; its own length is said; the prompt says edit or continue */
  assert.deepEqual(sent.response_format, { type: 'video', delivery: 'uri', resolution: '720p', duration: '4s' });
  assert.equal(sent.generation_config, undefined);
  assert.equal(asks, 2);
  assert.ok(seen.some((c) => c.method === 'DELETE' && c.url.pathname === '/v1beta/files/clip-1'));
  /* its length and size as the made file says */
  assert.deepEqual({ ...result.index[0], from: undefined }, { src: 'assets/video/take-2.mp4', kind: 'video', w: 720, h: 1280, dur: 6.5, hasAudio: true, from: undefined });
  assert.equal(result.index[0].from.clip, 'assets/video/take.mp4');
  assert.match(result.receipt.notes.join('\n'), /--first-frame: Gemini Omni makes it from the clip/);

  const more = await google.run('video', { out: 'more', prompt: 'continue the scene', video: 'assets/video/take.mp4', duration: 6, 'aspect-ratio': '9:16' }, inProject);
  assert.deepEqual(JSON.parse(seen.findLast((c) => c.url.pathname === '/v1beta/interactions').body).response_format,
    { type: 'video', delivery: 'uri', aspect_ratio: '9:16', resolution: '720p', duration: '6s' });
  assert.equal(more.receipt.notes, undefined);
  /* a clip whose length cannot be told: none said, unless asked */
  await google.run('video', { out: 'x', prompt: 'y', video: 'assets/video/take.mp4' }, ctx(files));
  assert.equal(JSON.parse(seen.findLast((c) => c.url.pathname === '/v1beta/interactions').body).response_format.duration, undefined);
  rmSync(root, { recursive: true, force: true });
});

test('a clip Gemini cannot take says so and its upload is deleted', async () => {
  let deleted = 0;
  reply = (call) => {
    if (call.url.pathname === '/upload/v1beta/files') return [200, {}, { 'x-goog-upload-url': `${base}/upload/session-3` }];
    if (call.url.pathname === '/upload/session-3') return [200, { file: { name: 'files/clip-2', uri: `${base}/v1beta/files/clip-2`, mimeType: 'video/mp4' } }];
    if (call.method === 'DELETE') { deleted += 1; return [200, {}]; }
    if (call.url.pathname === '/v1beta/files/clip-2') return [200, { state: 'FAILED', error: { message: 'unreadable video' } }];
    return [404, {}];
  };
  await assert.rejects(google.run('video', { out: 'x', prompt: 'y', video: 'assets/video/take.mp4' }, ctx({ 'assets/video/take.mp4': new Uint8Array([1]) })), /could not take the clip: unreadable video/);
  assert.equal(deleted, 1);
  assert.ok(!seen.some((c) => c.url.pathname === '/v1beta/interactions' && JSON.parse(c.body).input?.[0]?.uri?.endsWith('clip-2')));
});

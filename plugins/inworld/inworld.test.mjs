import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import inworld, { failure, parts, polling, renewResult, videoModelSpec } from './inworld.mjs';
import { createHash } from 'node:crypto';
import { sampleVoiceName, wav } from 'openfilm/service';

const KEY = 'inworld_test_0123456789';
/** A fake Inworld on 127.0.0.1: `reply` answers each request; `seen` keeps them. */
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
    res.writeHead(status, { 'content-type': type }).end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  process.env.OPENFILM_INWORLD_URL = `http://127.0.0.1:${server.address().port}`;
  polling.ms = 5;
});
after(() => server.close());

const ctx = (model) => ({ key: KEY, model, root: '/project', signal: new AbortController().signal, say: () => {}, read: async () => new Uint8Array() });
/* one second of 128 kbps MP3 */
const SECOND = Buffer.alloc(16000, 1).toString('base64');

test('voice-over: the key as Inworld gives it, word times with punctuation kept on its word, the length from the MP3', async () => {
  reply = () => [200, {
    audioContent: SECOND,
    timestampInfo: { wordAlignment: { words: ['', 'Hello', ', ', 'world', '.'], wordStartTimeSeconds: [0, 0.1, 0.4, 0.5, 0.9], wordEndTimeSeconds: [0, 0.4, 0.5, 0.9, 0.95] } },
  }];
  const result = await inworld.run('tts', { out: 'intro', text: 'Hello, world.', voice: 'Ashley' }, ctx());
  const call = seen.at(-1);
  assert.equal(call.url.pathname, '/tts/v1/voice');
  assert.equal(call.headers.authorization, `Basic ${KEY}`);
  assert.deepEqual(JSON.parse(call.body), { text: 'Hello, world.', voiceId: 'Ashley', modelId: 'inworld-tts-2', audioConfig: { audioEncoding: 'MP3', bitRate: 128000 }, timestampType: 'WORD' });
  assert.equal(result.files[0].path, 'assets/audio/vo/intro.mp3');
  const [row] = result.index;
  assert.equal(row.dur, 1);
  assert.deepEqual(row.words, [{ token: 'Hello,', start: 0.1, end: 0.5 }, { token: 'world.', start: 0.5, end: 0.95 }]);
  assert.equal(result.receipt.model, 'inworld-tts-2');
  assert.equal(result.cost.note, 'billed by Inworld to your key');
});

test('voice-over: the chosen model; a line longer than one request is said in parts, its words moved along', async () => {
  const sentence = `${'word '.repeat(150).trim()}.`;
  const said = `${sentence} ${sentence} ${sentence}`;
  reply = (call) => {
    const text = JSON.parse(call.body).text;
    return [200, { audioContent: SECOND, timestampInfo: { wordAlignment: { words: text.split(' '), wordStartTimeSeconds: text.split(' ').map((_, i) => i * 0.001), wordEndTimeSeconds: text.split(' ').map((_, i) => i * 0.001 + 0.001) } } }];
  };
  const from = seen.length;
  const result = await inworld.run('tts', { out: 'long', text: said, voice: 'Dennis' }, ctx('inworld-tts-2-flash'));
  const calls = seen.slice(from);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => JSON.parse(c.body).text.length <= 2000 && JSON.parse(c.body).modelId === 'inworld-tts-2-flash'));
  const [row] = result.index;
  assert.equal(row.dur, 2);
  assert.equal(row.words.length, 450);
  assert.equal(row.words.find((w, i) => i > 0 && w.start >= 1)?.start, 1, 'the second part starts after the first');
});

test('parts: at a sentence\'s end, else at a space, else anywhere', () => {
  assert.deepEqual(parts('One. Two three.', 10), ['One.', 'Two three.']);
  assert.deepEqual(parts('aaaa bbbb cccc', 10), ['aaaa bbbb', 'cccc']);
  assert.deepEqual(parts('abcdefghijkl', 5), ['abcde', 'fghij', 'kl']);
  assert.deepEqual(parts('第一句。第二句。', 5), ['第一句。', '第二句。']);
});

test('voices: the prompt searches names, descriptions and tags; language and gender narrow', async () => {
  reply = () => [200, { voices: [
    { voiceId: 'Ashley', displayName: 'Ashley', languageCode: 'en-US', gender: 'female', description: 'A warm, natural voice', tags: ['calm'] },
    { voiceId: 'Dennis', displayName: 'Dennis', languageCode: 'en-US', gender: 'male', description: 'Middle-aged man', tags: ['energetic'] },
    { voiceId: 'Yichen', displayName: 'Yichen', languageCode: 'zh-CN', gender: 'male', description: 'Calm young man', tags: [] },
  ] }];
  const calm = await inworld.run('voice', { prompt: 'calm' }, ctx());
  assert.equal(seen.at(-1).url.pathname, '/voices/v1/voices');
  assert.deepEqual(calm.receipt.voices.map((v) => v.voiceId), ['Ashley', 'Yichen']);
  assert.deepEqual(calm.receipt.voices[0], { voiceId: 'Ashley', name: 'Ashley', language: 'en-US', gender: 'f', description: 'A warm, natural voice' });
  const men = await inworld.run('voice', { language: 'en', gender: 'male' }, ctx());
  assert.deepEqual(men.receipt.voices.map((v) => v.voiceId), ['Dennis']);
  const none = await inworld.run('voice', { prompt: 'pirate' }, ctx());
  assert.equal(none.receipt.voices.length, 3);
  assert.match(none.receipt.notes[0], /no voice matched "pirate"/);
});

test('voices: a recording\'s clone (someone\'s voice on a workspace that speaks for many) is never listed', async () => {
  reply = () => [200, { voices: [
    { voiceId: 'ws__clone1', displayName: 'openfilm-25664c6b6f51b45ed33bc3118297e821', description: 'OpenFilm voice sample', source: 'IVC' },
    { voiceId: 'Ashley', displayName: 'Ashley', languageCode: 'en-US', gender: 'female', description: 'A warm, natural voice', tags: [] },
  ] }];
  assert.deepEqual((await inworld.run('voice', {}, ctx())).receipt.voices.map((v) => v.voiceId), ['Ashley']);
  assert.deepEqual((await inworld.run('voice', { prompt: 'openfilm' }, ctx())).receipt.voices.map((v) => v.voiceId), ['Ashley']);
});

test('an account out of credit says so, as every provider does', async () => {
  reply = () => [402, { code: 9, message: 'Insufficient credits' }];
  await assert.rejects(inworld.run('tts', { out: 'x', text: 'Hi.', voice: 'Ashley' }, ctx()), (e) => e.code === 'balance');
});

test('a voice from a recording: cloned once at Inworld under a name made from it and whose it is, then found again and kept; a full account makes room from the clone used longest ago', async () => {
  const sample = (fill) => { const pcm = new Uint8Array(48000 * 40).fill(fill); return wav(pcm, 24000); };
  const voices = [];
  const now = Date.now();
  voices.push({ voiceId: 'ws__old', displayName: 'openfilm-old', description: `OpenFilm voice sample, made ${new Date(now - 8 * 86_400_000).toISOString()}`, source: 'IVC' });
  voices.push({ voiceId: 'ws__mine', displayName: 'My narrator', description: '', source: 'IVC' });
  let full = false;
  reply = (call) => {
    if (call.url.pathname === '/voices/v1/voices' && call.method === 'GET') return [200, { voices }];
    if (call.url.pathname === '/voices/v1/voices:clone') {
      if (full) { full = false; return [400, { code: 3, message: "You have exceeded your plan's maximum number of custom voices (2). Please upgrade to unlock more." }]; }
      const body = JSON.parse(call.body);
      const voice = { voiceId: `ws__${voices.length}`, displayName: body.displayName, description: body.description, source: 'IVC' };
      voices.push(voice);
      return [200, { voice }];
    }
    if (call.method === 'DELETE') { voices.splice(voices.findIndex((v) => call.url.pathname.endsWith(encodeURIComponent(v.voiceId))), 1); return [200, {}]; }
    if (call.url.pathname === '/tts/v1/voice') return [200, { audioContent: SECOND }];
    return [404, {}];
  };
  const run = (bytes, scope) => inworld.run('tts', { out: 'line', text: 'Hello.', voice: 'my:narrator', 'voice-sample': 'voice-sample.wav' },
    { ...ctx(), scope, read: async (path) => { assert.equal(path, 'voice-sample.wav'); return bytes; } });
  const from = seen.length;
  const first = await run(sample(1), 'person-a');
  const clone = seen.slice(from).find((c) => c.url.pathname === '/voices/v1/voices:clone');
  const sent = JSON.parse(clone.body);
  assert.match(sent.displayName, /^openfilm-[0-9a-f]{32}$/);
  assert.match(sent.description, /^OpenFilm voice sample, made \d{4}-/);
  assert.equal(Buffer.from(sent.voiceSamples[0].audioData, 'base64').length, 44 + 30 * 48000, 'Inworld gets the first 30 s');
  assert.ok(!seen.slice(from).some((c) => c.method === 'DELETE'), 'clones are kept while there is room, however old');
  assert.match(sent.displayName, new RegExp(`^${sampleVoiceName('person-a', createHash('sha256').update(sample(1)).digest('hex'))}$`), 'the name the service finds it by to delete it');
  const spoken = JSON.parse(seen.slice(from).find((c) => c.url.pathname === '/tts/v1/voice').body);
  assert.equal(spoken.voiceId, voices.at(-1).voiceId);
  assert.equal(first.index[0].voice, 'my:narrator', 'the run names the voice as it was asked for');
  assert.ok(!JSON.stringify(first).includes(voices.at(-1).voiceId));

  const again = seen.length;
  await run(sample(1), 'person-a');
  assert.ok(!seen.slice(again).some((c) => c.url.pathname === '/voices/v1/voices:clone'), 'the same recording is cloned once');

  const other = seen.length;
  await run(sample(1), 'person-b');
  const second = JSON.parse(seen.slice(other).find((c) => c.url.pathname === '/voices/v1/voices:clone').body);
  assert.notEqual(second.displayName, sent.displayName, 'another person\'s run is kept apart');

  /* the account is full: the clone used longest ago (here the week-old one) gives way, the person's own voices never;
     clones spoken in the last ten minutes are never taken */
  full = true;
  const room = seen.length;
  await run(sample(2), 'person-a');
  const made = seen.slice(room);
  assert.equal(made.filter((c) => c.url.pathname === '/voices/v1/voices:clone').length, 2);
  assert.deepEqual(made.filter((c) => c.method === 'DELETE').map((c) => c.url.pathname), ['/voices/v1/voices/ws__old']);
  assert.ok(voices.some((v) => v.voiceId === 'ws__mine'));
  full = true;
  await assert.rejects(run(sample(3), 'person-a'), /no room for another voice now/, 'with every other clone just used, none is taken from under a run');
});

/** A fake clip job: queued, then `polls` times in progress, then done with its file at /files/clip.mp4 (no key needed). */
const clipJob = (polls = 1, done = {}) => {
  let asked = 0;
  return (call) => {
    if (call.method === 'POST' && call.url.pathname === '/v1/videos') return [200, { id: 'video_1', object: 'video', status: 'queued', seconds: JSON.parse(call.body).seconds }];
    if (call.url.pathname === '/v1/videos/video_1') {
      asked++;
      if (asked <= polls) return [200, { id: 'video_1', status: 'in_progress' }];
      return [200, { id: 'video_1', status: 'completed', output: { videos: [{ index: 0, content_type: 'video/mp4', url: `${process.env.OPENFILM_INWORLD_URL}/files/clip.mp4?signed=1` }] }, ...done }];
    }
    if (call.url.pathname === '/files/clip.mp4') return [200, Buffer.from('not really an mp4'), 'video/mp4'];
    return [404, {}];
  };
};

test('a clip: Hailuo 3 Turbo by the id Inworld takes, submitted once, asked after until done, its file fetched without the key', async () => {
  seen.length = 0;
  reply = clipJob(2);
  const result = await inworld.run('video', { prompt: 'a red fox in the snow', out: 'fox', duration: 6, 'aspect-ratio': '9:16' }, ctx());
  const post = seen.find((c) => c.method === 'POST');
  assert.equal(post.headers.authorization, `Basic ${KEY}`);
  assert.ok(post.headers['idempotency-key']);
  assert.deepEqual(JSON.parse(post.body), { model: 'inworld/models/minimax-h3-turbo', prompt: 'a red fox in the snow', seconds: 6, resolution: '768p', aspect_ratio: '9:16' });
  assert.equal(seen.filter((c) => c.url.pathname === '/v1/videos/video_1').length, 3);
  const file = seen.find((c) => c.url.pathname === '/files/clip.mp4');
  assert.equal(file.headers.authorization, undefined, 'the signed address gets no key');
  assert.equal(result.files[0].path, 'assets/video/fox.mp4');
  assert.equal(Buffer.from(result.files[0].bytes).toString(), 'not really an mp4');
  assert.deepEqual(result.index[0], { src: 'assets/video/fox.mp4', kind: 'video', dur: 6, hasAudio: true,
    from: { mode: 'generate', prompt: 'a red fox in the snow', provider: 'inworld', model: 'minimax-h3-turbo', resolution: '768p', sec: 6 } });
  assert.deepEqual(result.receipt, { provider: 'inworld', model: 'minimax-h3-turbo', src: 'assets/video/fox.mp4', dur: 6, taskId: 'video_1', hasAudio: true, resolution: '768p' });
  assert.equal(result.cost.note, 'billed by Inworld to your key');
});

test('a clip: its lengths, its one size and its shapes said when asked for others; 5 s when none is asked', async () => {
  seen.length = 0;
  reply = clipJob(0);
  const result = await inworld.run('video', { prompt: 'a red fox', out: 'fox', duration: 15, resolution: '1080p', 'aspect-ratio': '2:3' }, ctx());
  assert.deepEqual(JSON.parse(seen.find((c) => c.method === 'POST').body), { model: 'inworld/models/minimax-h3-turbo', prompt: 'a red fox', seconds: 10, resolution: '768p', aspect_ratio: '9:16' });
  assert.deepEqual(result.receipt.notes, ['Hailuo 3 Turbo makes 5 to 10 second clips: 10 s', 'Hailuo 3 Turbo makes 768p only: 768p', 'Hailuo 3 Turbo makes 21:9, 16:9, 4:3, 1:1, 3:4, 9:16 clips: 9:16']);
  seen.length = 0;
  await inworld.run('video', { prompt: 'a red fox', out: 'fox2' }, ctx());
  assert.deepEqual(JSON.parse(seen.find((c) => c.method === 'POST').body), { model: 'inworld/models/minimax-h3-turbo', prompt: 'a red fox', seconds: 5, resolution: '768p' });
});

test('a clip from frames or reference pictures: each a web address the run gives, never both; with the person\'s own key, the prompt alone', async () => {
  seen.length = 0;
  reply = clipJob(0);
  const linked = [];
  const link = async (p) => { linked.push(p); return `https://relay.example/${p}`; };
  const framed = await inworld.run('video', { prompt: 'the fox turns', out: 'turn', 'first-frame': 'a.png', 'last-frame': 'b.png', 'input-reference': ['c.png'] }, { ...ctx(), link });
  const sent = JSON.parse(seen.find((c) => c.method === 'POST').body);
  assert.deepEqual(sent.frame_images, [
    { type: 'image_url', image_url: { url: 'https://relay.example/a.png' }, frame_type: 'first_frame' },
    { type: 'image_url', image_url: { url: 'https://relay.example/b.png' }, frame_type: 'last_frame' },
  ]);
  assert.equal(sent.input_references, undefined);
  assert.deepEqual(linked, ['a.png', 'b.png']);
  assert.deepEqual(framed.receipt.notes, ['reference pictures go with a clip made from the prompt: the frames were used']);
  assert.deepEqual(framed.index[0].from, { mode: 'generate', prompt: 'the fox turns', provider: 'inworld', model: 'minimax-h3-turbo', resolution: '768p', sec: 5, firstFrame: 'a.png', lastFrame: 'b.png' });

  seen.length = 0;
  const refs = await inworld.run('video', { prompt: 'the fox', out: 'refs', 'input-reference': ['1.png', '2.png', '3.png', '4.png', '5.png', '6.png'] }, { ...ctx(), link });
  const withRefs = JSON.parse(seen.find((c) => c.method === 'POST').body);
  assert.equal(withRefs.input_references.length, 5);
  assert.deepEqual(withRefs.input_references[0], { type: 'image_url', image_url: { url: 'https://relay.example/1.png' } });
  assert.deepEqual(refs.receipt.notes, ['Hailuo 3 Turbo takes 5 reference pictures: the rest were left out']);

  seen.length = 0;
  await assert.rejects(inworld.run('video', { prompt: 'the fox', out: 'own', 'first-frame': 'a.png' }, ctx()), /--first-frame: Inworld takes a picture only from a web address/);
  assert.ok(!seen.some((c) => c.method === 'POST'), 'nothing submitted');
  await assert.rejects(inworld.run('video', { prompt: 'the fox', out: 'v', video: 'a.mp4' }, ctx()), /--video: Hailuo 3 Turbo at Inworld makes clips from a prompt and pictures only/);
  assert.deepEqual(videoModelSpec('minimax-h3-turbo'), { ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], seconds: [5, 10], sizes: ['768p'], refs: 0, frames: false });
  assert.deepEqual(inworld.modelSpec('video', 'minimax-h3-turbo'), { ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], seconds: [5, 10], sizes: ['768p'], refs: 5, frames: true });
  assert.deepEqual(inworld.models.video.map((m) => m.id), ['minimax-h3-turbo']);
});

test('a clip that failed says why; one handed off is its signed address; a restarted run waits for its job with GETs only, and renewing never submits', async () => {
  seen.length = 0;
  reply = (call) => call.method === 'POST' ? [200, { id: 'video_2', status: 'queued' }] : [200, { id: 'video_2', status: 'failed', error: { code: 'content_filtered', message: 'blocked' } }];
  await assert.rejects(inworld.run('video', { prompt: 'something', out: 'x' }, ctx()), (e) => e.message === 'Inworld could not make it: its content filter stopped it (content_filtered). Job: video_2.');
  /* as Inworld answered for MiniMax's failures on 2026-12-12: all of it is kept, and a 5xx is worth trying again */
  reply = (call) => call.method === 'POST' ? [200, { id: 'video_3', status: 'queued' }]
    : [200, { id: 'video_3', status: 'failed', error: { code: 'generation_failed', http_status: 503, message: 'Video generation failed.' } }];
  await assert.rejects(inworld.run('video', { prompt: 'something', out: 'x' }, ctx()),
    (e) => e.message === 'Inworld could not make it: Video generation failed (generation_failed, 503). Job: video_3. It failed on Inworld\'s side: try again shortly.');
  assert.equal(failure({ status: 'cancelled' }), 'Inworld could not make it: cancelled.');

  seen.length = 0;
  reply = clipJob(1);
  let saved;
  const handed = await inworld.run('video', { prompt: 'a fox', out: 'fox' }, { ...ctx(), handOff: true, resume: { id: 'video_1', status: 'queued' }, checkpoint: async (job) => { saved = job; } });
  assert.equal(saved.id, 'video_1');
  assert.ok(seen.every((c) => c.method === 'GET'));
  assert.ok(!seen.some((c) => c.url.pathname === '/files/clip.mp4'), 'the file is not fetched here');
  assert.deepEqual(handed.files, [{ path: 'assets/video/fox.mp4', url: `${process.env.OPENFILM_INWORLD_URL}/files/clip.mp4?signed=1`, type: 'video/mp4' }]);
  assert.equal(handed.index[0].dur, 5);

  seen.length = 0;
  const renewed = await renewResult(handed.receipt, { key: KEY, signal: new AbortController().signal });
  assert.deepEqual(renewed, { path: 'assets/video/fox.mp4', url: `${process.env.OPENFILM_INWORLD_URL}/files/clip.mp4?signed=1`, type: 'video/mp4' });
  assert.deepEqual(seen.map((c) => `${c.method} ${c.url.pathname}`), ['GET /v1/videos/video_1']);
  assert.equal(seen[0].headers.authorization, `Basic ${KEY}`);
});

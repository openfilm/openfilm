import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import fal, { polling } from './fal.mjs';
import { steadily, takenJob, wav } from 'openfilm/service';

const KEY = 'fal-test-key:0123456789';
/** A fake fal queue on 127.0.0.1: `reply` answers each request; `seen` keeps them. */
let server, base;
let reply = () => [404, {}];
const seen = [];

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers, body: Buffer.concat(chunks) };
    seen.push(call);
    const [status, body, type = 'application/json'] = await reply(call);
    /* a file cut off on its way: its start, then the connection closed */
    if (body === 'cut') { res.writeHead(200, { 'content-type': type, 'content-length': 100 }); res.write('mp'); return void setTimeout(() => res.destroy(), 20); }
    res.writeHead(status, { 'content-type': type }).end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.OPENFILM_FAL_URL = base;
  polling.ms = { image: 5, audio: 5, video: 5 };
  steadily.first = 5;
  steadily.most = 10;
});
after(() => server.close());

const ctx = (files = {}, signal = new AbortController().signal) => ({ key: KEY, root: '/project', signal, say: () => {}, read: async (p) => files[p] });

test('native image and music URLs pass through without a download or another storage copy', async () => {
  seen.length = 0;
  reply = queue('fal-ai/flux-2-pro',{images:[{url:`${base}/files/out.png`,width:1536,height:864,content_type:'image/png'}]},1);
  const image = await fal.run('image',{out:'hero',prompt:'a brass key'},{...ctx(),handOff:true});
  assert.equal(image.files[0].url,`${base}/files/out.png`);
  assert.equal(image.index[0].w,1536);
  assert.ok(!seen.some(call=>call.url.pathname.startsWith('/files/')));
  seen.length = 0;
  reply = queue('fal-ai/stable-audio-25/text-to-audio',{audio:{url:`${base}/files/out.wav`,content_type:'audio/wav',duration:10}},1);
  const music = await fal.run('music',{out:'bed',prompt:'lofi',sec:10},{...ctx(),handOff:true});
  assert.equal(music.files[0].url,`${base}/files/out.wav`);
  assert.equal(music.index[0].dur,10);
  assert.ok(!seen.some(call=>call.url.pathname.startsWith('/files/')));
  seen.length = 0;
});

/**
 * One queued model: submitted at /<model>, done after `ready` status asks (fal's status and result addresses use the
 * app's base id, so they are taken from the submit answer, never built).
 */
function queue(model, result, ready = 2) {
  let asks = 0;
  return (call) => {
    if (call.method === 'POST' && call.url.pathname === `/${model}`) {
      return [200, { request_id: 'r1', status_url: `${base}/app/requests/r1/status`, response_url: `${base}/app/requests/r1`, cancel_url: `${base}/app/requests/r1/cancel` }];
    }
    if (call.url.pathname === '/app/requests/r1/status') { asks += 1; return [200, { status: asks < ready ? 'IN_QUEUE' : 'COMPLETED' }]; }
    if (call.url.pathname === '/app/requests/r1') return [200, result];
    if (call.url.pathname === '/files/out.png') return [200, png(1536, 864), 'image/png'];
    if (call.url.pathname === '/files/out.mp4') return [200, Buffer.from('mp4'), 'video/mp4'];
    /* two seconds of 16-bit mono WAV at 8 kHz; one second of 128 kbps MP3 */
    if (call.url.pathname === '/files/out.wav') return [200, Buffer.from(wav(new Uint8Array(32000), 8000)), 'audio/wav'];
    if (call.url.pathname === '/files/out.mp3') return [200, Buffer.alloc(16000, 1), 'audio/mpeg'];
    return [404, {}];
  };
}

function png(w, h) {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

test('a picture through the queue: submitted with the key, asked after, its file downloaded', async () => {
  reply = queue('fal-ai/flux-2-pro', { images: [{ url: `${base}/files/out.png`, content_type: 'image/png' }] });
  const result = await fal.run('image', { out: 'hero', prompt: 'a brass key', ratio: '16:9', quality: 'high', transparent: true }, ctx());
  const submit = seen.find((c) => c.method === 'POST');
  assert.equal(submit.headers.authorization, `Key ${KEY}`);
  assert.deepEqual(JSON.parse(submit.body), { prompt: 'a brass key', image_size: { width: 1536, height: 864 }, output_format: 'png' });
  assert.equal(seen.filter((c) => c.url.pathname.endsWith('/status')).length, 2);
  assert.equal(result.files[0].path, 'assets/image/hero.png');
  assert.deepEqual([result.index[0].w, result.index[0].h], [1536, 864]);
  assert.equal(result.receipt.notes.length, 2);
});

test('a job done with a refusal for its result failed: said as such, also when it is asked after again', async () => {
  const model = 'fal-ai/flux-2-pro';
  const queued = queue(model, null, 1);
  let refusal = [422, { detail: [{ loc: ['body'], msg: 'The content could not be processed.', type: 'content_policy_violation' }] }];
  reply = (call) => call.url.pathname === '/app/requests/r1' ? refusal : queued(call);
  const refused = { message: 'fal.ai could not make it: fal.ai answered 422: The content could not be processed.', rejected: true };
  await assert.rejects(fal.run('image', { out: 'hero', prompt: 'a key' }, ctx()), refused);
  const resume = { status_url: `${base}/app/requests/r1/status`, response_url: `${base}/app/requests/r1` };
  await assert.rejects(fal.run('image', { out: 'hero', prompt: 'a key' }, { ...ctx(), resume }), refused);
  /* the result out of reach for now is no refusal: the job may still be had */
  refusal = [500, { detail: 'try later' }];
  await assert.rejects(fal.run('image', { out: 'hero', prompt: 'a key' }, { ...ctx(), resume }), (e) => !/could not make it/.test(e.message));
});

test('a video from a first and last frame: the image-to-video model, the pictures inline, the length within 4–15 s', async () => {
  seen.length = 0;
  reply = queue('bytedance/seedance-2.0/image-to-video', { video: { url: `${base}/files/out.mp4` } });
  const files = { 'assets/image/a.png': new Uint8Array(png(16, 9)), 'assets/image/b.png': new Uint8Array(png(16, 9)) };
  const result = await fal.run('video', { out: 'shot', prompt: 'morph', duration: 20, 'aspect-ratio': '2:3', 'first-frame': 'assets/image/a.png', 'last-frame': 'assets/image/b.png' }, ctx(files));
  const input = JSON.parse(seen.find((c) => c.method === 'POST').body);
  assert.equal(input.duration, '15');
  assert.equal(input.aspect_ratio, '9:16');
  assert.equal(input.resolution, '1080p');
  assert.match(input.image_url, /^data:image\/png;base64,/);
  assert.match(input.end_image_url, /^data:image\/png;base64,/);
  assert.equal(result.files[0].path, 'assets/video/shot.mp4');
  assert.equal(result.index[0].dur, 15);
  assert.equal(result.receipt.notes.length, 2);
});

test('Kling 4.5 Preview: image input uses either or both frames, whole seconds and no aspect_ratio', async () => {
  const model = 'kling-4.5-preview';
  const { spec } = fal.models.video.find(m => m.id === model);
  assert.deepEqual(spec.seconds, [3, 45]);
  assert.deepEqual(spec.sizes, ['480p', '1080p']);
  assert.equal(spec.defaultResolution, '480p');
  const files = { 'a.png': png(640, 480), 'b.png': png(480, 640) };
  const endpoint = 'kling/v4.5-preview/image-to-video';
  for (const frames of [{ 'first-frame': 'a.png' }, { 'last-frame': 'b.png' }, { 'first-frame': 'a.png', 'last-frame': 'b.png' }]) {
    seen.length = 0;
    reply = queue(endpoint, { video: { url: `${base}/files/out.mp4` } });
    const result = await fal.run('video', { ...frames, out: 'view', duration: 3, resolution: '1080p', 'aspect-ratio': '16:9' }, { ...ctx(files), model });
    const input = JSON.parse(seen[0].body);
    assert.deepEqual(input, { duration: 3, resolution: '1080p',
      ...(frames['first-frame'] ? { start_image_url: 'data:image/png;base64,' + files['a.png'].toString('base64') } : {}),
      ...(frames['last-frame'] ? { end_image_url: 'data:image/png;base64,' + files['b.png'].toString('base64') } : {}),
    });
    assert.equal(result.receipt.model, endpoint);
    assert.equal(result.receipt.hasAudio, true);
    assert.ok(!result.receipt.draftId);
  }
});

test('the model the person chose: its own endpoints and fields (Kling: start_image_url, no resolution, no reference pictures)', async () => {
  seen.length = 0;
  reply = queue('fal-ai/kling-video/v3/pro/image-to-video', { video: { url: `${base}/files/out.mp4` } });
  const files = { 'assets/image/a.png': new Uint8Array(png(16, 9)), 'assets/image/r.png': new Uint8Array(png(16, 9)) };
  const result = await fal.run('video', { out: 'shot', prompt: 'walk', duration: 2, 'aspect-ratio': '16:9', 'first-frame': 'assets/image/a.png', 'input-reference': ['assets/image/r.png'] },
    { ...ctx(files), model: 'kling-3.0-pro' });
  const input = JSON.parse(seen.find((c) => c.method === 'POST').body);
  assert.equal(input.duration, '3');
  assert.match(input.start_image_url, /^data:image\/png;base64,/);
  assert.deepEqual(['image_url', 'image_urls', 'resolution', 'aspect_ratio'].filter((k) => k in input), []);
  assert.equal(result.receipt.model, 'fal-ai/kling-video/v3/pro/image-to-video');
  assert.equal(result.receipt.notes.length, 2);
  /* a model it does not have is its first */
  seen.length = 0;
  reply = queue('fal-ai/flux-2-pro', { images: [{ url: `${base}/files/out.png`, content_type: 'image/png' }] });
  await fal.run('image', { out: 'x', prompt: 'y' }, { ...ctx(), model: 'fal-ai/gone' });
  assert.equal(seen[0].url.pathname, '/fal-ai/flux-2-pro');
});

test('music: Stable Audio 2.5 by default, the length asked in whole seconds within what it makes, measured from the WAV', async () => {
  seen.length = 0;
  reply = queue('fal-ai/stable-audio-25/text-to-audio', { audio: { url: `${base}/files/out.wav`, content_type: 'audio/wav' }, seed: 1 });
  const result = await fal.run('music', { out: 'theme', prompt: 'warm synth pad', sec: 300 }, ctx());
  assert.deepEqual(JSON.parse(seen.find((c) => c.method === 'POST').body), { prompt: 'warm synth pad', seconds_total: 190 });
  assert.equal(result.files[0].path, 'assets/audio/music/theme.wav');
  assert.deepEqual(result.index[0], { src: 'assets/audio/music/theme.wav', kind: 'audio', dur: 2, from: { mode: 'generate', prompt: 'warm synth pad', sec: 300, provider: 'fal', model: 'fal-ai/stable-audio-25/text-to-audio' } });
  assert.match(result.receipt.notes[0], /1 to 190 s: 190 s/);
  /* no length asked: one a film can use */
  seen.length = 0;
  await fal.run('music', { out: 'theme', prompt: 'x' }, ctx());
  assert.equal(JSON.parse(seen.find((c) => c.method === 'POST').body).seconds_total, 60);
});

test('music from Lyria 2: its tracks are 30 s, said when another length was asked', async () => {
  seen.length = 0;
  reply = queue('fal-ai/lyria2', { audio: { url: `${base}/files/out.wav` } });
  const result = await fal.run('music', { out: 'bed', prompt: 'lofi', sec: 12 }, { ...ctx(), model: 'fal-ai/lyria2' });
  assert.deepEqual(JSON.parse(seen.find((c) => c.method === 'POST').body), { prompt: 'lofi' });
  assert.match(result.receipt.notes[0], /30 s tracks/);
});

test('a cancelled video run cancels the queued request too', async () => {
  seen.length = 0;
  reply = queue('bytedance/seedance-2.0/text-to-video', {}, Infinity);
  const stop = new AbortController();
  const run = fal.run('video', { out: 'x', prompt: 'y' }, ctx({}, stop.signal));
  await new Promise((done) => setTimeout(done, 30));
  stop.abort();
  await assert.rejects(run);
  await new Promise((done) => setTimeout(done, 30));
  assert.ok(seen.some((c) => c.method === 'PUT' && c.url.pathname === '/app/requests/r1/cancel' && c.headers.authorization === `Key ${KEY}`));
});

test('a failed request says what fal said', async () => {
  reply = (call) => call.method === 'POST' ? [422, { detail: [{ msg: 'prompt is too long' }] }] : [404, {}];
  await assert.rejects(fal.run('image', { out: 'x', prompt: 'y' }, ctx()), /fal\.ai answered 422: prompt is too long/);
});

test('the key goes only to fal\'s own queue: a status or result address elsewhere is refused, unasked', async () => {
  seen.length = 0;
  /* the same server under another name is another origin */
  const elsewhere = base.replace('127.0.0.1', 'localhost');
  reply = (call) => call.method === 'POST'
    ? [200, { request_id: 'r2', status_url: `${elsewhere}/app/requests/r2/status`, response_url: `${base}/app/requests/r2` }]
    : [200, { status: 'COMPLETED' }];
  await assert.rejects(fal.run('image', { out: 'x', prompt: 'y' }, ctx()), /not its own; your key was not sent there/);
  assert.equal(seen.filter((c) => c.headers.host.startsWith('localhost')).length, 0);
});

/** fal's storage: an upload begun, then the clip put at the address it answered; `fails`: it refuses */
function storage(next, { fails = false } = {}) {
  return (call) => {
    if (call.url.pathname === '/storage/upload/initiate') {
      return fails ? [500, { detail: 'no' }] : [200, { upload_url: `${base}/upload/clip`, file_url: 'https://v3b.fal.media/files/clip.mp4' }];
    }
    if (call.method === 'PUT' && call.url.pathname === '/upload/clip') return [200, {}];
    return next(call);
  };
}

test('a clip made from another (--video): put on fal\'s storage, each model its own way and fields', async () => {
  process.env.OPENFILM_FAL_REST_URL = base;
  const files = { 'references/shot.mp4': new Uint8Array(Buffer.from('a clip')), 'assets/image/me.png': new Uint8Array(png(16, 16)) };
  const run = async (model, args, endpoint) => {
    seen.length = 0;
    reply = storage(queue(endpoint, { video: { url: `${base}/files/out.mp4` } }));
    const result = await fal.run('video', { out: 'again', video: 'references/shot.mp4', ...args }, { ...ctx(files), model });
    return { result, input: JSON.parse(seen.find((c) => c.method === 'POST' && c.url.pathname === `/${endpoint}`).body), upload: seen.find((c) => c.method === 'PUT') };
  };
  /* edit: what the prompt names changes, the clip named @Video1, its sound kept */
  const edit = await run('kling-o3-edit', { prompt: 'the cup is a red mug', 'input-reference': ['assets/image/me.png'] }, 'fal-ai/kling-video/o3/pro/video-to-video/edit');
  assert.deepEqual({ ...edit.input, image_urls: edit.input.image_urls.length }, { prompt: '@Video1: the cup is a red mug', video_url: 'https://v3b.fal.media/files/clip.mp4', image_urls: 1, keep_audio: true });
  assert.equal(String(edit.upload.body), 'a clip');
  assert.equal(edit.result.files[0].path, 'assets/video/again.mp4');
  /* follow: a new clip with its camera and motion, as long as asked */
  const follow = await run('kling-o3-reference', { prompt: '@Video1 with a dog instead', duration: 8, 'aspect-ratio': '4:3' }, 'fal-ai/kling-video/o3/pro/video-to-video/reference');
  assert.deepEqual([follow.input.prompt, follow.input.duration, follow.input.aspect_ratio], ['@Video1 with a dog instead', '8', 'auto']);
  /* modify: Luma redraws 5 or 10 s, a picture its first frame */
  const modify = await run('luma-ray-3.2', { prompt: 'as a watercolor', duration: 7 }, 'luma/agent/ray/v3.2/video-to-video');
  assert.deepEqual([modify.input.duration, modify.input.resolution], ['10s', '720p']);
  /* recast: the people of the pictures in place of the clip's */
  const recast = await run('minimax-h3-max-recast', { 'input-reference': ['assets/image/me.png'] }, 'minimax/h3-max/recast');
  assert.deepEqual([recast.input.reference_image_urls.length, recast.input.resolution], [1, '1080P']);
  await assert.rejects(fal.run('video', { out: 'x', video: 'references/shot.mp4' }, { ...ctx(files), model: 'minimax-h3-max-recast' }), /one picture each/);
  await assert.rejects(fal.run('video', { out: 'x', prompt: 'p' }, { ...ctx(files), model: 'kling-o3-edit' }), /give it with --video/);
  /* Seedance takes it as a reference clip; Kling 3.0 makes clips from a prompt and pictures */
  const seedance = await run('seedance-2.0', { prompt: 'the same move, in a forest' }, 'bytedance/seedance-2.0/reference-to-video');
  assert.deepEqual([seedance.input.prompt, seedance.input.video_urls], ['@Video1: the same move, in a forest', ['https://v3b.fal.media/files/clip.mp4']]);
  await assert.rejects(fal.run('video', { out: 'x', prompt: 'p', video: 'references/shot.mp4' }, { ...ctx(files), model: 'kling-3.0-pro' }), /--model seedance-2\.0, kling-o3-edit/);
  /* storage refused: a small clip goes inline */
  seen.length = 0;
  reply = storage(queue('fal-ai/kling-video/o3/pro/video-to-video/edit', { video: { url: `${base}/files/out.mp4` } }), { fails: true });
  await fal.run('video', { out: 'again', video: 'references/shot.mp4', prompt: 'p' }, { ...ctx(files), model: 'kling-o3-edit' });
  assert.match(JSON.parse(seen.find((c) => c.url.pathname === '/fal-ai/kling-video/o3/pro/video-to-video/edit').body).video_url, /^data:video\/mp4;base64,/);
});

test('a person speaking a recording (--audio): from a picture or a clip, the lips following it, the clip its length; a voice for Seedance', async () => {
  process.env.OPENFILM_FAL_REST_URL = base;
  const files = { 'assets/audio/vo/line.wav': new Uint8Array(Buffer.from('speech')), 'assets/image/host.png': new Uint8Array(png(16, 16)), 'assets/video/talk.mp4': new Uint8Array(Buffer.from('clip')) };
  const run = async (model, args, endpoint) => {
    seen.length = 0;
    reply = storage(queue(endpoint, { video: { url: `${base}/files/out.mp4` } }));
    const result = await fal.run('video', { out: 'host', ...args }, { ...ctx(files), model });
    return { result, input: JSON.parse(seen.find((c) => c.method === 'POST' && c.url.pathname === `/${endpoint}`).body) };
  };
  const omni = await run('omnihuman-v2', { audio: 'assets/audio/vo/line.wav', 'first-frame': 'assets/image/host.png', prompt: 'waist up, a slow push in' }, 'bytedance/omnihuman/v2');
  assert.deepEqual({ ...omni.input, image_url: omni.input.image_url.slice(0, 22) }, { image_url: 'data:image/png;base64,', audio_url: 'https://v3b.fal.media/files/clip.mp4', prompt: 'waist up, a slow push in' });
  assert.equal(omni.result.index[0].from.audio, 'assets/audio/vo/line.wav');
  const sync = await run('sync-3', { audio: 'assets/audio/vo/line.wav', video: 'assets/video/talk.mp4' }, 'fal-ai/sync-lipsync/v3');
  assert.deepEqual(Object.keys(sync.input).sort(), ['audio_url', 'sync_mode', 'video_url']);
  await assert.rejects(fal.run('video', { out: 'x', audio: 'assets/audio/vo/line.wav' }, { ...ctx(files), model: 'kling-avatar-v2' }), /--first-frame/);
  await assert.rejects(fal.run('video', { out: 'x', prompt: 'p', audio: 'assets/audio/vo/line.wav' }, { ...ctx(files), model: 'kling-3.0-pro' }), /--model omnihuman-v2 or kling-avatar-v2/);
  /* Seedance: whose voice, as a reference beside the picture of who speaks */
  const voiced = await run('seedance-2.0', { prompt: 'He says: "此刻海上有多少艘船？"', voice: 'assets/audio/vo/line.wav', 'first-frame': 'assets/image/host.png' }, 'bytedance/seedance-2.0/reference-to-video');
  assert.deepEqual([voiced.input.audio_urls, voiced.input.image_urls.length, voiced.input.image_url], [['https://v3b.fal.media/files/clip.mp4'], 1, undefined]);
  await assert.rejects(fal.run('video', { out: 'x', prompt: 'p', voice: 'assets/audio/vo/line.wav' }, { ...ctx(files), model: 'seedance-2.0' }), /goes with a picture or a clip/);
});

test('a job taken is told as it is taken, and given back after a restart it is waited for, never submitted again', async () => {
  seen.length = 0;
  reply = queue('fal-ai/flux-2-pro', { images: [{ url: `${base}/files/out.png`, width: 64, height: 64, content_type: 'image/png' }] }, 1);
  /** @type {any} */
  let kept;
  await fal.run('image', { out: 'hero', prompt: 'a brass key' }, { ...ctx(), handOff: true, checkpoint: async (job) => { kept = job; } });
  assert.equal(kept?.request_id, 'r1', 'its own answer, kept right after it was taken');
  assert.equal(seen.filter((c) => c.method === 'POST').length, 1);
  seen.length = 0;
  const again = await fal.run('image', { out: 'hero', prompt: 'a brass key' }, { ...ctx(), handOff: true, resume: kept });
  assert.equal(seen.filter((c) => c.method === 'POST').length, 0, 'not submitted (and paid) again');
  assert.equal(again.files[0].url, `${base}/files/out.png`);
  seen.length = 0;
});

test('a denied download is distinct from a rejected job', async () => {
  const usual = queue('bytedance/seedance-2.0/text-to-video', { video: { url: `${base}/files/out.mp4` } }, 1);
  reply = call => call.url.pathname === '/files/out.mp4' ? [403, { detail: 'expired' }] : usual(call);
  await assert.rejects(fal.run('video', { out: 'shot', prompt: 'a red car' }, { ...ctx(), checkpoint: async () => {} }),
    e => e.status === 403 && e.mediaUncertain && !e.rejected);
});

test('a job taken is asked after again when the service is away or asked too often, and its file fetched again when it is cut off', async () => {
  seen.length = 0;
  const usual = queue('bytedance/seedance-2.0/text-to-video', { video: { url: `${base}/files/out.mp4` } }, 3);
  const once = new Set();
  const first = (what) => !once.has(what) && Boolean(once.add(what));
  reply = (call) => {
    if (call.url.pathname.endsWith('/status')) {
      if (first('502')) return [502, Buffer.from('<title>502 Bad Gateway</title>'), 'text/html'];
      if (first('429')) return [429, { detail: 'Rate limit exceeded' }];
    }
    if (call.url.pathname === '/app/requests/r1' && first('504')) return [504, {}];
    if (call.url.pathname === '/files/out.mp4' && first('503')) return [503, {}];
    if (call.url.pathname === '/files/out.mp4' && first('cut')) return [200, 'cut', 'video/mp4'];
    return usual(call);
  };
  const made = await fal.run('video', { out: 'shot', prompt: 'a red car' }, { ...ctx(), checkpoint: async () => {} });
  assert.equal(Buffer.from(made.files[0].bytes).toString(), 'mp4');
  assert.deepEqual([...once], ['502', '429', '504', '503', 'cut']);
  assert.equal(seen.filter((c) => c.method === 'POST').length, 1);
});

test('a job whose service stays away is not said to be over; one that failed or made nothing is', async () => {
  const usual = queue('bytedance/seedance-2.0/text-to-video', {}, 1);
  const run = () => fal.run('video', { out: 'shot', prompt: 'a red car' }, { ...ctx(), checkpoint: async () => {} });
  const was = takenJob.patience;
  takenJob.patience = 30;
  try {
    reply = (call) => call.url.pathname.endsWith('/status') ? [502, {}] : usual(call);
    await assert.rejects(run(), (e) => e.status === 502 && !e.rejected);
    /* no balance left: asking again soon would not help */
    let asks = 0;
    reply = (call) => { if (!call.url.pathname.endsWith('/status')) return usual(call); asks++; return [429, { detail: 'insufficient_quota' }]; };
    await assert.rejects(run(), (e) => e.code === 'balance');
    assert.equal(asks, 1);
  } finally { takenJob.patience = was; }
  reply = usual;
  await assert.rejects(run(), (e) => /without a clip/.test(e.message) && e.rejected === true);
});

test('a server timeout leaves a durably checkpointed job running for recovery',async()=>{
  seen.length=0;reply=queue('bytedance/seedance-2.0/text-to-video',{},Infinity);
  const stop=new AbortController();let saved;
  const run=fal.run('video',{out:'recover-original',prompt:'clouds'},{...ctx({},stop.signal),checkpoint:async job=>{saved=job;}});
  await new Promise(done=>setTimeout(done,30));stop.abort();await assert.rejects(run);
  await new Promise(done=>setTimeout(done,20));assert.equal(saved.request_id,'r1');
  assert.ok(!seen.some(call=>call.method==='PUT'),'the service must poll the accepted job after a restart, not cancel it at a transport deadline');
});

test('additional video models use their own fal endpoints, resolutions, frame fields and sound', async () => {
  for (const [model, endpoint, resolution, frame] of [
    ['alibaba/wan-3.0','alibaba/wan-3.0/image-to-video','720p','start_image_url'],
    ['alibaba/happywan','alibaba/happy-wan/image-to-video','720p','start_image_url'],
    ['meta/muse-video-2','meta/muse-video-2/text-to-video','720p'],
    ['minimax/hailuo-3','minimax/h3/text-to-video','2K'],
    ['minimax/hailuo-3-max','minimax/h3-max/image-to-video','768P','image_url'],
    ['heygen/heygen-video-1','heygen/heygen-video/text-to-video','768p'],
    ['tbc/mischief-1','tbc/mischief-1/image-to-video','720p','image_url'],
    ['x-ai/grok-imagine-video-1.5-lite','xai/grok-imagine-video/v1.5/lite/image-to-video','720p','image_url'],
  ]) {
    seen.length = 0;
    reply = queue(endpoint, { video: { url: base + '/done.mp4' } }, 1);
    const args = { prompt: 'rain', out: 'shot', ...(frame ? { 'first-frame': 'a.png' } : {}) };
    const r = await fal.run('video', args, { ...ctx(), model, handOff: true, link: async p => base + '/' + p });
    const body = JSON.parse(seen[0].body);
    assert.equal(body.resolution, resolution);
    assert.equal(body.duration, 5);
    if (frame) assert.equal(body[frame], base + '/a.png');
    assert.equal(r.receipt.hasAudio, model !== 'tbc/mischief-1');
    assert.equal(r.index[0].hasAudio, r.receipt.hasAudio);
  }
});

test('with the person\'s own key, mischief 1 gets its picture from fal\'s storage, the only way it takes one; the others get it inline', async () => {
  process.env.OPENFILM_FAL_REST_URL = base;
  const files = { 'assets/image/a.png': new Uint8Array(png(16, 16)) };
  const args = { prompt: 'rain', out: 'shot', 'first-frame': 'assets/image/a.png' };
  const run = (model, endpoint, options) => {
    seen.length = 0;
    reply = storage(queue(endpoint, { video: { url: `${base}/files/out.mp4` } }), options);
    return fal.run('video', args, { ...ctx(files), model });
  };
  const sent = (endpoint) => JSON.parse(seen.find((c) => c.url.pathname === `/${endpoint}`).body);
  const mischief = 'tbc/mischief-1/image-to-video';
  await run('tbc/mischief-1', mischief);
  assert.equal(sent(mischief).image_url, 'https://v3b.fal.media/files/clip.mp4');
  assert.deepEqual(JSON.parse(seen[0].body), { content_type: 'image/png', file_name: 'a.png' });
  const upload = seen.find((c) => c.method === 'PUT');
  assert.deepEqual([upload.headers['content-type'], upload.body.equals(png(16, 16)), upload.headers.authorization], ['image/png', true, undefined]);
  /* storage refused: said plainly, and no request is made that fal would only turn away */
  await assert.rejects(run('tbc/mischief-1', mischief, { fails: true }), /assets\/image\/a\.png could not be put on fal's storage .*TBC mischief 1 takes a picture only from there\. Nothing was made: try again\./);
  assert.ok(!seen.some((c) => c.url.pathname === `/${mischief}`));
  await run('minimax/hailuo-3', 'minimax/h3/image-to-video');
  assert.match(sent('minimax/h3/image-to-video').image_url, /^data:image\/png;base64,/);
  assert.ok(!seen.some((c) => c.url.pathname.startsWith('/storage/')));
});

test('fal routes preserve references and reject unsupported mixes before submission', async () => {
  const { planVideo } = await import('./fal-video.mjs');
  const url = async path => 'https://example.test/' + path;
  const args = { prompt: 'rain', video: ['v1.mp4','v2.mp4'], voice: 'speech.wav', 'input-reference': ['a.png','b.png'] };
  const muse = await planVideo('meta/muse-video-2', args, url);
  assert.equal(muse.endpoint, 'meta/muse-video-2/video-to-video');
  assert.deepEqual(muse.input.video_urls, await Promise.all(args.video.map(url)));
  const happy = await planVideo('alibaba/happywan', { ...args, duration:45 }, url);
  assert.equal(happy.endpoint, 'alibaba/happy-wan/reference-to-video');
  assert.deepEqual(happy.input.reference_image_urls, await Promise.all(args['input-reference'].map(url)));
  assert.deepEqual(happy.input.reference_audio_urls, [await url(args.voice)]);
  await assert.rejects(planVideo('alibaba/happywan',{...args, 'last-frame':'x'},url), /^Error: --last-frame and --voice do not go together with HappyWan\.$/);
  await assert.rejects(planVideo('tbc/mischief-1',{prompt:'rain'},url), /--first-frame: TBC mischief 1 needs a picture to start from\./);
  await assert.rejects(planVideo('heygen/heygen-video-1',{prompt:'rain',resolution:'2K','aspect-ratio':'4:3'},url), /HeyGen/);
});

test('a first frame beside a recording or a clip is given as a reference picture, as at OpenRouter, and the receipt says so', async () => {
  const { planVideo } = await import('./fal-video.mjs');
  const url = async path => 'https://example.test/' + path;
  const happy = args => planVideo('alibaba/happywan', { prompt: 'She says: "你好"', ...args }, url);
  const spoken = await happy({ 'first-frame': 'face.png', voice: 'speech.wav', 'input-reference': ['room.png'], duration: 10, 'aspect-ratio': '9:16' });
  assert.equal(spoken.endpoint, 'alibaba/happy-wan/reference-to-video');
  assert.deepEqual(spoken.input, { prompt: 'She says: "你好"', duration: 10, resolution: '720p', aspect_ratio: '9:16', audio: true,
    reference_image_urls: ['https://example.test/face.png', 'https://example.test/room.png'], reference_audio_urls: ['https://example.test/speech.wav'] });
  assert.deepEqual(spoken.said, ['--first-frame: with --voice it was given as a reference picture, the clip made from references']);
  const followed = await happy({ 'first-frame': 'face.png', video: ['walk.mp4'] });
  assert.deepEqual([followed.input.reference_image_urls, followed.input.reference_video_urls], [['https://example.test/face.png'], ['https://example.test/walk.mp4']]);
  /* frames and pictures alone: the frames make it */
  const framed = await happy({ 'first-frame': 'a.png', 'last-frame': 'b.png', 'input-reference': ['room.png'] });
  assert.equal(framed.endpoint, 'alibaba/happy-wan/image-to-video');
  assert.deepEqual([framed.input.start_image_url, framed.input.end_image_url, framed.input.reference_image_urls], ['https://example.test/a.png', 'https://example.test/b.png', undefined]);
  assert.match(framed.said.join(), /the frames were used/);
  assert.deepEqual((await happy({ 'first-frame': 'a.png' })).said, []);
  /* a last frame has no place among references, and lips that follow a recording are other models' */
  await assert.rejects(happy({ 'first-frame': 'a.png', 'last-frame': 'b.png', voice: 'speech.wav' }), /--last-frame and --voice do not go together with HappyWan\./);
  await assert.rejects(happy({ 'first-frame': 'a.png', audio: 'speech.wav' }), /--audio: HappyWan cannot make lips follow a recording word for word\. --voice gives it/);

  seen.length = 0;
  reply = queue('alibaba/happy-wan/reference-to-video', { video: { url: base + '/done.mp4' } }, 1);
  const made = await fal.run('video', { prompt: 'rain', out: 'shot', 'first-frame': 'a.png', voice: 'v.wav' }, { ...ctx(), model: 'alibaba/happywan', handOff: true, link: async p => base + '/' + p });
  assert.deepEqual(JSON.parse(seen[0].body).reference_image_urls, [base + '/a.png']);
  assert.match(made.receipt.notes.join(' '), /--first-frame: with --voice it was given as a reference picture/);
});

test('a size, shape or length a fal video model does not make becomes the nearest it does; what is none of them is refused', async () => {
  const { planVideo } = await import('./fal-video.mjs');
  const plan = (id, args) => planVideo(id, { prompt: 'rain', ...args }, async path => path);
  for (const [id, args, size, ratio, duration] of [
    ['alibaba/happywan', { resolution: '4K', 'aspect-ratio': '9:21', duration: 9.8 }, '1080p', '9:16', 10],
    ['alibaba/happywan', { resolution: '768p', 'aspect-ratio': '3:2', duration: 1 }, '720p', '16:9', 2],
    ['alibaba/happywan', { 'aspect-ratio': 'adaptive', duration: 60 }, '720p', undefined, 45],
    ['meta/muse-video-2', { resolution: '1080p', 'aspect-ratio': '2:3', duration: 3 }, '720p', '9:16', 4],
    ['minimax/hailuo-3-max', { resolution: '720p' }, '768p', undefined, 5],
    ['tbc/mischief-1', { 'first-frame': 'a.png', duration: 4 }, '720p', undefined, 5],
  ]) {
    const made = await plan(id, args);
    assert.deepEqual([made.size, made.input.aspect_ratio, made.duration, made.input.duration], [size, ratio, duration, duration], id + JSON.stringify(args));
    assert.ok(made.said.length, 'what was changed is said');
  }
  assert.deepEqual((await plan('alibaba/happywan', { resolution: '1080p', 'aspect-ratio': '9:16', duration: '10' })).said, []);
});

test('what a fal video model does not take is refused by the option it is', async () => {
  const { planVideo } = await import('./fal-video.mjs');
  const some = (n, ext) => Array.from({ length: n }, (_, i) => `f${i}.${ext}`);
  for (const [id, args, said] of [
    ['alibaba/happywan', { resolution: '360p' }, '--resolution: HappyWan makes 480p, 720p, 1080p, not 360p.'],
    ['alibaba/happywan', { 'aspect-ratio': '5:1' }, '--aspect-ratio: HappyWan makes 21:9, 16:9, 4:3, 1:1, 3:4, 9:16, not 5:1.'],
    ['alibaba/happywan', { duration: 'long' }, '--duration: HappyWan makes 2 to 45 second clips.'],
    ['alibaba/happywan', { duration: 0 }, '--duration: HappyWan makes 2 to 45 second clips.'],
    ['alibaba/happywan', { draftId: 'd' }, '--draft: HappyWan renders no drafts.'],
    ['alibaba/happywan', { voice: some(11, 'wav') }, '--voice: HappyWan takes 10 recordings at most.'],
    ['alibaba/happywan', { video: some(11, 'mp4') }, '--video: HappyWan takes 10 reference clips at most.'],
    ['alibaba/wan-3.0', { 'last-frame': 'b.png' }, '--last-frame: Wan 3.0 needs --first-frame with it.'],
    ['meta/muse-video-2', { 'first-frame': 'a.png', 'last-frame': 'b.png' }, '--last-frame: Muse Video 2 takes no last frame. Leave it out, or use a model that takes one.'],
    ['meta/muse-video-2', { 'first-frame': 'a.png', 'input-reference': some(20, 'png') }, '--input-reference: Muse Video 2 takes 20 reference pictures at most, the first frame counted.'],
    ['minimax/hailuo-3', { voice: 'v.wav' }, '--voice: MiniMax Hailuo 3 needs a picture or a clip beside the recording.'],
    ['x-ai/grok-imagine-video-1.5-lite', { 'first-frame': 'a.png', voice: 'v.wav' }, '--voice: Grok Imagine Video 1.5 Lite takes no recordings.'],
    ['x-ai/grok-imagine-video-1.5-lite', { audio: 'v.wav' }, '--audio: Grok Imagine Video 1.5 Lite cannot make lips follow a recording word for word.'],
    ['heygen/heygen-video-1', { resolution: '4K', 'aspect-ratio': '1:1' }, '--aspect-ratio: HeyGen Video makes 2K only at 16:9 or 9:16.'],
  ]) await assert.rejects(planVideo(id, { prompt: 'rain', ...args }, async path => path), { message: said });
});

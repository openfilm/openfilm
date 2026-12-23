import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { steadily } from 'openfilm/service';
import openrouter, { polling, videoModelSpec, renewResult } from './openrouter.mjs';

const KEY = 'sk-or-v1-test0123456789';
/** A fake OpenRouter on 127.0.0.1: `reply` answers each request; `seen` keeps them. */
let server, base;
let reply = () => [404, {}];
const seen = [];

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers, body: Buffer.concat(chunks).toString() };
    seen.push(call);
    const [status, body, type = 'application/json'] = await reply(call);
    res.writeHead(status, { 'content-type': type }).end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.OPENFILM_OPENROUTER_URL = base;
  polling.ms = 5;
  steadily.first = 5;
});
after(() => server.close());

const ctx = (files = {}, model) => ({
  key: KEY, model, root: '/project', signal: new AbortController().signal, say: () => {},
  read: async (p) => { if (!(p in files)) throw new Error(`no ${p}`); return files[p]; },
});

test('signed video URLs pass through without copying; renewal polls the existing job and never sends the key to storage', async () => {
  seen.length = 0;
  reply = clip(1,{status:'completed',urls:['https://storage.vendor.example/signed.mp4'],unsigned_urls:['https://untrusted.example/protected'],duration:5});
  const context = {...ctx({},'bytedance/seedance-2.6'),handOff:true};
  const made = await openrouter.run('video',{prompt:'a drifting cloud',out:'cloud',duration:5},context);
  assert.equal(made.files[0].url,'https://storage.vendor.example/signed.mp4');
  assert.equal(made.files[0].bytes,undefined);
  assert.ok(seen.every(call=>!call.url.pathname.endsWith('/content')));
  const count = seen.filter(call=>call.method==='POST').length;
  const renewed = await renewResult(made.receipt,context);
  assert.equal(renewed.url,made.files[0].url);
  assert.equal(seen.filter(call=>call.method==='POST').length,count);
  assert.equal(seen.at(-1).url.pathname,'/api/v1/videos/v1');
});

test('protected video content stays server-side and streams to the relay when no public signed URL exists', async () => {
  seen.length=0;reply=clip(1);
  let staged=0;
  const result=await openrouter.run('video',{prompt:'a cloud',out:'cloud',duration:5},{...ctx({},'bytedance/seedance-2.6'),handOff:true,
    keep:async(path,response)=>{let size=0;for await(const chunk of response.body)size+=chunk.length;staged++;return {path,url:'https://relay.example/cloud.mp4',bytes:size,type:'video/mp4'};}});
  assert.equal(staged,1);assert.equal(result.files[0].url,'https://relay.example/cloud.mp4');
  const protectedGet=seen.find(call=>call.url.pathname.endsWith('/content'));
  assert.equal(protectedGet.headers.authorization,`Bearer ${KEY}`);
  assert.ok(!JSON.stringify(result.files).includes(KEY));
});

function png(w, h) {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

/** A clip made after `ready` asks, at OpenRouter's own addresses. */
function clip(ready = 2, end = { status: 'completed', unsigned_urls: () => [`${base}/api/v1/videos/v1/content?index=0`], usage: { cost: 0.42 } }) {
  let asks = 0;
  return (call) => {
    if (call.method === 'POST' && call.url.pathname === '/api/v1/videos') return [202, { id: 'v1', polling_url: `${base}/api/v1/videos/v1`, status: 'pending' }];
    if (call.url.pathname === '/api/v1/videos/v1') {
      asks += 1;
      if (asks < ready) return [200, { id: 'v1', status: 'in_progress' }];
      return [200, { id: 'v1', ...end, ...(typeof end.unsigned_urls === 'function' ? { unsigned_urls: end.unsigned_urls() } : {}) }];
    }
    if (call.url.pathname === '/api/v1/videos/v1/content') return [200, Buffer.from('mp4'), 'video/mp4'];
    return [404, {}];
  };
}

test('OpenRouter requests carry app attribution alongside the key', async () => {
  seen.length = 0;
  reply = () => [200, { data: [{ b64_json: png(1024, 1024).toString('base64') }] }];
  await openrouter.run('image', { prompt: 'a lighthouse', out: 'lighthouse' }, ctx());

  reply = clip(2, { status: 'completed', urls: ['https://storage.vendor.example/signed.mp4'], unsigned_urls: () => [`${base}/api/v1/videos/v1/content?index=0`] });
  const context = ctx({}, 'bytedance/seedance-2.6');
  const made = await openrouter.run('video', { prompt: 'a lighthouse', out: 'lighthouse', duration: 5 }, context);
  await renewResult(made.receipt, context);

  assert.deepEqual(seen.map((c) => [c.method, c.url.pathname]), [
    ['POST', '/api/v1/images'], ['POST', '/api/v1/videos'],
    ['GET', '/api/v1/videos/v1'], ['GET', '/api/v1/videos/v1'],
    ['GET', '/api/v1/videos/v1/content'], ['GET', '/api/v1/videos/v1'],
  ]);
  for (const c of seen) {
    assert.equal(c.headers.authorization, `Bearer ${KEY}`);
    assert.equal(c.headers['http-referer'], 'https://openfilm.dev');
    assert.equal(c.headers['x-title'], 'OpenFilm');
  }
});

test('a picture: the model, the prompt and the shape, with the key; landed as it came, with what it cost', async () => {
  seen.length = 0;
  reply = () => [200, { data: [{ b64_json: png(1536, 1024).toString('base64'), media_type: 'image/png' }], usage: { cost: 0.04 } }];
  const result = await openrouter.run('image', { prompt: 'a red door', ratio: '3:2', out: 'door' }, ctx({}, 'google/gemini-nano-banana-2.1'));
  assert.equal(seen[0].url.pathname, '/api/v1/images');
  assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual(JSON.parse(seen[0].body), { model: 'google/gemini-nano-banana-2.1', prompt: 'a red door', aspect_ratio: '3:2', n: 1 });
  assert.equal(result.files[0].path, 'assets/image/door.png');
  assert.equal(result.index[0].w, 1536);
  assert.equal(result.receipt.usd, 0.04);
  assert.equal(result.receipt.model, 'google/gemini-nano-banana-2.1');
});

test('quality and transparency go to the model that has them, and are said to be left out by the others', async () => {
  seen.length = 0;
  reply = () => [200, { data: [{ b64_json: png(1024, 1024).toString('base64') }] }];
  await openrouter.run('image', { prompt: 'a logo', ratio: '1:1', quality: 'high', transparent: true, out: 'logo' }, ctx({}, 'openai/gpt-image-2.5-flare'));
  assert.deepEqual(JSON.parse(seen[0].body), { model: 'openai/gpt-image-2.5-flare', prompt: 'a logo', n: 1, size: '1024x1024', quality: 'high', background: 'transparent', output_format: 'png' });
  const other = await openrouter.run('image', { prompt: 'a logo', quality: 'high', transparent: true, out: 'logo' }, ctx({}, 'google/gemini-3-pro-image'));
  assert.equal(JSON.parse(seen[1].body).quality, undefined);
  assert.equal(other.receipt.notes.length, 2);
  await assert.rejects(openrouter.run('image', { prompt: 'x', ratio: '5:1', out: 'x' }, ctx()), /--ratio is one of/);
});

test('GPT Image 2.6, the default: every quality, the exact pixels of a size, reference pictures; a mask is OpenAI\'s own', async () => {
  seen.length = 0;
  reply = () => [200, { data: [{ b64_json: png(2720, 1536).toString('base64') }], usage: { cost: 0.09376 } }];
  const files = { 'assets/image/room.png': png(64, 64) };
  const result = await openrouter.run('image', { prompt: 'a harbor', ratio: '16:9', quality: 'xhigh', size: '2k', ref: ['assets/image/room.png'], out: 'harbor' }, ctx(files));
  const body = JSON.parse(seen[0].body);
  assert.deepEqual({ ...body, input_references: body.input_references.length }, { model: 'openai/gpt-image-2.6-flare', prompt: 'a harbor', n: 1, size: '2720x1536', quality: 'xhigh', input_references: 1 });
  assert.match(body.input_references[0].image_url.url, /^data:image\/png;base64,/);
  assert.deepEqual([result.receipt.quality, result.receipt.usd], ['xhigh', 0.09376]);
  /* another maker's model is asked for the size's tier */
  await openrouter.run('image', { prompt: 'a harbor', ratio: '16:9', size: '4k', out: 'h2' }, ctx({}, 'google/gemini-3-pro-image'));
  assert.deepEqual([JSON.parse(seen[1].body).aspect_ratio, JSON.parse(seen[1].body).size], ['16:9', '4K']);
  await assert.rejects(openrouter.run('image', { prompt: 'x', ref: ['assets/image/room.png'], mask: 'assets/image/room.png', out: 'x' }, ctx(files)), /--mask: redrawing part of a picture is OpenAI's own/);
});

test('a clip from a first and last frame: submitted, asked after until done, its file fetched with the key', async () => {
  seen.length = 0;
  reply = clip();
  const frame = new Uint8Array([1, 2, 3]);
  const result = await openrouter.run('video', { prompt: 'a cat walks', 'first-frame': 'assets/image/a.png', 'last-frame': 'assets/image/b.png', duration: 20, 'aspect-ratio': '16:9', out: 'cat' },
    ctx({ 'assets/image/a.png': frame, 'assets/image/b.png': frame }));
  const body = JSON.parse(seen[0].body);
  assert.equal(body.model, 'bytedance/seedance-2.0-fast');
  assert.equal(body.duration, 15, 'Seedance makes up to 15 s');
  assert.equal(body.resolution, '720p');
  assert.equal(body.aspect_ratio, '16:9');
  assert.deepEqual(body.frame_images.map((f) => [f.frame_type, f.image_url.url]), [['first_frame', 'data:image/png;base64,AQID'], ['last_frame', 'data:image/png;base64,AQID']]);
  assert.ok(seen.slice(1).every((c) => c.headers.authorization === `Bearer ${KEY}`));
  assert.equal(seen.at(-1).url.pathname, '/api/v1/videos/v1/content');
  assert.equal(Buffer.from(result.files[0].bytes).toString(), 'mp4');
  assert.equal(result.index[0].dur, 15);
  assert.equal(result.receipt.usd, 0.42);
  assert.match(result.receipt.notes[0], /4 to 15 second clips: 15 s/);
});

test('each model\'s lengths and shapes: Gemini Omni makes 3 to 15 s, 10 between two frames, wide or tall; Kling takes no reference pictures', async () => {
  seen.length = 0;
  reply = clip(1);
  const omni = await openrouter.run('video', { prompt: 'rain', duration: 20, 'aspect-ratio': '1:1', resolution: '360p', out: 'rain' }, ctx({}, 'google/gemini-omni-1.2-flash'));
  assert.deepEqual([JSON.parse(seen[0].body).duration, JSON.parse(seen[0].body).aspect_ratio, JSON.parse(seen[0].body).resolution], [15, '16:9', '360p']);
  assert.equal(omni.index[0].dur, 15);
  seen.length = 0;
  const pictures = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => [`assets/image/${n}.png`, new Uint8Array([1])]));
  const framed = await openrouter.run('video', { prompt: 'rain', duration: 12, 'first-frame': 'assets/image/a.png', 'last-frame': 'assets/image/b.png', out: 'rain' }, ctx(pictures, 'google/gemini-omni-1.2-flash'));
  assert.equal(JSON.parse(seen[0].body).duration, 10);
  assert.match(framed.receipt.notes.join(' '), /3 to 10 second clips between two frames: 10 s/);
  seen.length = 0;
  const refs = await openrouter.run('video', { prompt: 'rain', 'input-reference': Object.keys(pictures), out: 'rain' }, ctx(pictures, 'google/gemini-omni-1.2-flash'));
  assert.equal(JSON.parse(seen[0].body).input_references.length, 6);
  assert.match(refs.receipt.notes.join(' '), /takes 6 reference pictures/);
  await assert.rejects(openrouter.run('video', { prompt: 'rain', voice: 'assets/audio/v.wav', out: 'rain' }, ctx({}, 'google/gemini-omni-1.2-flash')), /Gemini Omni here takes no voice/);
  seen.length = 0;
  const hailuo = await openrouter.run('video', { prompt: 'rain', 'input-reference': ['assets/image/a.png'], out: 'rain' }, ctx({ 'assets/image/a.png': new Uint8Array([1]) }, 'minimax/hailuo-3-max'));
  assert.equal(JSON.parse(seen[0].body).input_references, undefined);
  assert.match(hailuo.receipt.notes.join(' '), /no reference pictures/);
  seen.length = 0;
  await openrouter.run('video', { prompt: 'rain', 'input-reference': ['assets/image/a.png'], out: 'rain' }, ctx({ 'assets/image/a.png': new Uint8Array([1]) }, 'bytedance/seedance-2.0'));
  assert.equal(JSON.parse(seen[0].body).input_references.length, 1);
  assert.equal(JSON.parse(seen[0].body).generate_audio, true);
  /* the size asked, when the model makes it; else its nearest, said */
  seen.length = 0;
  await openrouter.run('video', { prompt: 'rain', resolution: '1080p', out: 'rain' }, ctx({}, 'bytedance/seedance-2.0'));
  assert.equal(JSON.parse(seen[0].body).resolution, '1080p');
  seen.length = 0;
  const max = await openrouter.run('video', { prompt: 'rain', resolution: '720p', out: 'rain' }, ctx({}, 'minimax/hailuo-3-max'));
  assert.equal(JSON.parse(seen[0].body).resolution, '768p');
  assert.match(max.receipt.notes.join(' '), /makes 480p, 768p: 768p/);
  /* Seedance 2.6 makes no 480p */
  seen.length = 0;
  const seedance = await openrouter.run('video', { prompt: 'rain', resolution: '480p', out: 'rain' }, ctx({}, 'bytedance/seedance-2.6'));
  assert.deepEqual([JSON.parse(seen[0].body).model, JSON.parse(seen[0].body).resolution], ['bytedance/seedance-2.6', '720p']);
  assert.match(seedance.receipt.notes.join(' '), /makes 720p, 1080p: 720p/);
  /* Hailuo 3 Max makes its sound unasked, at 768p: none is asked for */
  seen.length = 0;
  await openrouter.run('video', { prompt: 'rain', out: 'rain' }, ctx({}, 'minimax/hailuo-3-max'));
  assert.deepEqual([JSON.parse(seen[0].body).generate_audio, JSON.parse(seen[0].body).resolution], [undefined, '768p']);
});

test('a clip that failed says why; the key goes only to OpenRouter\'s own addresses', async () => {
  reply = clip(1, { status: 'failed', error: 'Content policy violation' });
  await assert.rejects(openrouter.run('video', { prompt: 'x', out: 'x' }, ctx()), (e) => /could not make it: Content policy violation/.test(e.message) && e.rejected === true);
  reply = clip(1, { status: 'completed', unsigned_urls: () => ['https://elsewhere.example/v.mp4'] });
  await assert.rejects(openrouter.run('video', { prompt: 'x', out: 'x' }, ctx()), /not its own; your key was not sent there/);
});

test('a job taken is asked after again when OpenRouter is away for a moment', async () => {
  seen.length = 0;
  const usual = clip(2);
  let away = 2;
  reply = (call) => call.method === 'GET' && away-- > 0 ? [502, {}] : usual(call);
  const made = await openrouter.run('video', { prompt: 'x', out: 'x' }, ctx());
  assert.equal(Buffer.from(made.files[0].bytes).toString(), 'mp4');
  assert.equal(seen.filter((c) => c.method === 'POST').length, 1);
});

test('mischief requires a single first frame, while Grok can also start from text', async () => {
  seen.length = 0;
  reply = clip(1);
  const files = { 'assets/image/a.png': png(854, 480) };
  const args = { prompt: 'a red ball rolls', out: 'ball', 'first-frame': 'assets/image/a.png' };
  const mischief = ctx(files, 'tbc/mischief-1');
  await assert.rejects(openrouter.run('video', { prompt: args.prompt, out: args.out }, mischief), /requires a starting picture/);
  assert.equal(seen.length, 0);
  const silent = await openrouter.run('video', { ...args, duration: 4, 'aspect-ratio': '9:16' }, mischief);
  const tbcBody = JSON.parse(seen[0].body);
  assert.deepEqual([tbcBody.duration, tbcBody.aspect_ratio, tbcBody.generate_audio], [5, '16:9', undefined]);
  assert.deepEqual(tbcBody.frame_images.map((f) => f.frame_type), ['first_frame']);
  assert.equal(silent.index[0].hasAudio, false);

  seen.length = 0;
  const grok = ctx(files, 'x-ai/grok-imagine-video-1.5-lite');
  await assert.rejects(openrouter.run('video', { ...args, 'last-frame': args['first-frame'] }, grok), /takes only a first frame/);
  assert.equal(seen.length, 0);
  const withSound = await openrouter.run('video', { prompt: args.prompt, out: args.out, duration: 1, resolution: '1080p' }, grok);
  const grokBody = JSON.parse(seen[0].body);
  assert.deepEqual([grokBody.duration, grokBody.resolution, grokBody.frame_images, grokBody.generate_audio], [1, '1080p', undefined, undefined]);
  assert.equal(withSound.index[0].hasAudio, true);
});

test('HeyGen sends video, picture and audio references together and keeps the text and first-frame modes', async () => {
  const model = 'heygen/heygen-video-1';
  const video = 'assets/source video.mp4';
  const picture = 'assets/replacement.png';
  const voice = 'assets/voice.wav';
  const files = Object.fromEntries([video, picture, voice].map((p) => [p, Uint8Array.of(1, 2, 3)]));
  const movie = Buffer.alloc(36);
  movie.writeUInt32BE(36, 0);
  movie.write('moov', 4);
  movie.writeUInt32BE(28, 8);
  movie.write('mvhd', 12);
  movie.writeUInt32BE(1000, 28);
  movie.writeUInt32BE(15267, 32);
  files[video] = movie;
  const runCtx = { ...ctx(files, model), root: '', link: async (/** @type {string} */ path) => `https://relay.example/${encodeURIComponent(path)}` };
  const args = { prompt: 'Keep the camera move and use the person in the reference image', out: 'scene' };
  seen.length = 0;
  reply = clip(1);
  const made = await openrouter.run('video', { ...args, video, 'input-reference': [picture], voice, duration: 22 }, runCtx);
  const mixed = JSON.parse(seen[0].body);
  assert.equal(made.receipt.referenceSeconds, 15);
  assert.equal(mixed.duration, 15);
  assert.equal(mixed.frame_images, undefined);
  assert.equal(mixed.generate_audio, undefined);
  assert.deepEqual(mixed.input_references, [
    { type: 'video_url', video_url: { url: await runCtx.link(video) } },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } },
    { type: 'audio_url', audio_url: { url: await runCtx.link(voice) } },
  ]);
  seen.length = 0;
  await openrouter.run('video', { ...args, video }, runCtx);
  assert.deepEqual(JSON.parse(seen[0].body).input_references.map((r) => r.type), ['video_url']);
  seen.length = 0;
  await openrouter.run('video', { ...args, 'first-frame': picture, duration: 22 }, runCtx);
  /* longer than 15 s needs a prompt enhancement, which is not asked for */
  assert.equal(JSON.parse(seen[0].body).duration, 15);
  assert.deepEqual(JSON.parse(seen[0].body).frame_images.map((r) => r.frame_type), ['first_frame']);
  seen.length = 0;
  await assert.rejects(openrouter.run('video', { ...args, voice }, runCtx), /needs a reference image or video/);
  await assert.rejects(openrouter.run('video', { ...args, 'first-frame': picture, 'last-frame': picture }, runCtx), /takes only a first frame/);
  assert.equal(seen.length, 0);
});

test('Wan 3.0, HappyWan and H3 submit each connected video, image and audio reference', async () => {
  const videos = ['assets/a.mp4', 'assets/b.mp4'];
  const picture = 'assets/character.jpg';
  const audio = 'assets/voice.wav';
  const files = Object.fromEntries([...videos, picture, audio].map((path) => [path, Uint8Array.of(1, 2, 3)]));
  const args = { out: 'scene', prompt: 'Use the character and match the two clips', video: videos, 'input-reference': [picture], voice: audio };
  reply = clip(1);
  for (const model of ['alibaba/wan-3.0', 'alibaba/happywan', 'minimax/hailuo-3']) {
    seen.length = 0;
    const runCtx = { ...ctx(files, model), root: '', link: async (path) => `https://relay.example/${path}` };
    assert.ok(videoModelSpec(model, true).clip >= videos.length);
    assert.equal(videoModelSpec(model).clip, undefined);
    await openrouter.run('video', args, runCtx);
    const body = JSON.parse(seen[0].body);
    assert.equal(body.frame_images, undefined);
    assert.deepEqual(body.input_references, [
      ...videos.map((path) => ({ type: 'video_url', video_url: { url: `https://relay.example/${path}` } })),
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AQID' } },
      { type: 'audio_url', audio_url: { url: `https://relay.example/${audio}` } },
    ]);
  }
});

test('HappyWan makes 2 to 45 s, 21:9 too, between a first and a last frame, from up to 50 pictures, 10 clips and 10 recordings', async () => {
  const model = 'alibaba/happywan';
  assert.deepEqual(videoModelSpec(model, true), {
    ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], seconds: [2, 45], refs: 50, frames: true, voice: 10, clip: 10,
    sizes: ['480p', '720p', '1080p'], defaultResolution: '720p',
  });
  const frame = new Uint8Array([1, 2, 3]);
  reply = clip(1);
  seen.length = 0;
  await openrouter.run('video', { prompt: 'a long walk', 'first-frame': 'assets/a.png', 'last-frame': 'assets/b.png', duration: 60, 'aspect-ratio': '21:9', out: 'walk' },
    ctx({ 'assets/a.png': frame, 'assets/b.png': frame }, model));
  const body = JSON.parse(seen[0].body);
  assert.deepEqual([body.model, body.duration, body.aspect_ratio, body.resolution], [model, 45, '21:9', '720p']);
  assert.deepEqual(body.frame_images.map((f) => f.frame_type), ['first_frame', 'last_frame']);
  assert.equal(openrouter.models.video.some((m) => m.id === 'alibaba/wan-3.0-prime'), false);
  /* reference clips: 45 s of them in all */
  const movie = (/** @type {number} */ seconds) => {
    const bytes = Buffer.alloc(36);
    bytes.writeUInt32BE(36, 0);
    bytes.write('moov', 4);
    bytes.writeUInt32BE(28, 8);
    bytes.write('mvhd', 12);
    bytes.writeUInt32BE(1000, 28);
    bytes.writeUInt32BE(seconds * 1000, 32);
    return bytes;
  };
  const clips = { 'assets/a.mp4': movie(30), 'assets/b.mp4': movie(15), 'assets/c.mp4': movie(16) };
  const runCtx = { ...ctx(clips, model), root: '', link: async (/** @type {string} */ path) => `https://relay.example/${path}` };
  seen.length = 0;
  await openrouter.run('video', { prompt: 'follow them', video: ['assets/a.mp4', 'assets/b.mp4'], out: 'walk' }, runCtx);
  assert.equal(JSON.parse(seen[0].body).input_references.length, 2);
  seen.length = 0;
  await assert.rejects(openrouter.run('video', { prompt: 'follow them', video: ['assets/a.mp4', 'assets/c.mp4'], out: 'walk' }, runCtx), /up to 45 s of reference video in total/);
  assert.equal(seen.length, 0);
});

test('Muse Video 2 makes 4 to 30 s at 720p with its own sound, from up to 20 pictures, 5 clips and 5 recordings; a first frame is one of its pictures', async () => {
  const model = 'meta/muse-video-2';
  assert.deepEqual(videoModelSpec(model, true), {
    ratios: ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9'], seconds: [4, 30], refs: 20, frames: false, voice: 5, clip: 5,
    sizes: ['720p'], defaultResolution: '720p',
  });
  /* with your own key, no clip or recording: OpenRouter takes them from a web address only */
  assert.deepEqual([videoModelSpec(model).clip, videoModelSpec(model).voice], [undefined, undefined]);
  const picture = new Uint8Array([1, 2, 3]);
  reply = clip(1);
  seen.length = 0;
  const made = await openrouter.run('video', { prompt: 'a lighthouse at dusk', 'first-frame': 'assets/a.png', 'last-frame': 'assets/b.png', 'input-reference': ['assets/c.png'],
    duration: 60, 'aspect-ratio': '21:9', resolution: '1080p', out: 'dusk' }, ctx({ 'assets/a.png': picture, 'assets/b.png': picture, 'assets/c.png': picture }, model));
  const body = JSON.parse(seen[0].body);
  assert.deepEqual([body.model, body.duration, body.aspect_ratio, body.resolution], [model, 30, '21:9', '720p']);
  assert.equal(body.frame_images, undefined, 'it takes no frames');
  assert.equal(body.generate_audio, undefined, 'it always makes sound, and takes no switch for it');
  assert.equal(body.input_references.length, 2, 'the first frame, then the reference picture');
  assert.match(made.receipt.notes.join(' '), /--first-frame: Muse Video 2 takes no frames: it was given as a reference picture/);
  assert.match(made.receipt.notes.join(' '), /--last-frame: Muse Video 2 takes no frames: it was left out/);
  assert.equal(made.index[0].hasAudio, true);
  /* reference clips: each 4 s at least, 30 s in all, sent with its pictures and recordings */
  const movie = (/** @type {number} */ seconds) => {
    const bytes = Buffer.alloc(36);
    bytes.writeUInt32BE(36, 0);
    bytes.write('moov', 4);
    bytes.writeUInt32BE(28, 8);
    bytes.write('mvhd', 12);
    bytes.writeUInt32BE(1000, 28);
    bytes.writeUInt32BE(seconds * 1000, 32);
    return bytes;
  };
  const files = { 'assets/a.mp4': movie(20), 'assets/b.mp4': movie(10), 'assets/c.mp4': movie(3), 'assets/d.mp4': movie(11), 'assets/c.png': picture, 'assets/voice.wav': picture };
  const runCtx = { ...ctx(files, model), root: '', link: async (/** @type {string} */ path) => `https://relay.example/${path}` };
  seen.length = 0;
  await openrouter.run('video', { prompt: 'restyle @Video1 as @Image1, in the voice of @Audio1', video: ['assets/a.mp4', 'assets/b.mp4'], 'input-reference': ['assets/c.png'], voice: 'assets/voice.wav', out: 'restyled' }, runCtx);
  assert.deepEqual(JSON.parse(seen[0].body).input_references.map((/** @type {any} */ r) => r.type), ['video_url', 'video_url', 'image_url', 'audio_url']);
  seen.length = 0;
  await assert.rejects(openrouter.run('video', { prompt: 'p', video: ['assets/c.mp4'], out: 'x' }, runCtx), /reference clips of 4 to 30 s, and assets\/c\.mp4 is 3 s/);
  await assert.rejects(openrouter.run('video', { prompt: 'p', video: ['assets/a.mp4', 'assets/d.mp4'], out: 'x' }, runCtx), /up to 30 s of reference video in total/);
  assert.equal(seen.length, 0);
});

test('HeyGen relays oversized JPEGs in mixed references and in the first-frame mode', async () => {
  const video = 'assets/source video.mp4';
  const photo = 'assets/large reference.jpg';
  const bytes = Uint8Array.of(1, 2, 3);
  const model = ctx({ [video]: bytes, [photo]: new Uint8Array(9_568_256) }, 'heygen/heygen-video-1');
  const linked = [];
  const runCtx = { ...model, root: '', link: async (/** @type {string} */ path) => {
    linked.push(path);
    return `https://relay.example/${encodeURIComponent(path)}`;
  } };
  const args = { prompt: 'Use the reference picture', out: 'scene' };
  reply = clip(1);
  seen.length = 0;
  await openrouter.run('video', { ...args, video, 'input-reference': [photo] }, runCtx);
  assert.deepEqual(linked, [video, photo]);
  assert.deepEqual(JSON.parse(seen[0].body).input_references[1], {
    type: 'image_url', image_url: { url: 'https://relay.example/assets%2Flarge%20reference.jpg' },
  });
  seen.length = 0;
  await openrouter.run('video', { ...args, 'first-frame': photo }, runCtx);
  assert.equal(JSON.parse(seen[0].body).frame_images[0].image_url.url, 'https://relay.example/assets%2Flarge%20reference.jpg');
  seen.length = 0;
  await assert.rejects(openrouter.run('video', { ...args, 'input-reference': [photo] }, model), /limits inline images to 5 MB/);
  assert.equal(seen.length, 0);
});

test('a person speaks the words of the prompt with the clip\'s own sound: --voice is whose voice, a reference beside the picture; --audio is fal\'s', async () => {
  seen.length = 0;
  reply = clip();
  const files = { 'assets/image/host.png': new Uint8Array([1, 2, 3]), 'assets/audio/vo/voice.wav': new Uint8Array([4, 5, 6]) };
  /* Seedance fetches a recording from a web address only: the run's own temporary one */
  const linked = [];
  const withLink = { ...ctx(files), link: async (/** @type {string} */ path) => { linked.push(path); return `https://relay.example/${path}?sig=1`; } };
  const result = await openrouter.run('video', { prompt: 'He says: "此刻海上有多少艘船？"', 'first-frame': 'assets/image/host.png', voice: 'assets/audio/vo/voice.wav', out: 'host' }, withLink);
  const body = JSON.parse(seen[0].body);
  assert.equal(body.generate_audio, true);
  assert.equal(body.frame_images, undefined, 'with a voice, the clip is made from references');
  assert.deepEqual(body.input_references.map((r) => r.type), ['image_url', 'audio_url']);
  assert.equal(body.input_references[1].audio_url.url, 'https://relay.example/assets/audio/vo/voice.wav?sig=1');
  assert.match(body.input_references[0].image_url.url, /^data:image\/png;base64,/, 'a picture still goes inline');
  assert.deepEqual(linked, ['assets/audio/vo/voice.wav']);
  assert.equal(result.index[0].from.voice, 'assets/audio/vo/voice.wav');
  /* with your own key there is no such address: said, and nothing is sent */
  seen.length = 0;
  await assert.rejects(openrouter.run('video', { prompt: 'p', voice: 'assets/audio/vo/voice.wav', out: 'x' }, withLink), /needs a reference image or video/);
  await assert.rejects(openrouter.run('video', { prompt: 'p', 'first-frame': 'assets/image/host.png', voice: 'assets/audio/vo/voice.wav', out: 'x' }, ctx(files)), /--voice: Seedance at OpenRouter takes a recording only from a web address.*can't be done here.*pull request/);
  assert.equal(seen.length, 0);
  await assert.rejects(openrouter.run('video', { prompt: 'p', voice: 'assets/audio/vo/voice.wav', out: 'x' }, ctx(files, 'minimax/hailuo-3-max')), /Seedance takes one/);
  await assert.rejects(openrouter.run('video', { prompt: 'p', audio: 'assets/audio/vo/voice.wav', out: 'x' }, ctx(files)), /fal's \(OmniHuman, Kling Avatar\), with your own fal key/);
});

test('a clip edited or continued (Gemini Omni): sent as a video reference with its own length, unless one is asked; the made length as the file says', async () => {
  const root = mkdtempSync(join(tmpdir(), 'omni-clip-'));
  mkdirSync(join(root, 'assets/video'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=64x64:d=4', '-pix_fmt', 'yuv420p', join(root, 'assets/video/take.mp4')]);
  const take = new Uint8Array(readFileSync(join(root, 'assets/video/take.mp4')));
  const files = { 'assets/video/take.mp4': take, 'assets/image/a.png': new Uint8Array([1]) };
  const made = clip(1);
  /* the clip made back is the 4 s one, so its own length and size are read from it */
  reply = (call) => call.url.pathname === '/api/v1/videos/v1/content' ? [200, Buffer.from(take), 'video/mp4'] : made(call);
  seen.length = 0;
  const edited = await openrouter.run('video', { prompt: 'make the cup red', video: 'assets/video/take.mp4', 'first-frame': 'assets/image/a.png', 'input-reference': ['assets/image/a.png'], out: 'take-2' },
    { ...ctx(files, 'google/gemini-omni-1.2-flash'), root });
  const body = JSON.parse(seen[0].body);
  assert.deepEqual(body.input_references.map((r) => r.type), ['video_url', 'image_url']);
  assert.match(body.input_references[0].video_url.url, /^data:video\/mp4;base64,/);
  assert.equal(body.duration, 4, 'the clip\'s own length');
  assert.equal(body.frame_images, undefined);
  assert.equal(body.aspect_ratio, undefined, 'the clip keeps its shape');
  assert.deepEqual([edited.index[0].dur, edited.index[0].w, edited.index[0].h], [4, 64, 64]);
  assert.equal(edited.index[0].from.clip, 'assets/video/take.mp4');
  assert.match(edited.receipt.notes.join(' '), /--first-frame: Gemini Omni makes it from the clip/);
  seen.length = 0;
  await openrouter.run('video', { prompt: 'continue the scene', video: 'assets/video/take.mp4', duration: 6, out: 'more' }, { ...ctx(files, 'google/gemini-omni-1.2-flash'), root });
  assert.equal(JSON.parse(seen[0].body).duration, 6);
  await assert.rejects(openrouter.run('video', { prompt: 'p', video: 'assets/video/take.mp4', out: 'x' }, { ...ctx(files, 'minimax/hailuo-3-max'), root }), /--video: Hailuo here makes clips from a prompt and pictures\. Gemini Omni edits or continues a clip.*Seedance takes one as a reference/);
  /* Seedance takes a reference clip from a web address only: the run's own temporary one, or none with your own key */
  await assert.rejects(openrouter.run('video', { prompt: 'p', video: 'assets/video/take.mp4', out: 'x' }, { ...ctx(files, 'bytedance/seedance-2.0'), root }), /--video: Seedance at OpenRouter takes a clip only from a web address/);
  seen.length = 0;
  const linked = { ...ctx(files, 'bytedance/seedance-2.0-mini'), root, link: async (/** @type {string} */ path) => `https://relay.example/${path}?sig=1` };
  const followed = await openrouter.run('video', { prompt: 'follow its camera', video: 'assets/video/take.mp4', 'first-frame': 'assets/image/a.png', 'last-frame': 'assets/image/a.png', out: 'follow' }, linked);
  const ref = JSON.parse(seen[0].body);
  assert.deepEqual(ref.input_references.map((r) => r.type), ['video_url', 'image_url']);
  assert.equal(ref.input_references[0].video_url.url, 'https://relay.example/assets/video/take.mp4?sig=1');
  assert.equal(ref.frame_images, undefined, 'with a reference clip, the first frame is a reference picture');
  assert.equal(ref.duration, 5, 'as asked, not the reference clip\'s length');
  assert.match(followed.receipt.notes.join(' '), /--last-frame: Seedance made from a reference clip takes no last frame/);
  assert.equal(followed.index[0].from.clip, 'assets/video/take.mp4');
  rmSync(root, { recursive: true, force: true });
});

test('each picture model takes as many references and the sizes OpenRouter lists for it; HeyGen up to 15 s', () => {
  const spec = (kind, id) => openrouter.models[kind].find((m) => m.id === id).spec;
  assert.equal(spec('image', 'google/gemini-nano-banana-2.1').refs, 14);
  assert.equal(spec('image', 'black-forest-labs/flux-3-image').refs, 10);
  assert.deepEqual(spec('image', 'bytedance-seed/seedream-5-0-pro').sizes, ['1k', '2k']);
  assert.equal(spec('image', 'openai/gpt-image-2.6-flare').refs, 16);
  assert.deepEqual(spec('video', 'heygen/heygen-video-1').seconds, [5, 15]);
});

test('an accepted supplier job survives a restart and is recovered using GET requests only',async()=>{
  seen.length=0;
  reply=clip(1,{status:'completed',urls:['https://storage.vendor.example/original.mp4'],duration:5});
  const checkpoint={id:'v1',status:'queued',polling_url:`${base}/api/v1/videos/v1`};
  let saved;
  const result=await openrouter.run('video',{prompt:'a cloud',out:'original',duration:5},{...ctx({},'bytedance/seedance-2.6'),handOff:true,resume:checkpoint,checkpoint:async job=>{saved=job;}});
  assert.equal(saved.id,'v1');assert.equal(result.receipt.taskId,'v1');
  assert.ok(seen.length>0);assert.ok(seen.every(call=>call.method==='GET'));
});

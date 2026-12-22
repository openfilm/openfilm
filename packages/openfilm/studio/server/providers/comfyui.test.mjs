import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import comfyui, { comfyuiRoute, graphOf, madeFile, polling, readWorkflow, sizeFor, specOf } from './comfyui.mjs';
import { runGet, services } from '../get.mjs';
import { wav } from './common.mjs';
import { spawnSync } from 'node:child_process';
import { json } from '../http.mjs';

polling.ms = 5;

/** Wan 2.2's picture-to-clip template, as ComfyUI exports it (Workflow → Export (API)). */
const WAN_I2V = {
  3: { class_type: 'KSampler', inputs: { seed: 123, steps: 20, cfg: 5, sampler_name: 'uni_pc', scheduler: 'simple', denoise: 1, model: ['48', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['55', 0] } },
  6: { class_type: 'CLIPTextEncode', inputs: { text: 'a cat', clip: ['38', 0] }, _meta: { title: 'CLIP Text Encode (Positive Prompt)' } },
  7: { class_type: 'CLIPTextEncode', inputs: { text: 'blurry, static', clip: ['38', 0] }, _meta: { title: 'CLIP Text Encode (Negative Prompt)' } },
  8: { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['39', 0] } },
  37: { class_type: 'UNETLoader', inputs: { unet_name: 'wan2.2_ti2v_5B_fp16.safetensors', weight_dtype: 'default' } },
  38: { class_type: 'CLIPLoader', inputs: { clip_name: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', type: 'wan', device: 'default' } },
  39: { class_type: 'VAELoader', inputs: { vae_name: 'wan2.2_vae.safetensors' } },
  48: { class_type: 'ModelSamplingSD3', inputs: { shift: 8, model: ['37', 0] } },
  55: { class_type: 'Wan22ImageToVideoLatent', inputs: { width: 1280, height: 704, length: 121, batch_size: 1, vae: ['39', 0], start_image: ['56', 0] } },
  56: { class_type: 'LoadImage', inputs: { image: 'example.png' } },
  57: { class_type: 'CreateVideo', inputs: { fps: 24, images: ['8', 0] } },
  58: { class_type: 'SaveVideo', inputs: { filename_prefix: 'video/ComfyUI', format: 'auto', codec: 'auto', video: ['57', 0] } },
};

/** FLUX's prompt-to-picture template: a guider, not a sampler's positive, takes its conditioning. */
const FLUX = {
  6: { class_type: 'CLIPTextEncode', inputs: { text: 'a fox', clip: ['11', 0] } },
  8: { class_type: 'VAEDecode', inputs: { samples: ['13', 0], vae: ['10', 0] } },
  9: { class_type: 'SaveImage', inputs: { filename_prefix: 'ComfyUI', images: ['8', 0] } },
  13: { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['25', 0], guider: ['22', 0], sampler: ['16', 0], sigmas: ['17', 0], latent_image: ['27', 0] } },
  22: { class_type: 'BasicGuider', inputs: { model: ['30', 0], conditioning: ['26', 0] } },
  25: { class_type: 'RandomNoise', inputs: { noise_seed: 42 } },
  26: { class_type: 'FluxGuidance', inputs: { guidance: 3.5, conditioning: ['6', 0] } },
  27: { class_type: 'EmptySD3LatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } },
  30: { class_type: 'ModelSamplingFlux', inputs: { max_shift: 1.15, base_shift: 0.5, width: 1024, height: 1024, model: ['12', 0] } },
};

/** Wan 2.1's first-and-last-frame template, the end frame's Load Image numbered first. */
const WAN_FLF = {
  3: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 6, sampler_name: 'uni_pc', scheduler: 'simple', denoise: 1, model: ['54', 0], positive: ['83', 0], negative: ['83', 1], latent_image: ['83', 2] } },
  6: { class_type: 'CLIPTextEncode', inputs: { text: 'she turns', clip: ['38', 0] } },
  7: { class_type: 'CLIPTextEncode', inputs: { text: 'low quality', clip: ['38', 0] } },
  51: { class_type: 'LoadImage', inputs: { image: 'end.png' } },
  52: { class_type: 'LoadImage', inputs: { image: 'start.png' } },
  83: { class_type: 'WanFirstLastFrameToVideo', inputs: { width: 720, height: 1280, length: 81, batch_size: 1, positive: ['6', 0], negative: ['7', 0], vae: ['39', 0], start_image: ['52', 0], end_image: ['51', 0] } },
  60: { class_type: 'SaveAnimatedWEBP', inputs: { filename_prefix: 'ComfyUI', fps: 16, lossless: false, quality: 90, method: 'default', images: ['8', 0] } },
};

test('what a workflow takes and makes is read from it', () => {
  const wan = readWorkflow(graphOf(WAN_I2V));
  assert.equal(wan.kind, 'video');
  assert.deepEqual(wan.prompt, [{ id: '6', input: 'text' }]);
  assert.deepEqual(wan.pictures, ['56']);
  assert.deepEqual(wan.size, { width: 1280, height: 704 });
  assert.deepEqual(wan.sized, ['55']);
  assert.equal(wan.seconds, 5);
  assert.deepEqual(wan.seeds, [{ id: '3', input: 'seed' }]);
  assert.deepEqual(specOf(wan), { ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'], refs: 0, frames: 'first-required', only: [5] });

  const flux = readWorkflow(graphOf(FLUX));
  assert.equal(flux.kind, 'image');
  assert.deepEqual(flux.prompt, [{ id: '6', input: 'text' }]);
  assert.deepEqual(flux.sized, ['27', '30']);
  assert.deepEqual(flux.seeds, [{ id: '25', input: 'noise_seed' }]);
  assert.deepEqual(specOf(flux), { ratios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'], refs: 0 });

  /* the start frame first, whatever their numbers; its frame rate its save node's */
  const flf = readWorkflow(graphOf(WAN_FLF));
  assert.deepEqual(flf.pictures, ['52', '51']);
  assert.equal(flf.last, true);
  assert.equal(flf.seconds, 5.1);
  assert.equal(specOf(flf).frames, true);

  /* {prompt} written in the workflow is where the prompt goes, and only there */
  const marked = readWorkflow(graphOf({ ...FLUX, 6: { class_type: 'CLIPTextEncode', inputs: { text: 'film still, {prompt}', clip: ['11', 0] } } }));
  assert.deepEqual(marked.prompt, [{ id: '6', input: 'text', mark: true }]);
});

test('a workflow that is not one in the API format says how to get one', () => {
  assert.throws(() => graphOf({ nodes: [], links: [], version: 0.4 }), { message: /Export \(API\)/, code: 'saved' });
  assert.throws(() => graphOf('{nope'), { message: /not JSON/, code: 'not-workflow' });
  assert.throws(() => graphOf({ a: 1 }), { message: /API format/, code: 'not-workflow' });
  assert.throws(() => readWorkflow(graphOf({ 1: { class_type: 'CLIPTextEncode', inputs: { text: 'x' } } })), /saves nothing/);
  /* a request that carries one is read as it */
  assert.equal(Object.keys(graphOf({ prompt: FLUX, client_id: 'x' })).length, Object.keys(FLUX).length);
});

test('a shape asked keeps the workflow\'s pixels, on its sizes\' multiple', () => {
  assert.deepEqual(sizeFor('16:9', { width: 1024, height: 1024 }, 16), { width: 1360, height: 768 });
  assert.deepEqual(sizeFor('1080:1920', { width: 1280, height: 704 }, 16), { width: 704, height: 1264 });
  assert.equal(sizeFor('wide', { width: 1, height: 1 }, 16), null);
});

test('what a run saved is found among its outputs: the saved one, of its kind', () => {
  const entry = { outputs: {
    9: { images: [{ filename: 'preview.png', subfolder: '', type: 'temp' }, { filename: 'out.png', subfolder: 'a', type: 'output' }] },
    58: { images: [{ filename: 'clip.webp', subfolder: '', type: 'output' }], gifs: [{ filename: 'clip.mp4', subfolder: 'video', type: 'output', format: 'video/h264-mp4' }], animated: [true] },
  } };
  assert.deepEqual(madeFile(entry, 'image'), { filename: 'out.png', subfolder: 'a', type: 'output' });
  assert.deepEqual(madeFile(entry, 'video'), { filename: 'clip.mp4', subfolder: 'video', type: 'output' });
  assert.equal(madeFile({ outputs: {} }, 'video'), null);
});

/** A PNG's first bytes, as wide and as tall as asked (what imageSize reads). */
const png = (w, h) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = 2;
  return b;
};

/**
 * A ComfyUI that takes workflows and keeps what it was sent; `history` says what a prompt's history is when asked
 * (null: still running).
 */
async function fakeComfy(t, { history = () => null, refuse = null, beforeReply, audio } = {}) {
  const sent = { prompts: [], uploads: [], deleted: [], interrupted: [] };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const reply = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (url.pathname === '/system_stats') return reply(200, { system: { comfyui_version: '0.3.75' }, devices: [{ name: 'cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync', type: 'cuda', vram_total: 25e9 }] });
    if (url.pathname === '/upload/image') {
      const name = /filename="([^"]+)"/.exec(body.toString('latin1'))?.[1];
      sent.uploads.push(name);
      return reply(200, { name, subfolder: '', type: 'input' });
    }
    if (url.pathname === '/prompt') {
      if (refuse) return reply(400, refuse);
      sent.prompts.push(JSON.parse(body.toString('utf8')));
      await beforeReply?.();
      return reply(200, { prompt_id: `p${sent.prompts.length}`, number: 1, node_errors: {} });
    }
    if (url.pathname.startsWith('/history/')) {
      const id = decodeURIComponent(url.pathname.slice('/history/'.length));
      const entry = history(id, sent);
      return reply(200, entry ? { [id]: entry } : {});
    }
    if (url.pathname === '/queue' && req.method === 'GET') return reply(200, { queue_running: [], queue_pending: sent.prompts.map((_, i) => [i, `p${i + 1}`, {}, {}, []]) });
    if (url.pathname === '/queue') { sent.deleted.push(...JSON.parse(body.toString('utf8')).delete); return reply(200, {}); }
    if (url.pathname === '/interrupt') { sent.interrupted.push(JSON.parse(body.toString('utf8')).prompt_id); return reply(200, {}); }
    if (url.pathname === '/view') {
      const file = url.searchParams.get('filename');
      res.writeHead(200);
      if (audio && url.searchParams.get('subfolder') === 'sound') return res.end(audio);
      return res.end(file.endsWith('.png') ? png(1360, 768) : Buffer.from('not really an mp4'));
    }
    reply(404, {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, sent };
}

/** A shared home of its own with these workflows, and ComfyUI said to be at `url`. */
function home(t, url, workflows) {
  const dir = mkdtempSync(join(tmpdir(), 'of-comfyui-'));
  const before = process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_SHARED_HOME = dir;
  t.after(() => { if (before === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = before; rmSync(dir, { recursive: true, force: true }); });
  mkdirSync(join(dir, 'comfyui', 'workflows'), { recursive: true });
  if (url) writeFileSync(join(dir, 'comfyui', 'settings.json'), JSON.stringify({ url }));
  for (const [name, graph] of Object.entries(workflows)) writeFileSync(join(dir, 'comfyui', 'workflows', `${name}.json`), JSON.stringify(graph));
  return dir;
}

const context = (model, files = {}) => {
  const said = [];
  return { said, ctx: { model, root: '/project', signal: new AbortController().signal, say: (l) => said.push(l), read: async (path) => files[path] ?? png(16, 16) } };
};

test('its workflows are its models, by what they make; with none it is not connected', async (t) => {
  home(t, null, {});
  await comfyui.refresh();
  assert.equal(comfyui.ready(), false);
  assert.deepEqual(comfyui.verbs, ['image', 'video']);
  /* the services `get` names: not among those with a key, nor yet among those on this computer */
  assert.doesNotMatch(services().split('In Studio')[0], /ComfyUI/);
  home(t, null, { 'Wan 2.2 picture to clip': WAN_I2V, Flux: FLUX, Broken: { nodes: [], links: [] } });
  await comfyui.refresh();
  assert.equal(comfyui.ready(), true);
  assert.deepEqual(comfyui.verbs.sort(), ['image', 'video']);
  assert.deepEqual(comfyui.models.video.map((m) => m.id), ['Wan 2.2 picture to clip']);
  assert.deepEqual(comfyui.models.image.map((m) => m.id), ['Flux']);
  const [keyed, own] = services().split('On the person\'s own computer');
  assert.doesNotMatch(keyed, /ComfyUI/);
  assert.match(own, /^, free, with no key: ComfyUI \(images, video\)[,.]/);
});

test('a picture: the prompt in, a shape of the same pixels, a new seed, and what it saved landed', async (t) => {
  const comfy = await fakeComfy(t, { history: (id) => ({ status: { status_str: 'success', completed: true }, outputs: { 9: { images: [{ filename: 'ComfyUI_00001_.png', subfolder: '', type: 'output' }] } } }) });
  home(t, comfy.url, { Flux: FLUX });
  const { ctx, said } = context('Flux');
  const made = await comfyui.run('image', { out: 'fox', prompt: 'a red fox in snow', ratio: '16:9' }, ctx);
  const sent = comfy.sent.prompts[0].prompt;
  assert.equal(sent[6].inputs.text, 'a red fox in snow');
  assert.deepEqual([sent[27].inputs.width, sent[27].inputs.height, sent[30].inputs.width, sent[30].inputs.height], [1360, 768, 1360, 768]);
  assert.notEqual(sent[25].inputs.noise_seed, 42);
  assert.equal(made.files[0].path, 'assets/image/fox.png');
  assert.deepEqual(made.receipt.images, [{ src: 'assets/image/fox.png', width: 1360, height: 768, alpha: false }]);
  assert.equal(made.index[0].from.provider, 'comfyui');
  assert.match(said[0], /Flux in ComfyUI/);
});

test('a clip from a first frame: the picture uploaded into its Load Image, the frame\'s shape kept', async (t) => {
  const comfy = await fakeComfy(t, { history: () => ({ status: { status_str: 'success', completed: true }, outputs: { 58: { images: [{ filename: 'ComfyUI_00001_.mp4', subfolder: 'video', type: 'output' }], animated: [true] } } }) });
  home(t, comfy.url, { wan: WAN_I2V });
  const { ctx } = context('wan', { 'assets/image/cat.png': png(1080, 1920) });
  const made = await comfyui.run('video', { out: 'cat-walks', prompt: 'the cat walks', 'first-frame': 'assets/image/cat.png', duration: '8' }, ctx);
  const sent = comfy.sent.prompts[0].prompt;
  assert.equal(sent[56].inputs.image, comfy.sent.uploads[0]);
  assert.match(comfy.sent.uploads[0], /^openfilm-[0-9a-f]{16}\.png$/);
  assert.deepEqual([sent[55].inputs.width, sent[55].inputs.height], [704, 1264]);
  assert.equal(sent[7].inputs.text, 'blurry, static');
  assert.equal(made.files[0].path, 'assets/video/cat-walks.mp4');
  assert.equal(made.index[0].dur, 5);
  assert.equal(made.index[0].from.firstFrame, 'assets/image/cat.png');
  assert.match(made.receipt.notes.join(), /5 s clips/);
});

test('what a workflow needs and was not given, and what ComfyUI refused or failed at, are said plainly', async (t) => {
  const comfy = await fakeComfy(t, { refuse: { error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation' },
    node_errors: { 37: { class_type: 'UNETLoader', errors: [{ type: 'value_not_in_list', message: 'Value not in list', details: "unet_name: 'wan2.2_ti2v_5B_fp16.safetensors' not in []" }] } } } });
  home(t, comfy.url, { wan: WAN_I2V, flf: WAN_FLF });
  await assert.rejects(comfyui.run('video', { out: 'a', prompt: 'x' }, context('wan').ctx), /its first frame: give it with --first-frame/);
  await assert.rejects(comfyui.run('video', { out: 'a', prompt: 'x', 'first-frame': 'a.png' }, context('flf').ctx), /first and last frames/);
  await assert.rejects(comfyui.run('video', { out: 'a', 'first-frame': 'a.png' }, context('wan').ctx), /--prompt/);
  await assert.rejects(comfyui.run('video', { out: 'a', prompt: 'x', 'first-frame': 'a.png' }, context('wan').ctx), /UNETLoader \(37\): Value not in list: unet_name/);
  await assert.rejects(comfyui.run('video', { out: 'a', prompt: 'x', 'first-frame': 'a.png' }, context('nope').ctx), /no ComfyUI workflow "nope"/);

  const failing = await fakeComfy(t, { history: () => ({ status: { status_str: 'error', completed: false, messages: [['execution_start', {}],
    ['execution_error', { node_id: '3', node_type: 'KSampler', exception_type: 'torch.OutOfMemoryError', exception_message: 'Allocation on device \nmore' }]] }, outputs: {} }) });
  home(t, failing.url, { wan: WAN_I2V });
  await assert.rejects(comfyui.run('video', { out: 'a', prompt: 'x', 'first-frame': 'a.png' }, context('wan').ctx), /KSampler \(3\): Allocation on device The graphics card ran out of memory/);
});

test('ComfyUI not running says so; a run stopped is taken off its queue', async (t) => {
  home(t, 'http://127.0.0.1:9', { wan: WAN_I2V });
  await assert.rejects(comfyui.run('video', { out: 'a', prompt: 'x', 'first-frame': 'a.png' }, context('wan').ctx), /not answering at http:\/\/127\.0\.0\.1:9/);

  const comfy = await fakeComfy(t);
  home(t, comfy.url, { wan: WAN_I2V });
  const stop = new AbortController();
  const { ctx } = context('wan');
  ctx.signal = stop.signal;
  const running = comfyui.run('video', { out: 'a', prompt: 'x', 'first-frame': 'a.png' }, ctx);
  while (!comfy.sent.prompts.length) await new Promise((r) => setTimeout(r, 5));
  stop.abort();
  await assert.rejects(running);
  for (let i = 0; i < 100 && !comfy.sent.deleted.length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(comfy.sent.deleted, ['p1']);
});

test('cancelling before ComfyUI replies still removes the accepted prompt', { timeout: 5000 }, async (t) => {
  const accepted = Promise.withResolvers();
  const acknowledge = Promise.withResolvers();
  const comfy = await fakeComfy(t, { beforeReply: () => { accepted.resolve(); return acknowledge.promise; } });
  home(t, comfy.url, { flux: FLUX });
  const stop = new AbortController();
  const { ctx } = context('flux');
  ctx.signal = stop.signal;
  const running = comfyui.run('image', { out: 'a', prompt: 'x' }, ctx);
  await accepted.promise;
  stop.abort();
  try { await assert.rejects(running, { name: 'AbortError' }); }
  finally { acknowledge.resolve(); }
  for (let i = 0; i < 100 && !comfy.sent.deleted.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(comfy.sent.deleted, ['p1']);
});

test('Settings adds, renames and takes away workflows, and refuses one ComfyUI saved for its own editor', async (t) => {
  const comfy = await fakeComfy(t);
  const dir = home(t, null, {});
  let changes = 0;
  const server = createServer((req, res) => {
    const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean);
    comfyuiRoute(req, res, parts, async () => { changes += 1; }).catch((e) => {
      json(res, e.status ?? 500, { error: e.status ? e.message : 'Unexpected server error', ...e.extra });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const api = (path, method = 'GET', body) => fetch(`http://127.0.0.1:${server.address().port}/${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

  let res = await api('', 'PUT', { url: comfy.url.replace('http://', '') });
  let state = await res.json();
  assert.equal(state.url, comfy.url);
  assert.deepEqual(state.running, { version: '0.3.75', device: 'NVIDIA GeForce RTX 4090', memory: 25e9 });

  res = await api('workflows', 'POST', { name: 'wan.json', workflow: { nodes: [], links: [] } });
  assert.equal(res.status, 400);
  assert.match(res.headers.get('content-type'), /^application\/json\b/);
  const refusal = await res.json();
  assert.match(refusal.error, /Export \(API\)/);
  assert.equal(refusal.code, 'saved');
  writeFileSync(join(dir, 'comfyui', 'workflows', 'old.json'), '{"nodes":[],"links":[]}');
  state = await (await api('')).json();
  assert.deepEqual(state.workflows.map((w) => [w.id, w.code]), [['old', 'saved']]);
  rmSync(join(dir, 'comfyui', 'workflows', 'old.json'));

  res = await api('workflows', 'POST', { name: 'wan.json', workflow: JSON.stringify(WAN_I2V) });
  await api('workflows', 'POST', { name: 'wan', workflow: WAN_I2V });
  state = await (await api('workflows/wan%202', 'PUT', { name: 'Wan 2.2 / first frame' })).json();
  assert.deepEqual(state.workflows.map((w) => w.id), ['wan', 'Wan 2.2 first frame']);
  assert.deepEqual(state.workflows[0], { id: 'wan', name: 'wan', kind: 'video', prompt: true, pictures: 1, last: false, size: { width: 1280, height: 704 }, seconds: 5 });
  state = await (await api('workflows/wan', 'DELETE')).json();
  assert.deepEqual(readdirSync(join(dir, 'comfyui', 'workflows')), ['Wan 2.2 first frame.json']);
  assert.equal(changes, 4);
  res = await api('workflows', 'POST', { name: 'Voice.json', workflow: JSON.stringify(SPEAK) });
  assert.equal(res.status, 200);
  const speech = (await res.json()).workflows.find((w) => w.id === 'Voice');
  assert.equal(speech.kind, 'tts');
  assert.equal(speech.prompt, true);
});


const SPEAK = {
  1: { class_type: 'LoadAudio', inputs: { audio: 'sample.wav' } },
  2: { class_type: 'Qwen3TTS_VoiceClone', inputs: { ref_audio: ['1', 0], ref_text: 'sample words', text: 'old words' } },
  3: { class_type: 'SaveAudio', inputs: { audio: ['2', 0], filename_prefix: 'sound/take' } },
  4: { class_type: 'PreviewImage', inputs: { images: ['5', 0] } },
  5: { class_type: 'LoadImage', inputs: { image: 'cover.png' } },
};
const MUSIC = {
  1: { class_type: 'TextEncodeAceStepAudio', inputs: { tags: 'rock', lyrics: 'lyrics' } },
  2: { class_type: 'SaveAudioAdvanced', inputs: { audio: ['1', 0], format: 'flac' } },
};

test('native Save Audio detects speech, music and effects and only uses appropriate text fields', () => {
  assert.equal(readWorkflow(SPEAK).kind, 'tts');
  assert.deepEqual(readWorkflow(SPEAK).prompt, [{ id: '2', input: 'text' }]);
  assert.deepEqual(readWorkflow(SPEAK).pictures, []);
  assert.equal(readWorkflow(MUSIC).kind, 'music');
  assert.deepEqual(readWorkflow(MUSIC).prompt, [{ id: '1', input: 'tags' }]);
  const marked = structuredClone(MUSIC);
  marked[1].inputs.lyrics = 'Verse: {prompt}';
  assert.deepEqual(readWorkflow(marked).prompt, [{ id: '1', input: 'lyrics', mark: true }]);
  for (const variant of ['SaveAudioMP3', 'SaveAudioOpus']) {
    const fx = readWorkflow({ 1: { class_type: 'Foley', inputs: { prompt: 'rain' } }, 2: { class_type: variant, inputs: { audio: ['1', 0] } } });
    assert.equal(fx.kind, 'sfx');
    assert.deepEqual(specOf(fx), { workflowAudio: true });
  }
  const files = { outputs: { 3: { audio: [{ filename: 'temp.flac', type: 'temp' }, { filename: 'take.opus', type: 'output' }] }, 4: { images: [{ filename: 'cover.png' }] } } };
  assert.equal(madeFile(files, 'tts').filename, 'take.opus');
  assert.throws(() => readWorkflow({ 1: SPEAK[1] }), /Save Audio/);
});

test('ComfyUI speech and music land the original audio with measured duration through media get', {
  skip: spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status !== 0 || spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0,
}, async (t) => {
  const audio = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-f', 'flac', 'pipe:1'], { input: wav(new Uint8Array(48000)) }).stdout;
  const comfy = await fakeComfy(t, { audio, history: () => ({ status: { completed: true },
    outputs: { 3: { audio: [{ filename: 'take.flac', subfolder: 'sound', type: 'output' }] } } }) });
  const root = home(t, comfy.url, { Voice: SPEAK, Theme: MUSIC });
  await comfyui.refresh();
  assert.deepEqual(comfyui.verbs.sort(), ['music', 'tts']);
  const voice = await runGet(root, 'tts', { out: 'intro', text: 'Hello' }, { via: 'comfyui', model: 'Voice' });
  assert.match(voice, /assets\/audio\/vo\/intro.flac/);
  assert.match(voice, /"dur"\s*:\s*1/);
  const graph = comfy.sent.prompts[0].prompt;
  assert.deepEqual(graph[2].inputs, { ...SPEAK[2].inputs, text: 'Hello' });
  assert.deepEqual(graph[1], SPEAK[1]);
  assert.deepEqual(comfy.sent.uploads, []);
  assert.deepEqual(readFileSync(join(root, 'assets/audio/vo/intro.flac')), audio);
  const music = await runGet(root, 'music', { out: 'theme', prompt: 'Piano' }, { via: 'comfyui', model: 'Theme' });
  assert.match(music, /assets\/audio\/music\/theme.flac/);
  assert.deepEqual(comfy.sent.prompts[1].prompt[1].inputs, { tags: 'Piano', lyrics: 'lyrics' });
  assert.deepEqual(readFileSync(join(root, 'assets/audio/music/theme.flac')), audio);
});

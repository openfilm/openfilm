// @ts-check
/**
 * fal.ai with the person's own key: pictures (FLUX.2), video (Seedance 2.0, Kling 4.5 Preview and 3.0, and the eight
 * models of fal-video.mjs), music (Stable Audio 2.5, Lyria 2) and sound effects (ElevenLabs Sound Effects v2, Stable
 * Audio 2.5). Every model runs through fal's queue (https://fal.ai/docs/model-apis/model-endpoints/queue), key as
 * `Authorization: Key …`: a request is submitted, asked after until it is done, then its result fetched; results are
 * files on fal's servers, downloaded here. Pictures a model is given go inline, as data: URIs, but to a model that takes
 * them only by address (`linked` in fal-video.mjs), which gets them from fal's storage, as clips go.
 */
import { extname } from 'node:path';
import { billedBy, call, clamp, dataUri, download, extOf, landing, list, madePicture, mediaSeconds, mimeOf, modelOf, needed, notes, number, ownAddress, pictureSize, pngOnly, RATIO_SIZE, round, service, serviceUrl, sleep, takenJob, text, wavSeconds } from 'openfilm/service';
import { planVideo, videoRoutes } from './fal-video.mjs';

/* OpenFilm's service plans a clip of these models before it runs one, to price it at fal and at OpenRouter */
export { planVideo };

/** @typedef {import('openfilm/service').Provider} Provider @typedef {import('openfilm/service').RunContext} RunContext */

const NAME = 'fal.ai';
/** the models it makes each kind of media with, the default first (each model's page on fal.ai/models) */
const MODELS = {
  image: [{ id: 'fal-ai/flux-2-pro', name: 'FLUX.2 [pro]' }, { id: 'fal-ai/flux-2-max', name: 'FLUX.2 [max]' }],
  video: [
    { id: 'seedance-2.0', name: 'Seedance 2.0' },
    { id: 'seedance-2.0-fast', name: 'Seedance 2.0 Fast' },
    { id: 'kling-4.5-preview', name: 'Kling 4.5 Preview' },
    { id: 'kling-3.0-pro', name: 'Kling 3.0 Pro' },
    { id: 'kling-3.0-standard', name: 'Kling 3.0 Standard' },
    ...videoRoutes.map(({ id, name, spec }) => ({ id, name, spec })),
    /* from a clip (--video), each its own way: see FROM_CLIP */
    { id: 'kling-o3-edit', name: 'Kling O3 Edit (changes what the prompt names in a clip)' },
    { id: 'kling-o3-reference', name: 'Kling O3 Reference (a new clip with a clip\'s camera and motion)' },
    { id: 'luma-ray-3.2', name: 'Luma Ray 3.2 Modify (a clip redrawn, its performance kept)' },
    { id: 'minimax-h3-max-recast', name: 'MiniMax H3 Max Recast (a clip\'s people replaced)' },
    /* a person speaking a recording (--audio), its lips following it word for word: see FROM_SPEECH */
    { id: 'omnihuman-v2', name: 'OmniHuman v2 (a person in a picture speaking a recording)' },
    { id: 'kling-avatar-v2', name: 'Kling Avatar v2 (a person in a picture speaking a recording)' },
    { id: 'sync-3', name: 'sync-3 (a clip\'s lips made to follow a recording)' },
  ],
  music: [{ id: 'fal-ai/stable-audio-25/text-to-audio', name: 'Stable Audio 2.5' }, { id: 'fal-ai/lyria2', name: 'Lyria 2' }],
  sfx: [{ id: 'fal-ai/stable-audio-25/text-to-audio', name: 'Stable Audio 2.5' }],
};

/**
 * Each sound model's input for a prompt and a length, and the lengths it makes: `seconds`, a range (`whole`: in whole
 * seconds), or `fixed`.
 * @type {Record<string, { name: string, seconds?: [number, number], whole?: boolean, fixed?: number, input: (prompt: string, sec: number | null) => Record<string, unknown> }>}
 */
const AUDIO = {
  'fal-ai/stable-audio-25/text-to-audio': { name: 'Stable Audio 2.5', seconds: [1, 190], whole: true, input: (prompt, sec) => ({ prompt, seconds_total: sec }) },
  'fal-ai/lyria2': { name: 'Lyria 2', fixed: 30, input: (prompt) => ({ prompt }) },
};
/** the length asked of a model that needs one when none is given */
const LENGTH = { music: 60, sfx: 5 };

/**
 * Each video model's endpoints (from a prompt, from a first frame, from reference pictures when it takes them), the
 * resolution it is asked for, and the shapes and lengths it makes.
 * @type {Record<string, { name: string, text: string, image: string, reference: string | null, resolution: string | null, draft?: string, ratios: string[], seconds: [number, number] }>}
 */
const VIDEO = {
  'seedance-2.0': {
    name: 'Seedance', text: 'bytedance/seedance-2.0/text-to-video', image: 'bytedance/seedance-2.0/image-to-video', reference: 'bytedance/seedance-2.0/reference-to-video',
    resolution: '1080p', ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], seconds: [4, 15],
  },
  'seedance-2.0-fast': {
    name: 'Seedance Fast', text: 'bytedance/seedance-2.0/fast/text-to-video', image: 'bytedance/seedance-2.0/fast/image-to-video', reference: 'bytedance/seedance-2.0/fast/reference-to-video',
    resolution: '720p', ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], seconds: [4, 15],
  },
  'kling-4.5-preview': {
    name: 'Kling 4.5 Preview', text: 'kling/v4.5-preview/text-to-video', image: 'kling/v4.5-preview/image-to-video', reference: null,
    draft: 'kling/v4.5-preview/draft-to-video', resolution: '480p', ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], seconds: [3, 45],
  },
  'kling-3.0-pro': {
    name: 'Kling', text: 'fal-ai/kling-video/v3/pro/text-to-video', image: 'fal-ai/kling-video/v3/pro/image-to-video', reference: null,
    resolution: null, ratios: ['16:9', '9:16', '1:1'], seconds: [3, 15],
  },
  'kling-3.0-standard': {
    name: 'Kling', text: 'fal-ai/kling-video/v3/standard/text-to-video', image: 'fal-ai/kling-video/v3/standard/image-to-video', reference: null,
    resolution: null, ratios: ['16:9', '9:16', '1:1'], seconds: [3, 15],
  },
};

/**
 * The models that make a clip from another (`--video`), each its own way: `edit` changes what the prompt names and keeps
 * the rest, its length the clip's; `follow` makes a new clip with the clip's camera and motion; `modify` redraws the
 * clip, its performance kept; `recast` puts the people of the reference pictures in place of the clip's, its sound
 * kept. Each takes clips of `clip` seconds.
 * @type {Record<string, { name: string, endpoint: string, way: 'edit' | 'follow' | 'modify' | 'recast', clip: [number, number] }>}
 */
const FROM_CLIP = {
  'kling-o3-edit': { name: 'Kling O3 Edit', endpoint: 'fal-ai/kling-video/o3/pro/video-to-video/edit', way: 'edit', clip: [3, 15] },
  'kling-o3-reference': { name: 'Kling O3 Reference', endpoint: 'fal-ai/kling-video/o3/pro/video-to-video/reference', way: 'follow', clip: [3, 15] },
  'luma-ray-3.2': { name: 'Luma Ray 3.2', endpoint: 'luma/agent/ray/v3.2/video-to-video', way: 'modify', clip: [1, 18] },
  'minimax-h3-max-recast': { name: 'MiniMax H3 Max Recast', endpoint: 'minimax/h3-max/recast', way: 'recast', clip: [5, 30] },
};
/**
 * The models that make a person speak a recording (`--audio`), the lips following it word for word, the clip as long as
 * the recording and its sound that recording: from a picture of the person (`--first-frame`, else the first
 * `--input-reference`), the prompt steering how they move and how they are framed; or (`clip`) a clip whose lips are
 * made to follow it (`--video`).
 * @type {Record<string, { name: string, endpoint: string, from: 'picture' | 'clip', seconds: [number, number] }>}
 */
const FROM_SPEECH = {
  'omnihuman-v2': { name: 'OmniHuman v2', endpoint: 'bytedance/omnihuman/v2', from: 'picture', seconds: [4, 300] },
  'kling-avatar-v2': { name: 'Kling Avatar v2', endpoint: 'fal-ai/kling-video/ai-avatar/v2/pro', from: 'picture', seconds: [2, 300] },
  'sync-3': { name: 'sync-3', endpoint: 'fal-ai/sync-lipsync/v3', from: 'clip', seconds: [1, 600] },
};

/* what each model makes, as the canvas offers it (contract.mjs ModelSpec) */
/* FLUX.2 makes at most 4 megapixels (a larger size is scaled down), so 2K is its largest */
for (const model of MODELS.image) Object.assign(model, { spec: { ratios: Object.keys(RATIO_SIZE), refs: 0, sizes: ['1k', '2k'] } });
for (const model of MODELS.video) {
  const v = VIDEO[model.id];
  const c = FROM_CLIP[model.id];
  const s = FROM_SPEECH[model.id];
  const spec = v ? { ratios: v.ratios, seconds: v.seconds, refs: v.reference ? 9 : 0, frames: true,
    ...(v.draft ? { sizes: ['480p', '1080p'], defaultResolution: v.resolution } : v.resolution ? { sizes: [v.resolution] } : {}),
    ...(v.reference ? { clip: true, voice: true, voiceNeedsVisual: true } : {}) }
    : c ? { seconds: c.clip, refs: c.way === 'modify' ? 0 : 4, needs: 'clip' }
    : s ? { seconds: s.seconds, refs: s.from === 'picture' ? 1 : 0, needs: 'audio' } : null;
  if (spec) Object.assign(model, { spec });
}

/** the largest clip sent inline when it cannot be put on fal's storage */
const INLINE_MAX = 10 * 1024 * 1024;

/** How long to wait between asking after a request (tests make it short). */
export const polling = { ms: { image: 1000, audio: 2000, video: 5000 } };

/** @type {Provider} */
const definition = {
  id: 'fal',
  name: NAME,
  env: 'FAL_KEY',
  key: { hosts: ['queue.fal.run', 'rest.alpha.fal.ai'], urls: ['OPENFILM_FAL_URL', 'OPENFILM_FAL_REST_URL'] },
  keysUrl: 'https://fal.ai/dashboard/keys',
  billingUrl: 'https://fal.ai/dashboard/billing',
  pricingUrl: 'https://fal.ai/pricing',
  verbs: ['image', 'video', 'music', 'sfx'],
  models: MODELS,
  async run(verb, args, ctx) {
    if (verb === 'image') {
      const prompt = needed(args, 'prompt');
      pngOnly(args, 'FLUX.2');
      const ratio = text(args.ratio) || '3:2';
      const size = RATIO_SIZE[ratio];
      if (!size) throw new Error(`--ratio is one of ${Object.keys(RATIO_SIZE).join(', ')}.`);
      const model = modelOf(MODELS, 'image', ctx);
      const said = [...(args.transparent ? ['--transparent: FLUX.2 makes opaque pictures'] : []),
        ...(text(args.quality) && text(args.quality) !== 'low' ? [`--quality ${text(args.quality)}: FLUX.2 has one quality`] : []),
        ...(list(args.ref).length || text(args.mask) || text(args.markup) ? ['--ref, --mask, --markup: FLUX.2 here makes pictures from the prompt alone'] : [])];
      const pixels = pictureSize(ratio, text(args.size) || '1k') ?? size;
      const result = await queued(model, { prompt, image_size: pixels, output_format: 'png' }, ctx, polling.ms.image);
      const image = result?.images?.[0];
      if (!text(image?.url)) throw nothing('a picture');
      const { bytes, type } = ctx.handOff ? { bytes: null, type: image.content_type } : await download(NAME, image.url, ctx, {}, takenJob);
      const path = landing('image', args.out, extOf(image.content_type ?? type, 'png'));
      if (!bytes) return { files: [{ path, url: image.url, type: image.content_type ?? 'image/png' }], index: [{ src: path, kind: 'image', w: image.width, h: image.height, from: { mode: 'generate', prompt, provider: 'fal', model } }], receipt: { provider: 'fal', model, src: path, ...notes(said) }, cost: billedBy(NAME) };
      return { ...madePicture({ path, bytes, prompt, provider: 'fal', model, notes: said }), cost: billedBy(NAME) };
    }
    if (verb === 'video') return video(args, ctx);
    if (verb === 'music' || verb === 'sfx') return sound(verb, args, ctx);
    throw new Error(`${NAME} does not do ${verb}.`);
  },
};

/** A request that is over and has nothing to collect. */
const nothing = (/** @type {string} */ what) => Object.assign(new Error(`${NAME} answered without ${what}.`), { rejected: true });

/**
 * A clip with sound, of the lengths and shapes the chosen model makes: from the prompt, from a first (and last) frame,
 * (Seedance) from up to 9 reference pictures and a reference clip, or from a clip (`--video`, FROM_CLIP).
 * @param {Record<string, unknown>} args @param {RunContext} ctx
 */
async function video(args, ctx) {
  const chosen = modelOf(MODELS, 'video', ctx);
  const clip = text(args.video);
  if (FROM_SPEECH[chosen]) return fromSpeech(FROM_SPEECH[chosen], args, ctx);
  if (text(args.audio)) {
    throw new Error(`--audio: a person speaking a recording is made with --model omnihuman-v2 or kling-avatar-v2 (from a picture), or sync-3 (a clip's lips made to follow it).`);
  }
  if (FROM_CLIP[chosen]) return fromClip(FROM_CLIP[chosen], args, ctx);
  const path = landing('video', args.out, 'mp4');
  const route = videoRoutes.find(r => r.id === chosen);
  if (route) {
    const plan = await planVideo(chosen, args, async src => {
      if (ctx.resume) return '';
      if (ctx.link) return ctx.link(src);
      if (route.linked) {
        return stored(src, await ctx.read(src), ctx).catch((e) => {
          if (ctx.signal.aborted) throw e;
          throw new Error(`${src} could not be put on fal's storage (${e instanceof Error ? e.message : e}), and ${route.name} takes a picture only from there. Nothing was made: try again.`);
        });
      }
      return /\.(mp4|mov|webm|wav|mp3|m4a|aac)$/i.test(src) ? clipUrl(src, ctx) : dataUri(src, ctx);
    });
    const result = await queued(plan.endpoint, plan.input, ctx, polling.ms.video);
    return videoResult(result, path, plan.endpoint, plan.duration, plan.size, { prompt: plan.input.prompt }, plan.said, ctx, plan.hasAudio);
  }
  const spec = VIDEO[chosen];
  if (args.draft) {
    if (!spec.draft || !text(args.draftId)) throw new Error('Choose a Kling 4.5 Preview draft made with this fal account.');
    const result = await queued(spec.draft, { draft_id: args.draftId }, ctx, polling.ms.video);
    return videoResult(result, path, spec.draft, Number(args.duration), '1080p', { prompt: args.prompt, draft: args.draft }, [], ctx);
  }
  if (clip && !spec.reference) {
    throw new Error(`--video: ${spec.name} makes clips from a prompt and pictures. A clip made from another is made with --model ${['seedance-2.0', ...Object.keys(FROM_CLIP)].join(', ')}.`);
  }
  const said = [];
  const first = text(args['first-frame']);
  const last = text(args['last-frame']);
  const framed = first || (spec.draft && last);
  const prompt = spec.draft && framed ? text(args.prompt) : needed(args, 'prompt');
  const size = spec.draft ? text(args.resolution) || spec.resolution : spec.resolution;
  if (spec.draft && size !== '480p' && size !== '1080p') throw new Error('--resolution for Kling 4.5 Preview is 480p or 1080p.');
  let refs = list(args['input-reference']);
  if (refs.length && !spec.reference) { said.push(`${spec.name} takes no reference pictures: they were left out`); refs = []; }
  if (refs.length > 9) { said.push(`${spec.name} takes 9 reference pictures: the rest were left out`); refs = refs.slice(0, 9); }

  const asked = number(args.duration) ?? 5;
  const seconds = clamp(Math.round(asked), ...spec.seconds);
  if (seconds !== asked) said.push(`${spec.name} makes ${spec.seconds[0]} to ${spec.seconds[1]} second clips: ${seconds} s`);
  const ratio = text(args['aspect-ratio']);
  const tall = ['9:21', '2:3', '3:4', '9:16'].includes(ratio);
  const aspect = !ratio || ratio === 'adaptive' ? null : spec.ratios.includes(ratio) ? ratio : tall ? '9:16' : ['4:3', '1:1'].includes(ratio) && spec.ratios.includes('1:1') ? '1:1' : '16:9';
  if (aspect && aspect !== ratio) said.push(`${spec.name} makes ${spec.ratios.join(', ')} clips: ${aspect}`);

  /* whose voice speaks the words of the prompt (Seedance): a recording of it, beside a picture or a clip of who speaks */
  const voice = text(args.voice);
  if (voice && !spec.reference) throw new Error(`--voice: ${spec.name} here takes no voice. Seedance takes one: --model seedance-2.0.`);
  if (voice && first && !clip) {
    refs = [first, ...refs].slice(0, 9);
    said.push('--first-frame: with --voice it was given as a reference picture, the clip made from references');
  }
  if (voice && !refs.length && !clip) throw new Error('--voice goes with a picture or a clip of who speaks: --first-frame, --input-reference or --video.');
  const fromRefs = voice || refs.length || clip;
  const endpoint = framed && !fromRefs ? spec.image : fromRefs && spec.reference ? spec.reference : spec.text;
  if (first && clip) said.push('--first-frame: a clip made with a reference clip takes no first frame: it was left out');
  /* Kling calls the first frame start_image_url, and shapes only a clip made from the prompt */
  const kling = !spec.reference;
  const input = {
    /* Seedance's prompt names its reference clip @Video1 */
    ...(prompt ? { prompt: clip && !prompt.includes('@Video1') ? `@Video1: ${prompt}` : prompt } : {}),
    duration: spec.draft ? seconds : String(seconds), ...(size ? { resolution: size } : {}),
    ...(aspect && !(kling && framed) ? { aspect_ratio: aspect } : spec.draft && !framed && ratio === 'adaptive' ? { aspect_ratio: 'auto' } : {}),
    ...(first && !fromRefs ? { [kling ? 'start_image_url' : 'image_url']: await dataUri(first, ctx) } : {}),
    ...(last && !fromRefs ? { end_image_url: await dataUri(last, ctx) } : {}),
    ...(refs.length ? { image_urls: await Promise.all(refs.map((r) => dataUri(r, ctx))) } : {}),
    ...(clip ? { video_urls: [await clipUrl(clip, ctx)] } : {}),
    ...(voice ? { audio_urls: [await clipUrl(voice, ctx)] } : {}),
  };
  const result = await queued(endpoint, input, ctx, polling.ms.video);
  const draft = spec.draft && size === '480p' && text(result?.draft_id)
    ? { draftId: text(result.draft_id), draftExpiresAt: number(result.draft_expires_at) } : {};
  return videoResult(result, path, endpoint, seconds, size, {
    prompt, ...draft, ...(first ? { firstFrame: first } : {}), ...(last ? { lastFrame: last } : {}),
    ...(refs.length ? { refs } : {}), ...(clip ? { clip } : {}),
  }, said, ctx);
}

/** @param {any} result @param {string} path @param {string} endpoint @param {number} seconds @param {string | null} size
 * @param {Record<string, unknown>} source @param {string[]} said @param {RunContext} ctx @param {boolean} [hasAudio] */
async function videoResult(result, path, endpoint, seconds, size, source, said, ctx, hasAudio = true) {
  if (!text(result?.video?.url)) throw nothing('a clip');
  const file = ctx.handOff ? { path, url: result.video.url, type: 'video/mp4' } : { path, bytes: (await download(NAME, result.video.url, ctx, {}, takenJob)).bytes };
  const resolution = size ? { resolution: size } : {};
  return {
    files: [file],
    index: [{ src: path, kind: 'video', dur: seconds, hasAudio, from: {
      mode: 'generate', provider: 'fal', model: endpoint, ...resolution, sec: seconds, ...source,
    } }],
    receipt: { provider: 'fal', model: endpoint, src: path, dur: seconds, hasAudio, ...resolution,
      ...(source.draftId ? { draftId: source.draftId, draftExpiresAt: source.draftExpiresAt } : {}), ...notes(said) },
    cost: billedBy(NAME),
  };
}

/**
 * A clip made from another (`--video`), the chosen model's way (FROM_CLIP). A clip edited or recast is as long as the
 * one given; one that follows another is as long as asked.
 * @param {typeof FROM_CLIP[string]} spec @param {Record<string, unknown>} args @param {RunContext} ctx
 */
async function fromClip(spec, args, ctx) {
  const clip = text(args.video);
  if (!clip) throw new Error(`${spec.name} makes a clip from another: give it with --video.`);
  const prompt = text(args.prompt);
  if (spec.way !== 'recast' && !prompt) throw new Error(`--prompt: say what ${spec.name} is to make of the clip.`);
  const path = landing('video', args.out, 'mp4');
  const said = [];
  const length = await mediaSeconds(ctx.root, clip);
  if (length !== null && (length < spec.clip[0] - 0.05 || length > spec.clip[1] + 0.05)) {
    throw new Error(`--video: ${spec.name} takes clips of ${spec.clip[0]} to ${spec.clip[1]} s, and ${clip} is ${Math.round(length * 10) / 10} s: trim it to the part to make again.`);
  }
  let refs = list(args['input-reference']);
  if (spec.way === 'recast' && !refs.length) throw new Error(`--input-reference: ${spec.name} puts the people of these pictures in place of the clip's, one picture each.`);
  if (refs.length > 4) { said.push(`${spec.name} takes 4 reference pictures: the rest were left out`); refs = refs.slice(0, 4); }
  if (spec.way === 'modify' && refs.length > 1) { said.push(`${spec.name} takes one picture, its first frame: the rest were left out`); refs = refs.slice(0, 1); }
  for (const name of ['first-frame', 'last-frame']) if (text(args[name])) said.push(`--${name}: ${spec.name} makes it from the clip: it was left out`);
  const video = await clipUrl(clip, ctx);
  const images = await Promise.all(refs.map((r) => dataUri(r, ctx)));
  /* Kling's prompt names the clip @Video1 and the pictures @Image1… */
  const named = prompt.includes('@Video1') ? prompt : `@Video1: ${prompt}`;
  let seconds = length !== null ? Math.round(length * 10) / 10 : number(args.duration) ?? 5;
  /** @type {Record<string, unknown>} */
  let input;
  if (spec.way === 'edit') input = { prompt: named, video_url: video, ...(images.length ? { image_urls: images } : {}), keep_audio: true };
  else if (spec.way === 'follow') {
    const asked = number(args.duration) ?? 5;
    seconds = clamp(Math.round(asked), 3, 15);
    if (seconds !== asked) said.push(`${spec.name} makes 3 to 15 second clips: ${seconds} s`);
    const ratio = text(args['aspect-ratio']);
    const aspect = ['16:9', '9:16', '1:1'].includes(ratio) ? ratio : 'auto';
    if (ratio && ratio !== 'adaptive' && aspect !== ratio) said.push(`${spec.name} makes 16:9, 9:16 or 1:1 clips, else the clip's shape`);
    input = { prompt: named, video_url: video, duration: String(seconds), aspect_ratio: aspect, ...(images.length ? { image_urls: images } : {}), keep_audio: true };
  } else if (spec.way === 'modify') {
    /* Luma redraws 5 or 10 seconds of the clip */
    seconds = (length ?? number(args.duration) ?? 5) > 5 ? 10 : 5;
    if (length !== null && Math.abs(length - seconds) > 0.05) said.push(`${spec.name} makes 5 or 10 second clips: ${seconds} s`);
    input = { prompt, video_url: video, duration: `${seconds}s`, resolution: '720p', ...(images.length ? { start_image_url: images[0] } : {}) };
  } else input = { video_url: video, reference_image_urls: images, ...(prompt ? { prompt } : {}), resolution: '1080P' };
  const result = await queued(spec.endpoint, input, ctx, polling.ms.video);
  if (!text(result?.video?.url)) throw nothing('a clip');
  const file = ctx.handOff ? { path, url: result.video.url, type: 'video/mp4' } : { path, bytes: (await download(NAME, result.video.url, ctx, {}, takenJob)).bytes };
  return {
    files: [file],
    index: [{ src: path, kind: 'video', dur: seconds, hasAudio: true, from: { mode: 'generate', prompt, provider: 'fal', model: spec.endpoint, sec: seconds, clip, ...(refs.length ? { refs } : {}) } }],
    receipt: { provider: 'fal', model: spec.endpoint, src: path, dur: seconds, hasAudio: true, ...notes(said) },
    cost: billedBy(NAME),
  };
}

/**
 * A person speaking a recording (`--audio`), the chosen model's way (FROM_SPEECH): the clip is as long as the recording
 * and its sound is the recording.
 * @param {typeof FROM_SPEECH[string]} spec @param {Record<string, unknown>} args @param {RunContext} ctx
 */
async function fromSpeech(spec, args, ctx) {
  const audio = text(args.audio);
  if (!audio) throw new Error(`${spec.name} makes a person speak a recording: give it with --audio.`);
  const said = [];
  const picture = text(args['first-frame']) || list(args['input-reference'])[0];
  const clip = text(args.video);
  if (spec.from === 'picture' && !picture) throw new Error(`${spec.name} makes the person in a picture speak: give the picture with --first-frame.`);
  if (spec.from === 'clip' && !clip) throw new Error(`${spec.name} makes a clip's lips follow the recording: give the clip with --video.`);
  const seconds = await mediaSeconds(ctx.root, audio);
  if (seconds !== null && (seconds < spec.seconds[0] || seconds > spec.seconds[1])) {
    throw new Error(`--audio: ${spec.name} takes recordings of ${spec.seconds[0]} to ${spec.seconds[1]} s, and ${audio} is ${Math.round(seconds * 10) / 10} s.`);
  }
  if (text(args.duration) && seconds !== null) said.push(`--duration: the clip is as long as the recording, ${Math.round(seconds * 10) / 10} s`);
  const prompt = text(args.prompt);
  const path = landing('video', args.out, 'mp4');
  const audioUrl = await clipUrl(audio, ctx);
  const input = spec.from === 'clip'
    ? { video_url: await clipUrl(clip, ctx), audio_url: audioUrl, sync_mode: 'cut_off' }
    : { image_url: await dataUri(/** @type {string} */ (picture), ctx), audio_url: audioUrl, prompt: prompt || '.' };
  const result = await queued(spec.endpoint, input, ctx, polling.ms.video);
  if (!text(result?.video?.url)) throw nothing('a clip');
  const file = ctx.handOff ? { path, url: result.video.url, type: 'video/mp4' } : { path, bytes: (await download(NAME, result.video.url, ctx, {}, takenJob)).bytes };
  const dur = seconds !== null ? Math.round(seconds * 1000) / 1000 : number(args.duration) ?? 5;
  return {
    files: [file],
    index: [{ src: path, kind: 'video', dur, hasAudio: true, from: { mode: 'generate', prompt, provider: 'fal', model: spec.endpoint, sec: dur, audio, ...(picture && spec.from === 'picture' ? { firstFrame: picture } : {}), ...(clip ? { clip } : {}) } }],
    receipt: { provider: 'fal', model: spec.endpoint, src: path, dur, hasAudio: true, ...notes(said) },
    cost: billedBy(NAME),
  };
}

/**
 * A file put on fal's storage, where its models can read it: the address fal answers.
 * @param {string} path @param {Uint8Array} bytes @param {RunContext} ctx @returns {Promise<string>}
 */
async function stored(path, bytes, ctx) {
  const type = mimeOf(path);
  const rest = serviceUrl('FAL_REST', 'https://rest.alpha.fal.ai');
  const started = /** @type {any} */ (await (await call(NAME, `${rest}/storage/upload/initiate?storage_type=fal-cdn-v3`, {
    method: 'POST', headers: { authorization: 'Key {key}', 'content-type': 'application/json' },
    body: JSON.stringify({ content_type: type, file_name: path.split('/').pop() }),
  }, ctx)).json());
  if (!text(started?.upload_url) || !text(started?.file_url)) throw new Error('no upload address');
  await call(NAME, started.upload_url, { method: 'PUT', headers: { 'content-type': type }, body: Buffer.from(bytes) }, ctx);
  return started.file_url;
}

/**
 * A clip of the project where fal's models can read it: put on fal's storage, else, when that cannot be done and it is
 * small, inline as a data: URI.
 * @param {string} clip @param {RunContext} ctx
 */
async function clipUrl(clip, ctx) {
  const bytes = await ctx.read(clip);
  try {
    return await stored(clip, bytes, ctx);
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    if (bytes.byteLength > INLINE_MAX) throw new Error(`--video: ${clip} could not be put on fal's storage (${e instanceof Error ? e.message : e}), and is too large to send inline.`);
    return `data:${mimeOf(clip)};base64,${Buffer.from(bytes).toString('base64')}`;
  }
}

/**
 * Music or a sound effect from a prompt, as long as asked within what the chosen model makes. Its length is measured
 * from the file (WAV, or the MP3's size); else it is the length the model was asked for.
 * @param {'music' | 'sfx'} verb @param {Record<string, unknown>} args @param {RunContext} ctx
 */
async function sound(verb, args, ctx) {
  const prompt = needed(args, 'prompt');
  const dir = verb === 'sfx' ? 'audio/sfx' : 'audio/music';
  landing(dir, args.out, 'wav');
  const model = modelOf(MODELS, verb, ctx);
  const spec = AUDIO[model];
  const said = [];
  const asked = number(args.sec);
  const within = (/** @type {number} */ v) => { const s = clamp(v, ...(spec.seconds ?? [v, v])); return spec.whole ? Math.round(s) : round(s); };
  const sec = spec.fixed ?? (asked === null ? LENGTH[verb] : within(asked));
  if (asked !== null && sec !== asked) said.push(spec.fixed ? `${spec.name} makes ${spec.fixed} s tracks` : `${spec.name} makes ${spec.seconds?.[0]} to ${spec.seconds?.[1]} s: ${sec} s`);
  const result = await queued(model, spec.input(prompt, sec), ctx, polling.ms.audio);
  const audio = result?.audio;
  if (!text(audio?.url)) throw nothing('audio');
  const { bytes, type } = ctx.handOff ? { bytes: null, type: audio.content_type } : await download(NAME, audio.url, ctx, {}, takenJob);
  /* a type it does not say plainly: the file's own extension, when it is one */
  const named = extname(text(audio.file_name)).slice(1).toLowerCase();
  const path = landing(dir, args.out, extOf(audio.content_type ?? type, /^[a-z0-9]{2,4}$/.test(named) ? named : 'wav'));
  const dur = (bytes ? wavSeconds(bytes) : number(audio.duration)) ?? sec;
  return {
    files: [bytes ? { path, bytes } : { path, url: audio.url, type: audio.content_type ?? 'audio/wav' }],
    index: [{ src: path, kind: 'audio', ...(dur !== null ? { dur } : {}), from: { mode: 'generate', prompt, ...(asked !== null ? { sec: asked } : {}), provider: 'fal', model } }],
    receipt: { provider: 'fal', model, src: path, dur, ...notes(said) },
    cost: billedBy(NAME),
  };
}

/**
 * One request through fal's queue: submit, ask after it every `every` ms, fetch the result. A cancelled run cancels
 * the request too, so nothing more is billed for it.
 * @param {string} model @param {Record<string, unknown>} input @param {RunContext} ctx @param {number} every
 */
async function queued(model, input, ctx, every) {
  const auth = { authorization: 'Key {key}' };
  const base = serviceUrl('FAL', 'https://queue.fal.run');
  /* a job taken before (saved, the run started again) is waited for, never submitted and paid again */
  const job = ctx.resume ?? await (await call(NAME, `${base}/${model}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(input) }, ctx)).json();
  if (!text(job?.status_url) || !text(job?.response_url)) throw new Error(`${NAME} did not take the request.`);
  await ctx.checkpoint?.(job);
  /* the queue's own addresses, which the key goes to: on the queue's origin only */
  const statusUrl = ownAddress(NAME, job.status_url, base);
  const responseUrl = ownAddress(NAME, job.response_url, base);
  const cancelUrl = text(job.cancel_url) ? ownAddress(NAME, job.cancel_url, base) : null;
  const cancel = () => { if (ctx.checkpoint) return; if (cancelUrl) ctx.door.fetch(cancelUrl, { method: 'PUT', headers: auth }).then((r) => r.body?.cancel(), () => {}); };
  ctx.signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      const status = await (await call(NAME, statusUrl, { headers: auth }, ctx, takenJob)).json();
      if (['FAILED','CANCELLED','CANCELED'].includes(status?.status)) {
        throw Object.assign(new Error(`${NAME} could not make it: ${text(status.error) || status.status}`), { rejected: true });
      }
      if (status?.status === 'COMPLETED') {
        if (status.error) {
          throw Object.assign(new Error(`${NAME} could not make it: ${text(status.error) || JSON.stringify(status.error)}`), { rejected: true });
        }
        break;
      }
      await sleep(every, ctx.signal);
    }
    /* done, but its result is a refusal (the input or the output not allowed, an option the model did not take): that is
       how it ended, and asking again never changes it */
    const answer = await call(NAME, responseUrl, { headers: auth }, ctx, takenJob).catch((e) => {
      if (e?.status !== 400 && e?.status !== 422) throw e;
      throw Object.assign(new Error(`${NAME} could not make it: ${e.message}`), { rejected: true, status: e.status });
    });
    return /** @type {any} */ (await answer.json());
  } finally {
    ctx.signal.removeEventListener('abort', cancel);
  }
}

export default service(definition);

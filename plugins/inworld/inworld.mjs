// @ts-check
/**
 * Inworld with the person's own key: voice-over timed word by word (Realtime TTS-2 and TTS-2 Flash) and its voices,
 * and clips with sound from MiniMax's Hailuo 3 Turbo, which Inworld runs itself.
 * REST API (https://docs.inworld.ai/api-reference/introduction); the key is the Base64 credential Inworld gives, sent
 * as it is in a Basic Authorization header. A request says 2,000 characters at most, so a longer line is said in
 * parts cut at its sentences: their MP3s (constant 128 kbps) join as they are and their words move along by the
 * length of the parts before them. The language is the text's own (Inworld finds it).
 */
import { randomUUID } from 'node:crypto';
import { billedBy, call, clamp, download, isSampleVoice, landing, list, modelOf, mp3Seconds, mp4Facts, needed, notes, number, round, sampleVoice, service, serviceUrl, sleep, text, wavFirst, wordsFromTokens } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider @typedef {import('openfilm/service').RunContext} RunContext */

const NAME = 'Inworld';
/** How often a clip that is still being made is asked about (tests make it short). */
export const polling = { ms: 5000 };
/**
 * Each video model as Inworld's models list gives it (GET /llm/v1alpha/models?output_modalities=video, read
 * 2026-11-30): the id Inworld takes (`api`), its lengths, its one size, its shapes, and the most reference pictures it
 * takes. A clip from a first (and last) frame or from reference pictures, never both; each picture an https address
 * of at most 4,096 bytes (a picture written into the request is refused), so only where the run can link a file.
 * @type {Record<string, { api: string, name: string, seconds: [number, number], sizes: string[], ratios: string[], refs: number, maxPrompt: number }>}
 */
const VIDEO = {
  'minimax-h3-turbo': { api: 'inworld/models/minimax-h3-turbo', name: 'Hailuo 3 Turbo', seconds: [5, 10], sizes: ['768p'], ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], refs: 5, maxPrompt: 7000 },
};
/** What one of its video models makes: frames and reference pictures only where the run can give them a web address. */
export function videoModelSpec(/** @type {string} */ id, canLink = false) {
  const v = VIDEO[id];
  if (!v) return undefined;
  return /** @type {import('openfilm/service').ModelSpec} */ ({ ratios: v.ratios, seconds: v.seconds, sizes: v.sizes, refs: canLink ? v.refs : 0, frames: canLink });
}
/** the models it makes each kind of media with, the default first (https://docs.inworld.ai/tts/tts-models, inworld.ai/models) */
const MODELS = {
  tts: [
    { id: 'inworld-tts-2', name: 'TTS-2' },
    { id: 'inworld-tts-2-flash', name: 'TTS-2 Flash' },
  ],
  video: [
    { id: 'minimax-h3-turbo', name: 'MiniMax Hailuo 3 Turbo', spec: videoModelSpec('minimax-h3-turbo') },
  ],
};
/** the most one request says */
const MAX_TEXT = 2000;

/**
 * A line cut into parts of at most `max` characters, at a sentence's end where there is one, else at a space, else
 * anywhere.
 * @param {string} said @param {number} max
 */
export function parts(said, max = MAX_TEXT) {
  const out = [];
  let rest = said.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const at = Math.max(...[...head.matchAll(/[.!?。！？…]["'”’)]?\s*/gu)].map((m) => (m.index ?? 0) + m[0].length).filter((i) => i < max), 0)
      || head.lastIndexOf(' ') + 1
      || max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** A request to Inworld's API with the run's key, its answer as JSON. @param {import('openfilm/service').RunContext} ctx */
const inworld = async (/** @type {string} */ path, ctx, /** @type {RequestInit} */ init = {}) =>
  /** @type {any} */ (await (await call(NAME, `${serviceUrl('INWORLD', 'https://api.inworld.ai')}${path}`, { redirect: 'error', ...init, headers: { authorization: 'Basic {key}', ...init.headers } }, ctx)).json());

/**
 * Instant voice cloning (https://docs.inworld.ai/tts/instant-voice-cloning): a voice from up to 30 s of speech (the
 * rest is cut), free; the workspace keeps it until it is deleted, counted among its plan's custom voices.
 * @type {import('openfilm/service').VoiceClones}
 */
const ownClones = {
  async make(ctx, voice) {
    const body = await inworld('/voices/v1/voices:clone', ctx, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: voice.name, ...(voice.description ? { description: voice.description } : {}),
        voiceSamples: [{ audioData: Buffer.from(wavFirst(voice.wav, 30)).toString('base64') }], audioProcessingConfig: { removeBackgroundNoise: true } }),
    });
    const id = text(body?.voice?.voiceId);
    if (!id) throw new Error(`${NAME} returned no voice ID.`);
    return id;
  },
  async remove(ctx, voiceId) {
    await inworld(`/voices/v1/voices/${encodeURIComponent(voiceId)}`, ctx, { method: 'DELETE' });
  },
  async list(ctx) {
    const body = await inworld(`/voices/v1/voices?pageSize=2000&filter=${encodeURIComponent('owned = "true"')}`, ctx);
    return (Array.isArray(body?.voices) ? body.voices : []).filter((/** @type {any} */ v) => text(v.source) === 'IVC' && text(v.voiceId))
      .map((/** @type {any} */ v) => ({ voiceId: text(v.voiceId), name: text(v.displayName), description: text(v.description), language: text(v.languageCode) || null }));
  },
};

/** @type {Provider} */
const definition = {
  id: 'inworld',
  name: NAME,
  env: 'INWORLD_API_KEY',
  key: { hosts: ['api.inworld.ai'], urls: ['OPENFILM_INWORLD_URL'] },
  keysUrl: 'https://platform.inworld.ai/api-keys',
  pricingUrl: 'https://inworld.ai/pricing',
  billingUrl: 'https://platform.inworld.ai/billing',
  verbs: ['voice', 'tts', 'video'],
  models: MODELS,
  clones: ownClones,
  /* what one of its video models makes as OpenFilm's service runs it (it can link files) */
  modelSpec: (/** @type {string} */ verb, /** @type {string} */ model) => (verb === 'video' ? videoModelSpec(model, true) : undefined),
  renewResult: (/** @type {any} */ receipt, /** @type {RunContext} */ ctx) => renew(receipt, ctx),
  async run(verb, args, ctx) {
    const base = serviceUrl('INWORLD', 'https://api.inworld.ai');
    const send = async (/** @type {string} */ path, /** @type {RequestInit} */ init = {}) =>
      /** @type {any} */ (await (await call(NAME, `${base}${path}`, { ...init, headers: { authorization: 'Basic {key}', ...init.headers } }, ctx)).json());

    if (verb === 'voice') return voices(args, send);
    if (verb === 'video') return video(args, ctx, send);
    if (verb === 'tts') {
      /* a recording's voice (`--voice-sample`) is cloned for it: `--voice` then only names it in what the run says */
      const voice = text(args['voice-sample']) ? await sampleVoice(args, ctx, NAME, clones) : needed(args, 'voice');
      const named = text(args['voice-sample']) ? text(args.voice) || 'sample' : voice;
      const said = needed(args, 'text');
      const path = landing('audio/vo', args.out, 'mp3');
      const model = modelOf(MODELS, 'tts', ctx);
      /** @type {Buffer[]} */
      const audio = [];
      /** @type {{ token: string, start: number, end: number }[]} */
      const words = [];
      let at = 0;
      for (const part of parts(said)) {
        const body = await send('/tts/v1/voice', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: part, voiceId: voice, modelId: model, audioConfig: { audioEncoding: 'MP3', bitRate: 128000 }, timestampType: 'WORD' }),
        });
        if (typeof body?.audioContent !== 'string') throw new Error(`${NAME} answered without audio.`);
        const bytes = Buffer.from(body.audioContent, 'base64');
        const dur = mp3Seconds(new Uint8Array(bytes));
        const a = body.timestampInfo?.wordAlignment;
        if (Array.isArray(a?.words)) {
          for (const w of wordsFromTokens(a.words, a.wordStartTimeSeconds ?? [], a.wordEndTimeSeconds ?? [], dur)) {
            words.push({ token: w.token, start: round(w.start + at), end: round(w.end + at) });
          }
        }
        audio.push(bytes);
        at += dur;
      }
      const bytes = new Uint8Array(Buffer.concat(audio));
      const dur = mp3Seconds(bytes);
      return {
        files: [{ path, bytes }],
        index: [{ src: path, kind: 'audio', dur, text: said, voice: named, ...(words.length ? { words } : {}), from: { mode: 'synth', text: said, voice: named, provider: 'inworld', model } }],
        receipt: { provider: 'inworld', model, src: path, dur, voice: named, words: words.length },
        cost: billedBy(NAME),
      };
    }
    throw new Error(`${NAME} does not do ${verb}.`);
  },
};

/**
 * The workspace's voices (Inworld's own and the person's clones), searched by the prompt, then narrowed by language
 * and gender. Each as `openfilm media get voice` gives it: { voiceId, name, language, gender, description }. The
 * clones made from a recording a run brought (`isSampleVoice`) are left out: they are spoken by sending the recording
 * again, and on a workspace that speaks for many people they are other people's voices.
 * @param {Record<string, unknown>} args @param {(path: string) => Promise<any>} send
 */
async function voices(args, send) {
  const limit = clamp(Math.round(number(args.limit) ?? 5), 1, 100);
  const language = text(args.language).toLowerCase();
  const gender = text(args.gender).toLowerCase().slice(0, 1);
  const prompt = text(args.prompt).toLowerCase();
  const body = await send('/voices/v1/voices?pageSize=1000');
  const all = (Array.isArray(body?.voices) ? body.voices : []).map((/** @type {any} */ v) => {
    const sex = text(v.gender).toLowerCase();
    return {
      voiceId: text(v.voiceId),
      name: text(v.displayName) || text(v.voiceId),
      language: text(v.languageCode) || null,
      gender: sex === 'male' ? 'm' : sex === 'female' ? 'f' : null,
      description: text(v.description) || null,
      tags: (Array.isArray(v.tags) ? v.tags : []).map(text).join(' '),
    };
  }).filter((/** @type {any} */ v) => v.voiceId && !isSampleVoice(v.name)
    && (!language || !v.language || v.language.toLowerCase().startsWith(language))
    && (!gender || v.gender === gender));
  const said = [];
  const words = prompt.split(/\s+/).filter(Boolean);
  let found = all.filter((/** @type {any} */ v) => words.every((w) => `${v.name} ${v.description ?? ''} ${v.tags}`.toLowerCase().includes(w)));
  if (prompt && !found.length) {
    found = all;
    said.push(`no voice matched "${text(args.prompt)}"; these are others`);
  }
  return {
    files: [],
    index: [],
    receipt: { provider: 'inworld', voices: found.slice(0, limit).map((/** @type {any} */ v) => ({ voiceId: v.voiceId, name: v.name, language: v.language, gender: v.gender, description: v.description })), ...notes(said) },
  };
}

/**
 * A clip with sound (https://docs.inworld.ai/router/video-generation): `POST /v1/videos`, then the job asked after
 * until it is done, then its file from the signed address Inworld answers with (no key goes there). Made from the
 * prompt, from a first (and last) frame, or from reference pictures, at the lengths and the one size the model makes.
 * @param {Record<string, unknown>} args @param {RunContext} ctx @param {(path: string, init?: RequestInit) => Promise<any>} send
 */
async function video(args, ctx, send) {
  const prompt = needed(args, 'prompt');
  const path = landing('video', args.out, 'mp4');
  const model = modelOf(MODELS, 'video', ctx);
  const spec = VIDEO[model];
  for (const flag of ['video', 'voice', 'audio']) {
    if (list(args[flag]).length) throw new Error(`--${flag}: ${spec.name} at ${NAME} makes clips from a prompt and pictures only.`);
  }
  if ([...prompt].length > spec.maxPrompt) throw new Error(`--prompt: ${spec.name} takes ${spec.maxPrompt} characters at most.`);
  const said = [];
  const first = text(args['first-frame']);
  const last = text(args['last-frame']);
  let refs = list(args['input-reference']);
  if (refs.length && (first || last)) { said.push('reference pictures go with a clip made from the prompt: the frames were used'); refs = []; }
  if (refs.length > spec.refs) { said.push(`${spec.name} takes ${spec.refs} reference pictures: the rest were left out`); refs = refs.slice(0, spec.refs); }
  /* a picture goes to Inworld as a web address only */
  const address = async (/** @type {string} */ src, /** @type {string} */ flag) => {
    if (ctx.link) return ctx.link(src);
    throw new Error(`--${flag}: ${NAME} takes a picture only from a web address, and with your own key OpenFilm has nowhere to put your file for it, so here ${spec.name} makes clips from the prompt alone. OpenFilm's own service gives it an address.`);
  };
  const frames = [
    ...(first ? [{ type: 'image_url', image_url: { url: await address(first, 'first-frame') }, frame_type: 'first_frame' }] : []),
    ...(last ? [{ type: 'image_url', image_url: { url: await address(last, 'last-frame') }, frame_type: 'last_frame' }] : []),
  ];
  const references = [];
  for (const ref of refs) references.push({ type: 'image_url', image_url: { url: await address(ref, 'input-reference') } });
  const asked = number(args.duration) ?? 5;
  const seconds = clamp(Math.round(asked), ...spec.seconds);
  if (seconds !== asked) said.push(`${spec.name} makes ${spec.seconds[0]} to ${spec.seconds[1]} second clips: ${seconds} s`);
  const resolution = spec.sizes[0];
  const askedSize = text(args.resolution);
  if (askedSize && askedSize.toLowerCase() !== resolution) said.push(`${spec.name} makes ${resolution} only: ${resolution}`);
  const ratio = text(args['aspect-ratio']);
  const tall = ['9:21', '2:3', '3:4', '9:16'].includes(ratio);
  const aspect = !ratio || ratio === 'adaptive' ? null : spec.ratios.includes(ratio) ? ratio
    : tall ? '9:16' : ['4:3', '1:1'].includes(ratio) ? '1:1' : '16:9';
  if (aspect && aspect !== ratio) said.push(`${spec.name} makes ${spec.ratios.join(', ')} clips: ${aspect}`);
  const body = {
    model: spec.api, prompt, seconds, resolution,
    ...(aspect ? { aspect_ratio: aspect } : {}),
    ...(frames.length ? { frame_images: frames } : {}),
    ...(references.length ? { input_references: references } : {}),
  };

  /* a job taken before (saved, the run started again) is waited for, never submitted and paid again */
  const job = ctx.resume ?? await send('/v1/videos', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() }, body: JSON.stringify(body) });
  if (!text(job?.id)) throw new Error(`${NAME} did not take the request.`);
  await ctx.checkpoint?.(job);
  let state = job;
  while (state?.status !== 'completed') {
    if (['failed', 'cancelled'].includes(state?.status)) throw new Error(failure(state));
    await sleep(polling.ms, ctx.signal);
    state = await send(`/v1/videos/${encodeURIComponent(job.id)}`);
  }
  const signed = text(state.output?.videos?.[0]?.url);
  if (!signed) throw new Error(`${NAME} answered without the clip.`);
  let bytes = null, file;
  if (ctx.handOff) file = { path, url: signed, type: 'video/mp4' };
  else { bytes = (await download(NAME, signed, ctx)).bytes; file = { path, bytes }; }
  const facts = bytes ? mp4Facts(bytes) : null;
  const dur = facts?.seconds ?? seconds;
  const size = facts?.w && facts.h ? { w: facts.w, h: facts.h } : {};
  return {
    files: [file],
    index: [{ src: path, kind: 'video', ...size, dur, hasAudio: true, from: {
      mode: 'generate', prompt, provider: 'inworld', model, resolution, sec: dur,
      ...(first ? { firstFrame: first } : {}), ...(last ? { lastFrame: last } : {}), ...(references.length ? { refs } : {}),
    } }],
    receipt: { provider: 'inworld', model, src: path, dur, taskId: job.id, ...(size.w ? { width: size.w, height: size.h } : {}), hasAudio: true, resolution, ...notes(said) },
    cost: billedBy(NAME),
  };
}

/**
 * Why a clip was not made, with all Inworld said of it: its words, its code and status, and the job, which Inworld
 * keeps for 7 days and can be asked about again (`GET /v1/videos/<job>`). A failure on Inworld's side (a 5xx, as
 * MiniMax's `generation_failed` 503 that failed 4 of 21 clips in six minutes on 2026-12-12) is said to be worth
 * trying again; the run's own text was all the admin console had to go by.
 * @param {any} state the job as Inworld last answered
 */
export function failure(state) {
  const error = state?.error ?? {};
  const code = text(error.code);
  const status = number(error.http_status);
  const why = code === 'content_filtered' ? 'its content filter stopped it' : text(error.message).replace(/\.$/, '') || code || text(state?.status) || 'failed';
  const facts = [code, status ? String(status) : ''].filter(Boolean).join(', ');
  const job = text(state?.id);
  return `${NAME} could not make it: ${why}${facts ? ` (${facts})` : ''}.${job ? ` Job: ${job}.` : ''}${status !== null && status >= 500 ? ' It failed on Inworld\'s side: try again shortly.' : ''}`;
}

/** A made clip's signed address again (Inworld answers each asking with a fresh one, for 7 days); never submits a clip. */
/** @param {any} receipt @param {RunContext} ctx */
async function renew(receipt, ctx) {
  if (typeof receipt?.taskId !== 'string') return null;
  const base = serviceUrl('INWORLD', 'https://api.inworld.ai');
  const state = /** @type {any} */ (await (await call(NAME, `${base}/v1/videos/${encodeURIComponent(receipt.taskId)}`, { headers: { authorization: 'Basic {key}' } }, ctx)).json());
  const url = text(state?.output?.videos?.[0]?.url);
  return url ? { path: receipt.src, url, type: 'video/mp4' } : null;
}

const provider = service(definition);
export default provider;
/** Its voice clones, as the provider runs them (a door for each call). */
export const clones = /** @type {import('openfilm/service').VoiceClones} */ (provider.clones);
/** A made clip's signed address again, from its job; never a new clip (a door for the call). */
export const renewResult = /** @type {(receipt: any, ctx: { key?: string, door?: import('openfilm/service').Door, signal: AbortSignal }) => Promise<{ path: string, url: string, type: string } | null>} */ (provider.renewResult);

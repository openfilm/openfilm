// @ts-check
/**
 * Fish Audio with the person's own key: voice-over timed word by word (S3 Pro, Drama 3), its voice library, voices
 * cloned from a recording, and transcripts timed word by word (Transcribe 2 Pro). REST API
 * (https://docs.fish.audio/api-reference/introduction), the key as a Bearer token and the model in a `model` header.
 * Voice-over comes as a stream of events, each with a piece of the audio and the latest timings of the words
 * (/v1/tts/stream/with-timestamp). Its PCM is joined into a WAV. Fish Audio bills voice-over by the text's UTF-8 bytes,
 * so a Chinese, Japanese or Korean character costs as much as three English letters.
 */
import { billedBy, call, clamp, failure, isSampleVoice, landing, modelOf, needed, noBalance, notes, number, outOfBalance, sampleVoice, service, serviceUrl, sleep, speechUpload, text, wav, wavSeconds, wordsFromTokens } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider */
/** @typedef {import('openfilm/service').RunContext} RunContext */

const NAME = 'Fish Audio';
/** the models it makes each kind of media with, the default first (https://docs.fish.audio/developer-guide/models-pricing/models-overview) */
const MODELS = {
  /* S3 Pro: its recommended model ($15 per million bytes). Drama 3: one directed like an actor, in brackets ($50). */
  tts: [{ id: 's3-pro', name: 'S3 Pro' }, { id: 'drama-3', name: 'Drama 3' }],
  asr: [{ id: 'transcribe-2-pro', name: 'Transcribe 2 Pro' }],
};
/** What its voice-over is asked for: 16-bit mono PCM at 44.1 kHz, kept as a WAV. */
const RATE = 44100;
/** How long a request waits for a free place when the account runs as many as its plan allows (pay as you go: five). */
const ROOM_MS = 60_000;

/**
 * A request to Fish Audio's API with the run's key. A 429 means that every request the plan allows at once is running.
 * Fish Audio did not start the refused request and charged nothing for it, so it is sent again after 1, 2, 4… seconds,
 * for up to a minute.
 * @param {string} path @param {RunContext} ctx @param {RequestInit} [init]
 */
async function fish(path, ctx, init = {}) {
  const url = `${serviceUrl('FISHAUDIO', 'https://api.fish.audio')}${path}`;
  const until = Date.now() + ROOM_MS;
  for (let wait = 1000; ; wait = Math.min(2 * wait, 8000)) {
    const res = await call(NAME, url, { redirect: 'error', ...init, headers: { authorization: 'Bearer {key}', ...init.headers } }, ctx, { keep: [429] });
    if (res.status !== 429) return res;
    if (Date.now() + wait > until || outOfBalance(429, await res.clone().text().catch(() => ''))) {
      throw Object.assign(await failure(NAME, res, ctx), { status: 429, answered: /json/i.test(res.headers.get('content-type') ?? '') });
    }
    await res.body?.cancel();
    await sleep(wait, ctx.signal);
  }
}

/**
 * A voice cloned from a recording (https://docs.fish.audio/api-reference/endpoint/model/create-model): a private
 * voice model, ready as soon as it is made. Fish Audio writes down what the recording says itself. A plan holds only
 * so many private voices: when it has no room, `sampleVoice` deletes the clone used longest ago.
 * @type {import('openfilm/service').VoiceClones}
 */
const ownClones = {
  async make(ctx, voice) {
    const form = new FormData();
    form.set('type', 'tts');
    form.set('title', voice.name);
    if (voice.description) form.set('description', voice.description);
    form.set('train_mode', 'fast');
    form.set('visibility', 'private');
    form.append('voices', new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (voice.wav)], { type: 'audio/wav' }), 'reference.wav');
    const body = /** @type {any} */ (await (await fish('/model', ctx, { method: 'POST', body: form })).json());
    const id = text(body?._id);
    if (!id) throw new Error(`${NAME} returned no voice ID.`);
    return id;
  },
  async remove(ctx, voiceId) {
    await (await fish(`/model/${encodeURIComponent(voiceId)}`, ctx, { method: 'DELETE' })).body?.cancel();
  },
  async list(ctx) {
    const found = [];
    for (let page = 1; page <= 30; page++) {
      const body = /** @type {any} */ (await (await fish(`/model?${new URLSearchParams({ self: 'true', page_size: '100', page_number: String(page) })}`, ctx)).json());
      const items = Array.isArray(body?.items) ? body.items : [];
      for (const v of items) if (text(v?._id)) found.push({ voiceId: text(v._id), name: text(v.title), description: text(v.description) });
      if (!body?.has_more || !items.length) break;
    }
    return found;
  },
};

/** @type {Provider} */
const definition = {
  id: 'fishaudio',
  name: NAME,
  env: 'FISH_API_KEY',
  key: { hosts: ['api.fish.audio'], urls: ['OPENFILM_FISHAUDIO_URL'] },
  keysUrl: 'https://fish.audio/app/api-keys/',
  billingUrl: 'https://fish.audio/app/developers/billing/',
  pricingUrl: 'https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits',
  verbs: ['voice', 'tts', 'asr'],
  models: MODELS,
  clones: ownClones,
  async run(verb, args, ctx) {
    if (verb === 'voice') return voices(args, ctx);
    if (verb === 'tts') {
      /* a recording's voice (`--voice-sample`, one of My voices) is cloned for it: `--voice` then only names it */
      const voice = text(args['voice-sample']) ? await sampleVoice(args, ctx, NAME, clones) : needed(args, 'voice');
      if (/[\\/]/.test(voice)) throw new Error('Use a Fish Audio voice ID for --voice, or pass a recording with --voice-sample.');
      const named = text(args['voice-sample']) ? text(args.voice) || 'sample' : voice;
      const said = needed(args, 'text');
      const path = landing('audio/vo', args.out, 'wav');
      const model = modelOf(MODELS, 'tts', ctx);
      const res = await fish('/v1/tts/stream/with-timestamp', ctx, {
        method: 'POST',
        headers: { 'content-type': 'application/json', model },
        /* `normal`: its best quality, over the shortest wait for the first sound */
        body: JSON.stringify({ text: said, reference_id: voice, format: 'pcm', sample_rate: RATE, latency: 'normal' }),
      }).catch((error) => {
        if (error instanceof Error && /reference not found/i.test(error.message)) error.message = `${error.message.replace(/[.\s]*$/, '')}. Choose a Fish Audio voice and use its voice ID.`;
        throw error;
      });
      /** @type {Buffer[]} */
      const pcm = [];
      /** each part of the text Fish Audio spoke, by its number: where it starts in the audio and its words' latest timings */
      const parts = new Map();
      for (const event of events(await res.text())) {
        if (event.name === 'error') throw streamError(event);
        const e = event.data;
        if (!e || typeof e !== 'object') continue;
        if (typeof e.audio_base64 === 'string') pcm.push(Buffer.from(e.audio_base64, 'base64'));
        /* a later snapshot of a part takes the place of the one before: it is not added to it */
        if (Array.isArray(e.alignment?.segments)) parts.set(Number(e.chunk_seq) || 0, { at: Number(e.chunk_audio_offset_sec) || 0, segments: e.alignment.segments });
      }
      if (!pcm.length) throw new Error(`${NAME} answered without audio.`);
      const bytes = wav(new Uint8Array(Buffer.concat(pcm)), RATE);
      const dur = wavSeconds(bytes);
      const timed = [...parts.entries()].sort((a, b) => a[0] - b[0])
        .flatMap(([, p]) => /** @type {any[]} */ (p.segments).map((s) => ({ token: s?.text, start: Number(s?.start) + p.at, end: Number(s?.end) + p.at })));
      const words = wordsFromTokens(timed.map((t) => t.token), timed.map((t) => t.start), timed.map((t) => t.end), dur);
      return {
        files: [{ path, bytes }],
        index: [{ src: path, kind: 'audio', ...(dur !== null ? { dur } : {}), text: said, voice: named, ...(words.length ? { words } : {}), from: { mode: 'synth', text: said, voice: named, provider: 'fishaudio', model } }],
        receipt: { provider: 'fishaudio', model, src: path, dur, voice: named, words: words.length },
        cost: billedBy(NAME),
      };
    }
    if (verb === 'asr') {
      const src = needed(args, 'src');
      const upload = await speechUpload(src, ctx);
      const model = modelOf(MODELS, 'asr', ctx);
      const language = text(args.language);
      const form = new FormData();
      form.set('audio', upload.blob, upload.name);
      /* each word's time; no speaker markers and no cues such as [laughter] in the text */
      form.set('ignore_timestamps', 'false');
      form.set('diarize', 'false');
      form.set('tag_audio_events', 'false');
      if (language) form.set('language', language);
      const body = /** @type {any} */ (await (await fish('/v1/asr', ctx, { method: 'POST', headers: { model }, body: form })).json());
      const words = (Array.isArray(body?.segments) ? body.segments : [])
        .filter((/** @type {any} */ s) => Number.isFinite(s?.start) && text(s?.text))
        .map((/** @type {any} */ s) => ({ token: text(s.text), start: s.start, end: Number.isFinite(s.end) ? Math.max(s.end, s.start) : s.start }));
      const said = text(body?.text);
      return {
        files: [],
        index: [{ src, text: said, words, transcribed: true }],
        receipt: { provider: 'fishaudio', model, src, text: said, words: words.length, ...(text(body?.language_code) ? { language: text(body.language_code) } : {}) },
        cost: billedBy(NAME),
      };
    }
    throw new Error(`${NAME} does not do ${verb}.`);
  },
};

/**
 * The events of a server-sent stream: each its name (`message` unless it names one), its data, and that data as JSON
 * where it is JSON.
 * @param {string} stream
 */
function events(stream) {
  return stream.replace(/\r\n?/g, '\n').split('\n\n').flatMap((block) => {
    let name = 'message';
    const lines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) name = line.slice(6).trim();
      else if (line.startsWith('data:')) lines.push(line.slice(5).replace(/^ /, ''));
    }
    if (!lines.length) return [];
    const raw = lines.join('\n');
    /** @type {any} */
    let data = null;
    try { data = JSON.parse(raw); } catch { /* not JSON: said as it came */ }
    return [{ name, raw, data }];
  });
}

/** What an error event in the stream says: its balance, or its status and message. @param {{ raw: string, data: any }} event */
function streamError(event) {
  const status = Number(event.data?.status) || null;
  if (outOfBalance(status ?? 0, event.raw)) return noBalance(NAME);
  const reason = text(event.data?.message) || text(event.data?.detail) || event.raw.trim();
  return Object.assign(new Error(`${NAME} answered ${status ?? 'an error'}${reason ? `: ${reason.slice(0, 500)}` : ''}`), { ...(status ? { status } : {}), answered: true });
}

/**
 * The voices it can speak in, each as `openfilm media get voice` gives it: { voiceId, name, language, gender,
 * description }. The person's own come first (made in Fish Audio's app), then its public library, the most liked
 * first. Both are searched by the prompt, then narrowed by language and gender: a voice's tags say "male" or "female".
 * The recordings' clones (`isSampleVoice`) are left out. They are spoken by sending the recording again, and on an
 * account that speaks for many people they are other people's voices.
 * @param {Record<string, unknown>} args @param {RunContext} ctx
 */
async function voices(args, ctx) {
  const limit = clamp(Math.round(number(args.limit) ?? 5), 1, 100);
  /* its voices say their language by its code alone ("en", "zh") */
  const language = text(args.language).toLowerCase().split(/[-_]/)[0];
  const gender = text(args.gender).toLowerCase().slice(0, 1);
  const sex = gender === 'm' ? 'male' : gender === 'f' ? 'female' : '';
  const prompt = text(args.prompt);
  const page = async (/** @type {boolean} */ own, /** @type {boolean} */ search) => {
    const query = new URLSearchParams({
      page_size: '100',
      ...(own ? { self: 'true' } : { sort_by: 'score' }),
      ...(search && prompt ? { title: prompt } : {}),
      /* its own voices are narrowed here, below: a filter of the library may leave out a voice that says nothing */
      ...(!own && language ? { language } : {}),
      ...(!own && sex ? { tag: sex } : {}),
    });
    const body = /** @type {any} */ (await (await fish(`/model?${query}`, ctx)).json());
    /* one taken down, or still being made, can not be spoken in */
    return /** @type {any[]} */ (Array.isArray(body?.items) ? body.items : [])
      .filter((v) => v && !isSampleVoice(text(v.title)) && !v.dmca_taken_down && (!v.state || v.state === 'trained'));
  };
  const found = async (/** @type {boolean} */ search) => [...await page(true, search), ...await page(false, search)];
  const said = [];
  let all = await found(true);
  const shown = (/** @type {any[]} */ list) => list.map((v) => {
    const tags = /** @type {string[]} */ (Array.isArray(v.tags) ? v.tags.map(text).filter(Boolean) : []);
    const languages = /** @type {string[]} */ (Array.isArray(v.languages) ? v.languages.map(text).filter(Boolean) : []);
    const sexOf = tags.some((t) => /^female$/i.test(t)) ? 'f' : tags.some((t) => /^male$/i.test(t)) ? 'm' : null;
    const about = [text(v.description), tags.filter((t) => !/^(fe)?male$/i.test(t)).join(', ')].filter(Boolean).join(' — ');
    return { voiceId: text(v._id), name: text(v.title), language: languages.join(', ') || null, gender: sexOf, description: about || null, languages };
  }).filter((v, i, list) => v.voiceId && list.findIndex((w) => w.voiceId === v.voiceId) === i
    /* a voice that says nothing of its languages may speak any of them */
    && (!language || !v.languages.length || v.languages.some((l) => l.toLowerCase().startsWith(language)))
    && (!gender || v.gender === gender));
  let list = shown(all);
  if (prompt && !list.length) {
    all = await found(false);
    list = shown(all);
    said.push(`no voice matched "${prompt}"; these are others`);
  }
  return {
    files: [],
    index: [],
    receipt: { provider: 'fishaudio', voices: list.slice(0, limit).map(({ languages: _, ...v }) => v), ...notes(said) },
  };
}

const provider = service(definition);
export default provider;
/** Its voice clones, as the provider runs them (a door for each call). */
export const clones = /** @type {import('openfilm/service').VoiceClones} */ (provider.clones);

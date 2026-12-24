// @ts-check
/**
 * ElevenLabs with the person's own key: its voices, voice-over timed word by word, a recording's voice changed for
 * another's (its voice changer), sound effects, music and transcription. REST API
 * (https://elevenlabs.io/docs/api-reference), key in `xi-api-key`. Audio comes as constant 128 kbps MP3, so its length
 * is known from its size; a changed voice as PCM, so it is as long as what it was made from, to the sample.
 */
import { billedBy, call, clamp, failure, fitPcm, isSampleVoice, landing, modelOf, mp3Seconds, needed, notes, number, pcmBytes, round, sampleVoice, service, serviceUrl, speechPieces, speechUpload, STS_SPEECH_RATE, text, wav, wavPcm, wordsFromCharacters } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider @typedef {import('openfilm/service').RunContext} RunContext */

const NAME = 'ElevenLabs';
/** the models it makes each kind of media with, the default first (https://elevenlabs.io/docs/models) */
const MODELS = {
  tts: [
    { id: 'eleven_v4', name: 'Eleven v4' },
    { id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo' },
  ],
  sfx: [{ id: 'eleven_text_to_sound_v3', name: 'Sound Effects v3' }],
  music: [{ id: 'music_v2_5', name: 'Music v2.5' }, { id: 'music_v2', name: 'Music v2' }],
  asr: [{ id: 'scribe_v3', name: 'Scribe v3' }, { id: 'scribe_v2', name: 'Scribe v2' }],
  /* its voice changer: v2, which took the place of the two STS v2 models (deprecated in December 2026) */
  sts: [{ id: 'eleven_voice_changer_v2', name: 'Voice Changer v2' }],
};
const FORMAT = 'mp3_44100_128';
/** The most terms its voice search takes (`GET /v2/voices?search`): past them it refuses the search (400). */
const SEARCH_TERMS = 30;
/** The longest piece of a recording its voice changer takes at once: five minutes (a longer one goes in pieces). */
const STS_MOST_S = 290;
/**
 * What its voice changer answers with: 16-bit mono PCM at 24 kHz, a sample for each of what it was given (44.1 kHz PCM
 * needs its Pro plan; MP3 has an encoder's delay that would put the voice late). A changed voice is kept as a WAV.
 */
const STS_OUT_RATE = 24000;
/** Silence after a changed voice (s): its clip, as long as what it changes, never asks past its file's end. */
const STS_TAIL_S = 0.02;

/** A request to ElevenLabs' API with the run's key. @param {RunContext} ctx */
const elevenlabs = (/** @type {string} */ path, ctx, /** @type {RequestInit} */ init = {}) =>
  call(NAME, `${serviceUrl('ELEVENLABS', 'https://api.elevenlabs.io')}${path}`, { redirect: 'error', ...init, headers: { 'xi-api-key': '{key}', ...init.headers } }, ctx);

/**
 * Instant voice cloning (https://elevenlabs.io/docs/api-reference/voices/ivc/create): on a paid plan, no charge for the
 * clone itself; the account keeps it in one of its plan's custom voice slots until it is deleted.
 * @type {import('openfilm/service').VoiceClones}
 */
const ownClones = {
  async make(ctx, voice) {
    const form = new FormData();
    form.set('name', voice.name);
    if (voice.description) form.set('description', voice.description);
    if (voice.language) form.set('labels', JSON.stringify({ language: voice.language }));
    form.append('files', new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (voice.wav)], { type: 'audio/wav' }), 'reference.wav');
    const body = /** @type {any} */ (await (await elevenlabs('/v1/voices/add', ctx, { method: 'POST', body: form })).json());
    const id = text(body?.voice_id);
    if (!id) throw new Error(`${NAME} returned no voice ID.`);
    return id;
  },
  async remove(ctx, voiceId) {
    await (await elevenlabs(`/v1/voices/${encodeURIComponent(voiceId)}`, ctx, { method: 'DELETE' })).body?.cancel();
  },
  async list(ctx) {
    const found = [];
    let cursor = '';
    for (let page = 0; page < 30; page++) {
      const query = new URLSearchParams({ page_size: '100', category: 'cloned', ...(cursor ? { next_page_token: cursor } : {}) });
      const body = /** @type {any} */ (await (await elevenlabs(`/v2/voices?${query}`, ctx)).json());
      for (const v of body?.voices ?? []) {
        if (v?.is_owner !== false && text(v?.voice_id)) found.push({ voiceId: text(v.voice_id), name: text(v.name), description: text(v.description) });
      }
      if (!body?.has_more || !text(body?.next_page_token) || body.next_page_token === cursor) break;
      cursor = text(body.next_page_token);
    }
    return found;
  },
};

/** @type {Provider} */
const definition = {
  id: 'elevenlabs',
  name: NAME,
  env: 'ELEVENLABS_API_KEY',
  key: { hosts: ['api.elevenlabs.io'], urls: ['OPENFILM_ELEVENLABS_URL'] },
  keysUrl: 'https://elevenlabs.io/app/settings/api-keys',
  billingUrl: 'https://elevenlabs.io/app/subscription',
  pricingUrl: 'https://elevenlabs.io/pricing/api',
  verbs: ['voice', 'tts', 'sts', 'sfx', 'music', 'asr'],
  models: MODELS,
  speechFormat: 'mp3',
  clones: ownClones,
  async run(verb, args, ctx) {
    const base = serviceUrl('ELEVENLABS', 'https://api.elevenlabs.io');
    const send = (/** @type {string} */ path, /** @type {RequestInit} */ init = {}, retryThrottle = false, /** @type {number[]} */ keep = []) =>
      call(NAME, `${base}${path}`, { ...init, headers: { 'xi-api-key': '{key}', ...init.headers } }, ctx, { retryThrottle, keep });
    const post = (/** @type {string} */ path, /** @type {unknown} */ body) =>
      send(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    if (verb === 'voice') return voices(args, send);
    if (verb === 'tts') {
      /* a recording's voice (`--voice-sample`) is cloned for it: `--voice` then only names it in what the run says */
      const voice = text(args['voice-sample']) ? await sampleVoice(args, ctx, NAME, clones) : needed(args, 'voice');
      if (/[\\/]/.test(voice)) throw new Error('Use an ElevenLabs voice ID for --voice, or pass a recording with --voice-sample.');
      const named = text(args['voice-sample']) ? text(args.voice) || 'sample' : voice;
      const said = needed(args, 'text');
      const path = landing('audio/vo', args.out, 'mp3');
      const model = modelOf(MODELS, 'tts', ctx);
      const response = await post(`/v1/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?output_format=${FORMAT}`, { text: said, model_id: model }).catch((error) => {
        if (error instanceof Error && /invalid (?:voice )?id|voice with voice_id .*not found/i.test(error.message)) {
          error.message += ' Choose an ElevenLabs voice and use its voice ID.';
        }
        throw error;
      });
      const body = await response.json();
      if (typeof body?.audio_base64 !== 'string') throw new Error(`${NAME} answered without audio.`);
      const bytes = new Uint8Array(Buffer.from(body.audio_base64, 'base64'));
      const dur = mp3Seconds(bytes);
      const a = body.alignment ?? body.normalized_alignment;
      const words = Array.isArray(a?.characters) ? wordsFromCharacters(a.characters, a.character_start_times_seconds ?? [], a.character_end_times_seconds ?? [], dur) : [];
      return {
        files: [{ path, bytes }],
        index: [{ src: path, kind: 'audio', dur, text: said, voice: named, ...(words.length ? { words } : {}), from: { mode: 'synth', text: said, voice: named, provider: 'elevenlabs', model } }],
        receipt: { provider: 'elevenlabs', model, src: path, dur, voice: named, words: words.length },
        cost: billedBy(NAME),
      };
    }
    if (verb === 'sts') {
      /* a recording's voice (a voice of My voices) is cloned for it, as for voice-over */
      const voice = text(args['voice-sample']) ? await sampleVoice(args, ctx, NAME, clones) : needed(args, 'voice');
      if (/[\\/]/.test(voice)) throw new Error('Use an ElevenLabs voice ID for --voice.');
      const named = text(args['voice-sample']) ? text(args.voice) || 'sample' : voice;
      const src = needed(args, 'src');
      const speech = wavPcm(await ctx.read(src));
      if (!speech || speech.rate !== STS_SPEECH_RATE || !speech.samples.length) throw new Error(`${src} came to ${NAME}'s voice changer as no 16 kHz speech.`);
      const model = modelOf(MODELS, 'sts', ctx);
      const path = landing('audio/vo', args.out, 'wav');
      const ratio = STS_OUT_RATE / speech.rate;
      /** @type {Uint8Array[]} */
      const parts = [];
      for (const [from, to] of speechPieces(speech.samples, speech.rate, STS_MOST_S)) {
        const form = new FormData();
        form.set('model_id', model);
        /* raw 16-bit mono PCM at 16 kHz, as its docs name it */
        form.set('file_format', 'pcm_s16le_16');
        form.set('audio', new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (pcmBytes(speech.samples.subarray(from, to)))], { type: 'application/octet-stream' }), 'speech.pcm');
        const res = await send(`/v1/voice-changer/${encodeURIComponent(voice)}?output_format=pcm_${STS_OUT_RATE}`, { method: 'POST', body: form }, true, [400]).then(async (answer) => {
          if (answer.ok) return answer;
          /* its check for copyrighted music, which a song behind the speech can fail too: a 400 of its own */
          if (/copyrighted_material_detected/.test(await answer.clone().text())) {
            await answer.body?.cancel();
            throw Object.assign(new Error(`${NAME} found copyrighted music in ${src} and did not change the voice. Choose a part with no song behind the speech.`), { status: 400, answered: true });
          }
          throw Object.assign(await failure(NAME, answer, ctx), { status: answer.status, answered: /json/i.test(answer.headers.get('content-type') ?? '') });
        }).catch((error) => {
          if (error instanceof Error && /invalid (?:voice )?id|voice with voice_id .*not found|voice_not_found/i.test(error.message)) {
            error.message += ' Choose an ElevenLabs voice and use its voice ID.';
          }
          throw error;
        });
        parts.push(fitPcm(new Uint8Array(await res.arrayBuffer()), Math.round((to - from) * ratio)));
      }
      parts.push(new Uint8Array(Math.round(STS_TAIL_S * STS_OUT_RATE) * 2));
      const pcm = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const part of parts) { pcm.set(part, at); at += part.length; }
      const dur = round(pcm.length / 2 / STS_OUT_RATE);
      const part = { ...(number(args.from) ? { from: number(args.from) } : {}), ...(number(args.to) !== null ? { to: number(args.to) } : {}) };
      return {
        files: [{ path, bytes: wav(pcm, STS_OUT_RATE) }],
        index: [{ src: path, kind: 'audio', dur, voice: named, from: { mode: 'sts', src, ...part, voice: named, provider: 'elevenlabs', model } }],
        receipt: { provider: 'elevenlabs', model, src: path, dur, voice: named, of: src },
        cost: billedBy(NAME),
      };
    }
    if (verb === 'sfx' || verb === 'music') {
      const prompt = needed(args, 'prompt');
      const sec = number(args.sec);
      const path = landing(verb === 'sfx' ? 'audio/sfx' : 'audio/music', args.out, 'mp3');
      const model = modelOf(MODELS, verb, ctx);
      const res = verb === 'sfx'
        ? await post(`/v1/sound-generation?output_format=${FORMAT}`, { text: prompt, model_id: model, ...(sec !== null ? { duration_seconds: clamp(sec, 0.5, 30) } : {}) })
        : await post(`/v1/music?output_format=${FORMAT}`, { prompt, model_id: model, ...(sec !== null ? { music_length_ms: Math.round(clamp(sec, 3, 600) * 1000) } : {}) });
      const staged = ctx.handOff && ctx.keep ? await ctx.keep(path, res) : null;
      const bytes = staged ? new Uint8Array() : new Uint8Array(await res.arrayBuffer());
      const dur = staged ? Math.round(staged.bytes * 8 / 128_000 * 1000) / 1000 : mp3Seconds(bytes);
      return {
        files: [staged ?? { path, bytes }],
        index: [{ src: path, kind: 'audio', dur, from: { mode: 'generate', prompt, ...(sec !== null ? { sec } : {}), provider: 'elevenlabs', model } }],
        receipt: { provider: 'elevenlabs', model, src: path, dur },
        cost: billedBy(NAME),
      };
    }
    if (verb === 'asr') {
      const src = needed(args, 'src');
      const upload = await speechUpload(src, ctx);
      const model = modelOf(MODELS, 'asr', ctx);
      const form = new FormData();
      form.set('model_id', model);
      form.set('file', upload.name.endsWith('.mp3') ? new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (withSilence(new Uint8Array(await upload.blob.arrayBuffer())))], { type: upload.blob.type }) : upload.blob, upload.name);
      form.set('timestamps_granularity', 'word');
      form.set('tag_audio_events', 'false');
      form.set('temperature', '0');
      const body = await (await send('/v1/speech-to-text', { method: 'POST', body: form }, true)).json();
      const words = (Array.isArray(body?.words) ? body.words : [])
        .filter((/** @type {any} */ w) => w?.type === 'word' && Number.isFinite(w.start) && text(w.text))
        .map((/** @type {any} */ w) => ({ token: text(w.text), start: w.start, end: Number.isFinite(w.end) ? w.end : w.start }));
      const said = text(body?.text);
      return {
        files: [],
        index: [{ src, text: said, words, transcribed: true }],
        receipt: { provider: 'elevenlabs', model, src, text: said, words: words.length, ...(body?.language_code ? { language: body.language_code } : {}) },
        cost: billedBy(NAME),
      };
    }
    throw new Error(`${NAME} does not do ${verb}.`);
  },
};

/**
 * Speech as OpenFilm sends it (MP3, MPEG-2 layer III at 16 kHz mono) with a second of silence after it: Scribe v3 at
 * times drops the last words of a recording that stops right after them, never with a second of silence after
 * (measured 2026-11-13). 28 frames of 576 samples at 32 kbps, each its header and nothing to play. Any other MP3 as it is.
 * @param {Uint8Array} mp3
 */
export function withSilence(mp3) {
  let at = 0;
  if (mp3[0] === 0x49 && mp3[1] === 0x44 && mp3[2] === 0x33) at = 10 + ((mp3[6] << 21) | (mp3[7] << 14) | (mp3[8] << 7) | mp3[9]);
  const speech = mp3[at] === 0xff && (mp3[at + 1] & 0xfe) === 0xf2 && ((mp3[at + 2] >> 2) & 3) === 2 && (mp3[at + 3] >> 6) === 3;
  if (!speech) return mp3;
  const frame = new Uint8Array(144);
  frame.set([0xff, 0xf3, 0x48, 0xc0]);
  const out = new Uint8Array(mp3.length + 28 * frame.length);
  out.set(mp3);
  for (let i = 0; i < 28; i++) out.set(frame, mp3.length + i * frame.length);
  return out;
}

/**
 * The account's voices (its own and the premade ones), searched by the prompt, then by language and gender. Each as
 * `openfilm media get voice` gives it: { voiceId, name, language, gender, description }. The recordings' clones
 * (`isSampleVoice`) are left out: they are spoken by sending the recording again, and on an account that speaks for
 * many people they are other people's voices.
 * @param {Record<string, unknown>} args @param {(path: string) => Promise<Response>} send
 */
async function voices(args, send) {
  const limit = clamp(Math.round(number(args.limit) ?? 5), 1, 100);
  const language = text(args.language).toLowerCase();
  const gender = text(args.gender).toLowerCase().slice(0, 1);
  /* its search takes 30 terms at most, and punctuation parts them as spaces do ("warm, deep-voiced" is three) */
  let terms = text(args.prompt).split(/[\s\p{P}\p{S}]+/u).filter(Boolean).slice(0, SEARCH_TERMS);
  const page = async (/** @type {string} */ search) => {
    const query = new URLSearchParams({ page_size: '100', ...(search ? { search } : {}) });
    const body = await (await send(`/v2/voices?${query}`)).json();
    return /** @type {any[]} */ (Array.isArray(body?.voices) ? body.voices : []).filter((v) => !isSampleVoice(text(v?.name)));
  };
  const said = [];
  /** @type {any[]} */
  let found;
  for (;;) {
    try {
      found = await page(terms.join(' '));
      break;
    } catch (error) {
      /* counted more terms than these, its own way: as many fewer as it says, or no search at all */
      const many = error instanceof Error && /too many search terms \((\d+)\)\. maximum allowed is (\d+)/i.exec(error.message);
      if (!many || !terms.length) throw error;
      const keep = Math.floor(terms.length * Number(many[2]) / Number(many[1]));
      terms = keep < terms.length ? terms.slice(0, keep) : [];
      said.push(terms.length ? `searched by its first ${terms.length} words: ${NAME} takes ${many[2]} search terms at most` : `searched by no words: ${NAME} counted too many in it`);
    }
  }
  const prompt = terms.join(' ');
  if (prompt && !found.length) {
    found = await page('');
    said.push(`no voice matched "${prompt}"; these are others`);
  }
  const list = found.map((v) => {
    const labels = v.labels && typeof v.labels === 'object' ? v.labels : {};
    const languages = [...new Set([...(Array.isArray(v.verified_languages) ? v.verified_languages.map((/** @type {any} */ l) => text(l?.language)) : []), text(labels.language)].filter(Boolean))];
    const sex = text(labels.gender).toLowerCase();
    return {
      voiceId: text(v.voice_id),
      name: text(v.name),
      language: languages.join(', ') || null,
      gender: sex === 'male' ? 'm' : sex === 'female' ? 'f' : null,
      description: text(v.description) || [labels.description, labels.accent, labels.age, labels.use_case].map(text).filter(Boolean).join(', ') || null,
      languages,
    };
  }).filter((v) => v.voiceId
    /* a voice that says nothing of its languages speaks them all (the multilingual model) */
    && (!language || !v.languages.length || v.languages.some((l) => l.toLowerCase().startsWith(language)))
    && (!gender || v.gender === gender));
  return {
    files: [],
    index: [],
    receipt: { provider: 'elevenlabs', voices: list.slice(0, limit).map(({ languages: _, ...v }) => v), ...notes(said) },
  };
}

const provider = service(definition);
export default provider;
/** Its voice clones, as the provider runs them (a door for each call). */
export const clones = /** @type {import('openfilm/service').VoiceClones} */ (provider.clones);

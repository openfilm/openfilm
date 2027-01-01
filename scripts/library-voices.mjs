#!/usr/bin/env node
// @ts-check
/**
 * The library's voices (library/voices.json): the ready-made voices of the voice-over services OpenFilm offers
 * (ElevenLabs Eleven v4, Inworld TTS-2, Cartesia Sonic 3.6, Doubao TTS 3.0), as each service lists them, each with its
 * service's own sample, or an AAC preview synthesized in the same voice.
 *
 *   ELEVENLABS_API_KEY=… INWORLD_API_KEY=… CARTESIA_API_KEY=… node scripts/library-voices.mjs [--make-samples]
 *   DOUBAO_SPEECH_API_KEY=… node scripts/library-voices.mjs --provider=doubao [--make-samples]
 *
 * Listing voices and samples is free. ElevenLabs, Inworld, and Cartesia keep their current catalog entries when no key is
 * set. A voice the library already had keeps its sample, which is published; the samples of the new ones are left in
 * library/voices/, to upload (packages/openfilm/scripts/library-publish.mjs).
 *
 *   ElevenLabs  its own voices (premade), every voice its Voice Library features, and the most used of the library in
 *               each language (its twenty thousand are too many to browse): only those billed at its usual rate,
 *               with a notice period before they leave, and without live moderation
 *   Inworld     all its own voices
 *   Cartesia    all its public voices; a voice it gives no sample of has one made with `--make-samples` (Sonic 3.6
 *               says LINES in its language, a few cents for them all), else none
 *   Doubao      TTS 3.0's voice list, without credentials, with its official recordings. With `--make-samples`, a voice
 *               without one speaks one sentence. TTS 2.0's voices stay, `legacy`: the model is taken down, no list offers
 *               them, but the podcast model speaks them in a dialogue (it does not speak TTS 3.0's) and films made with
 *               them name them.
 *
 * `featured`: the service picked it (ElevenLabs' own voices and the ones its library features); `uses`: how much it is
 * used, where the service says (ElevenLabs: characters spoken in a year), to list the most used first; `dialogue: false`:
 * Doubao's podcast model refuses it (doubao-dialogue.mjs DIALOGUE_REFUSED) or does not list it (TTS 3.0's voices: its
 * speakers are its own, TTS 2.0's and cloned voices), so it makes no pair.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { doubaoVoices } from '../plugins/doubao/scripts/doubao-voices.mjs';
import { doubaoTts, isTts3Voice } from '../plugins/doubao/doubao-tts.mjs';
import { tts3VoiceFor } from '../plugins/doubao/doubao-voices-2.mjs';
import { tempPath, writeAtomic } from '../packages/openfilm/studio/server/atomic.mjs';

const LIBRARY = fileURLToPath(new URL('../packages/openfilm/library/', import.meta.url));
const OUT = join(LIBRARY, 'voices.json');
/* a sample: one channel, small, its first seconds */
const SAMPLE_SECONDS = 15;

/**
 * @typedef {{ provider: string, id: string, name: string, description: string | null, gender: 'm' | 'f' | 'n' | null,
 *   age: 'young' | 'middle' | 'old' | null, language: string | null, accent: string | null, tags: string[], sample: string | null,
 *   featured: boolean, uses: number | null, sampleSource?: string | null, dialogue?: false, legacy?: true, now?: string }} Voice
 * @typedef {{ voice: Voice, fetch: () => Promise<Uint8Array | null> }} Found
 */

/** The services, in the order the library shows them, each with the models a voice of it speaks with. */
const PROVIDERS = [
  { id: 'elevenlabs', name: 'ElevenLabs', models: [{ id: 'eleven_v4', name: 'Eleven v4' }, { id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo' }] },
  { id: 'inworld', name: 'Inworld', models: [{ id: 'inworld-tts-2', name: 'TTS-2' }, { id: 'inworld-tts-2-flash', name: 'TTS-2 Flash' }] },
  { id: 'cartesia', name: 'Cartesia', models: [{ id: 'sonic-3.6', name: 'Sonic 3.6' }] },
  { id: 'doubao', name: 'Doubao', models: [{ id: 'seed-tts-3.0', name: 'Doubao TTS 3.0' }] },
];

const sleep = (/** @type {number} */ ms) => new Promise((done) => setTimeout(done, ms));
const str = (/** @type {unknown} */ v) => (typeof v === 'string' ? v.trim() : '');
const sex = (/** @type {unknown} */ v) => {
  const s = str(v).toLowerCase();
  return s === 'male' || s === 'masculine' ? 'm' : s === 'female' || s === 'feminine' ? 'f' : s === 'neutral' || s === 'gender_neutral' ? 'n' : null;
};
const ageOf = (/** @type {unknown} */ v) => {
  const s = str(v).toLowerCase();
  return s === 'young' ? 'young' : s === 'middle_aged' || s === 'middle aged' ? 'middle' : s === 'old' || s === 'elderly' ? 'old' : null;
};
/** "informative_educational" → "informative educational" */
const words = (/** @type {unknown} */ v) => str(v).replace(/[_-]+/g, ' ');
const fileName = (/** @type {string} */ id) => id.replace(/[^\w.-]+/g, '_');

/** GET as JSON, asked again a few times when the service says to wait. @param {string} url @param {Record<string, string>} headers */
async function json(url, headers) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers });
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && i < 5) { await sleep(1000 * 2 ** i); continue; }
    throw new Error(`${url.split('?')[0]} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

/** GET as bytes (null when it is not there). @param {string} url @param {Record<string, string>} [headers] */
async function bytes(url, headers = {}) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers });
    if (res.ok) return new Uint8Array(await res.arrayBuffer());
    if ((res.status === 429 || res.status >= 500) && i < 5) { await sleep(1000 * 2 ** i); continue; }
    return null;
  }
}

/* ElevenLabs' library: how many of the most used are kept in each language (the rest of the world's: `OTHER`) */
const ELEVEN_LANGUAGES = { en: 240, zh: 60, ja: 60, ko: 60, es: 60, fr: 30, de: 30, pt: 30, it: 30, hi: 30, ar: 30, ru: 30, tr: 20, pl: 20, nl: 20, id: 20, vi: 20 };

/** "Bella - Professional, Bright, Warm" is Bella, those three words her tags. @param {string} full */
const nameAndTags = (full) => {
  const [name, ...rest] = full.split(/\s+-\s+/);
  return { name: name?.trim() || full, tags: rest.join(' - ').split(',').map(str).filter(Boolean) };
};

/**
 * ElevenLabs' own voices, the ones its Voice Library features, and the most used there in each language.
 * @param {string} key @returns {Promise<Found[]>}
 */
async function elevenlabs(key) {
  const auth = { 'xi-api-key': key };
  /** @type {Map<string, Found>} */
  const found = new Map();
  const own = await json('https://api.elevenlabs.io/v2/voices?category=premade&page_size=100', auth);
  for (const v of own.voices ?? []) {
    const labels = v.labels ?? {};
    const { name, tags } = nameAndTags(str(v.name));
    found.set(str(v.voice_id), {
      voice: {
        provider: 'elevenlabs', id: str(v.voice_id), name, description: str(v.description) || null,
        gender: sex(labels.gender), age: ageOf(labels.age), language: str(labels.language) || null, accent: words(labels.accent) || null,
        tags: [...new Set([...tags, words(labels.use_case)].filter(Boolean))], sample: null, featured: true, uses: null,
      },
      fetch: () => (v.preview_url ? bytes(v.preview_url) : Promise.resolve(null)),
    });
  }
  /** a voice of the library, when it is billed as any other, will not leave at once, and is not moderated live */
  const take = (/** @type {any} */ v) => {
    const id = str(v.voice_id);
    if (!id || found.has(id) || (v.rate ?? 1) !== 1 || v.fiat_rate || !(v.notice_period >= 30) || v.live_moderation_enabled) return false;
    const { name, tags } = nameAndTags(str(v.name));
    found.set(id, {
      voice: {
        provider: 'elevenlabs', id, name, description: str(v.description) || null, gender: sex(v.gender), age: ageOf(v.age),
        language: str(v.locale) || str(v.language) || null, accent: words(v.accent) || null,
        tags: [...new Set([...tags, words(v.descriptive), words(v.use_case)].filter(Boolean))], sample: null,
        featured: v.featured === true, uses: typeof v.usage_character_count_1y === 'number' ? v.usage_character_count_1y : null,
      },
      fetch: () => (v.preview_url ? bytes(v.preview_url) : Promise.resolve(null)),
    });
    return true;
  };
  const library = (/** @type {string} */ query) => json(`https://api.elevenlabs.io/v1/shared-voices?page_size=100&${query}`, auth);
  for (const v of (await library('featured=true')).voices ?? []) take(v);
  for (const [language, most] of Object.entries(ELEVEN_LANGUAGES)) {
    let kept = 0;
    for (let page = 0; kept < most && page < 10; page++) {
      const body = await library(`language=${language}&sort=usage_character_count_1y&page=${page}`);
      for (const v of body.voices ?? []) if (kept < most && take(v)) kept++;
      if (!body.has_more) break;
    }
  }
  return [...found.values()];
}

/** Inworld's own voices (its system voices); a sample is asked for each, a few a second (its limit is lower). @param {string} key @returns {Promise<Found[]>} */
async function inworld(key) {
  const auth = { authorization: `Basic ${key}` };
  const body = await json(`https://api.inworld.ai/voices/v1/voices?pageSize=2000&filter=${encodeURIComponent('source="SYSTEM"')}`, auth);
  return (body.voices ?? []).map((/** @type {any} */ v) => ({
    voice: {
      provider: 'inworld', id: str(v.voiceId), name: str(v.displayName) || str(v.voiceId), description: str(v.description) || null,
      gender: sex(v.gender), age: ageOf(v.ageGroup), language: str(v.languageCode) || null, accent: null,
      tags: (Array.isArray(v.tags) ? v.tags : []).map(words).filter(Boolean), sample: null, featured: false, uses: null,
    },
    fetch: async () => {
      await sleep(350);
      const said = await json(`https://api.inworld.ai/tts/v1/voice:preview?voice_id=${encodeURIComponent(str(v.voiceId))}&model_id=inworld-tts-2`, auth).catch(() => null);
      return typeof said?.audioContent === 'string' ? new Uint8Array(Buffer.from(said.audioContent, 'base64')) : null;
    },
  }));
}

/**
 * What a voice says in a sample made for it, in its own language (library-voice-lines.json): its name, and OpenFilm's
 * welcome. Thai says who speaks as a man (`m`) or a woman does.
 * @type {Record<string, string | { m: string, f: string }>}
 */
const LINES = JSON.parse(readFileSync(new URL('./library-voice-lines.json', import.meta.url), 'utf8'));

/** The line a voice says in its sample, by its language (English when there is none for it). @param {Voice} v */
function sampleLine(v) {
  const tag = v.language ?? 'en';
  const lang = LINES[tag] ? tag : LINES[tag.split(/[-_]/)[0]] ? tag.split(/[-_]/)[0] : 'en';
  const line = LINES[lang];
  const text = typeof line === 'string' ? line : v.gender === 'm' ? line.m : line.f;
  return { text: text.replace('{name}', v.name), language: lang.split('-')[0] };
}

const MAKE_SAMPLES = process.argv.includes('--make-samples');

/** Cartesia's public voices. @param {string} key @returns {Promise<Found[]>} */
async function cartesia(key) {
  const auth = { authorization: `Bearer ${key}`, 'cartesia-version': '2026-08-14' };
  /** @type {any[]} */
  const all = [];
  for (let after = ''; ;) {
    const body = await json(`https://api.cartesia.ai/voices?limit=100&is_owner=false&expand[]=preview_file_url${after ? `&starting_after=${after}` : ''}`, auth);
    all.push(...(body.data ?? []));
    if (!body.has_more || !body.next_page) break;
    after = body.next_page;
  }
  return all.filter((v) => v.access === 'public').map((v) => {
    const native = (Array.isArray(v.accents) ? v.accents : []).find((/** @type {any} */ a) => a?.is_native);
    /** @type {Voice} */
    const voice = {
      provider: 'cartesia', id: str(v.id), name: str(v.name) || str(v.id), description: str(v.description) || null,
      gender: sex(v.gender), age: null, language: str(native?.locale) || str(v.language) || null, accent: words(native?.accent) || null,
      tags: str(v.tagline) ? [str(v.tagline)] : [], sample: null, featured: false, uses: null,
    };
    /* its own sample; else one made, its line said in its language by Sonic 3.6 (MP3) */
    const made = async () => {
      const { text, language } = sampleLine(voice);
      const res = await fetch('https://api.cartesia.ai/tts/bytes', {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ model_id: 'sonic-3.6', transcript: text, voice: { mode: 'id', id: voice.id }, language,
          output_format: { container: 'mp3', sample_rate: 44100, bit_rate: 128000 } }),
      });
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
    };
    return { voice, fetch: () => (v.preview_file_url ? bytes(v.preview_file_url, auth) : MAKE_SAMPLES ? made() : Promise.resolve(null)) };
  });
}

const LISTS = { elevenlabs: [elevenlabs, 'ELEVENLABS_API_KEY'], inworld: [inworld, 'INWORLD_API_KEY'], cartesia: [cartesia, 'CARTESIA_API_KEY'] };

/** The sample made small: one channel, 64 kbps AAC, its first seconds. @param {Uint8Array} raw @param {string} out */
function small(raw, out) {
  const input = tempPath(out);
  const tmp = `${input}.m4a`;
  try {
    writeFileSync(input, raw);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', input, '-t', String(SAMPLE_SECONDS), '-ac', '1', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', tmp]);
    renameSync(tmp, out);
  } finally {
    rmSync(input, { force: true });
    rmSync(tmp, { force: true });
  }
}

/** TTS 3.0's voices, those without a public recording heard in a preview, then the older ones as they were. @param {Voice[]} previous */
async function doubao(previous) {
  /** @type {Voice[]} */
  const voices = await doubaoVoices();
  /* its podcast model lists none of them: they take no part in a dialogue (a pair of two voices) */
  for (const voice of voices) voice.dialogue = false;
  const older = previous.filter((v) => !isTts3Voice(v.id)).map(({ now: _, ...v }) => ({ ...v, name: v.name.replace(/ 2\.0$/, ''), legacy: /** @type {const} */ (true) }));
  /* alone, TTS 3.0 speaks for each: `now` is that voice of its list; for one it has beside its list, the 2.0 voice of the same person */
  const listed = new Set(voices.map((v) => v.id));
  const persons = new Map(older.flatMap((v) => { const { id, same } = tts3VoiceFor(v.id); return same ? [[id, v.id]] : []; }));
  for (const voice of /** @type {Voice[]} */ (older)) {
    const { id } = tts3VoiceFor(voice.id);
    const now = listed.has(id) ? id : persons.get(id);
    if (!now) throw new Error(`${voice.id}: no voice of the library speaks for it (${id}).`);
    if (now !== voice.id) voice.now = now;
  }
  const key = MAKE_SAMPLES ? process.env.DOUBAO_SPEECH_API_KEY : undefined;
  const kept = new Map(previous.map((v) => [v.id, v.sample]));
  const official = voices.filter((v) => v.sampleSource).length;
  const missing = voices.filter((voice) => {
    if (voice.sample) return false;
    const rel = `voices/doubao/${fileName(voice.id)}.m4a`;
    if (kept.get(voice.id) === rel || existsSync(join(LIBRARY, rel))) voice.sample = rel;
    return !voice.sample;
  });
  console.log(`Doubao: ${voices.length} voices, ${official} official samples, ${missing.length} without a preview; ${older.length} older ones kept for dialogues`);
  if (MAKE_SAMPLES && !key && missing.length) {
    console.warn('Doubao needs DOUBAO_SPEECH_API_KEY to make the missing previews.');
    process.exitCode = 1;
  }
  if (!key || !missing.length) return [...voices, ...older];

  mkdirSync(join(LIBRARY, 'voices', 'doubao'), { recursive: true });
  let next = 0;
  let made = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < missing.length) {
      const voice = missing[next++];
      const { text, language } = sampleLine(voice);
      const sentence = [...new Intl.Segmenter(language, { granularity: 'sentence' }).segment(text)].at(-1)?.segment.trim() || text;
      const rel = `voices/doubao/${fileName(voice.id)}.m4a`;
      try {
        const result = await doubaoTts({ text: sentence, voice: voice.id, language, out: 'preview' }, {
          key, model: 'seed-tts-3.0', root: '', signal: AbortSignal.timeout(30_000), say: () => {},
        });
        const sample = result.files[0];
        if (!sample || !('bytes' in sample) || !sample.bytes?.length) throw new Error('No preview audio returned.');
        small(sample.bytes, join(LIBRARY, rel));
        voice.sample = rel;
        made++;
      } catch (error) {
        console.warn(`Doubao: ${voice.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }));
  console.log(`Doubao: made ${made} of ${missing.length} missing previews`);
  if (made < missing.length) process.exitCode = 1;
  return [...voices, ...older];
}

const before = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { voices: [] };
const previousDoubao = /** @type {Voice[]} */ (before.voices).filter((v) => v.provider === 'doubao');
/** Doubao's voices as its lists give them (TTS 3.0's first), for the place of one the library did not have. */
const listedDoubao = new Map();
/** @type {Voice[]} */
const voices = [];
for (const provider of PROVIDERS) {
  const selected = process.argv.find((arg) => arg.startsWith('--provider='))?.slice('--provider='.length);
  if (selected && selected !== provider.id) { voices.push(...before.voices.filter((/** @type {Voice} */ v) => v.provider === provider.id)); continue; }
  if (provider.id === 'doubao') {
    const found = await doubao(previousDoubao);
    found.forEach((v, index) => listedDoubao.set(v.id, index));
    voices.push(...found);
    continue;
  }
  const [list, env] = /** @type {[(key: string) => Promise<Found[]>, string]} */ (LISTS[/** @type {keyof typeof LISTS} */ (provider.id)]);
  const key = process.env[env];
  if (!key) {
    const kept = before.voices.filter((/** @type {Voice} */ v) => v.provider === provider.id);
    console.log(`${provider.name}: no ${env}, ${kept.length} voices kept as they were`);
    voices.push(...kept);
    continue;
  }
  /* the service's picks first, then the most used, then by name */
  const found = (await list(key)).filter((f) => f.voice.id).sort((a, b) => Number(b.voice.featured) - Number(a.voice.featured)
    || (b.voice.uses ?? 0) - (a.voice.uses ?? 0) || a.voice.name.localeCompare(b.voice.name));
  mkdirSync(join(LIBRARY, 'voices', provider.id), { recursive: true });
  /* a voice the library had has its sample published already, whether or not it is on this computer */
  const had = new Map(before.voices.filter((/** @type {Voice} */ v) => v.provider === provider.id).map((/** @type {Voice} */ v) => [v.id, v.sample]));
  let made = 0;
  let next = 0;
  /* Inworld's are asked for one after another (its limit); the others' a few at a time */
  await Promise.all(Array.from({ length: provider.id === 'inworld' ? 1 : 6 }, async () => {
    while (next < found.length) {
      const { voice, fetch: sample } = found[next++];
      const rel = `voices/${provider.id}/${fileName(voice.id)}.m4a`;
      const file = join(LIBRARY, rel);
      if (had.get(voice.id) !== rel && !existsSync(file)) {
        const raw = await sample().catch(() => null);
        if (raw?.length) { small(raw, file); made++; }
      }
      if (had.get(voice.id) === rel || existsSync(file)) voice.sample = rel;
    }
  }));
  voices.push(...found.map((f) => f.voice));
  const gone = [...had.keys()].filter((id) => !found.some((f) => f.voice.id === id)).length;
  console.log(`${provider.name}: ${found.length} voices, ${found.filter((f) => !had.has(f.voice.id)).length} new, ${gone} gone, ${made} samples made, ${found.filter((f) => f.voice.sample).length} with a sample`);
}

/* Mandarin as the other services say it (ElevenLabs says `cmn`) */
for (const v of voices) if (v.language) v.language = v.language.replace(/^cmn\b/, 'zh');
/*
 * Doubao's TTS 3.0 voices first, since the first voice in a language is a Canvas default and TTS 3.0 is Doubao's own
 * first model. Within each model keep the existing order, so a refresh moves no default; a voice new to the library
 * follows, in the order its list gives.
 */
const doubaoOrder = new Map(previousDoubao.map((v, index) => [v.id, index]));
const doubaoRank = (/** @type {Voice} */ v) => v.provider !== 'doubao' ? 0
  : (isTts3Voice(v.id) ? 0 : 1e6) + (doubaoOrder.get(v.id) ?? doubaoOrder.size + (listedDoubao.get(v.id) ?? 0));
/* Within each service: its picks, existing Doubao voices, previews, most used, then names. */
const order = PROVIDERS.map((p) => p.id);
voices.sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider) || Number(b.featured) - Number(a.featured)
  || doubaoRank(a) - doubaoRank(b) || Number(Boolean(b.sample)) - Number(Boolean(a.sample)) || (b.uses ?? 0) - (a.uses ?? 0) || a.name.localeCompare(b.name));
await writeAtomic(OUT, `${JSON.stringify({ version: 1, providers: PROVIDERS, voices }, null, 1)}\n`);
console.log(`${voices.length} voices → ${OUT}`);

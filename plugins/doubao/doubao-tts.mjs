// @ts-check
/**
 * Doubao Speech's voice-over with its stock voices: TTS 3.0 (its own API at voice.cn-beijing.volces.com,
 * https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-intro) and TTS 2.0 (the HTTP TTS v3 at
 * openspeech.bytedance.com). Each speaks only its own voices: TTS 3.0's are multilingual, `multi_…_v3_…`, and every other
 * stock voice is TTS 2.0's. A voice of the other model is spoken by the model it belongs to, and the run says so. TTS 3.0
 * took 2.0's place (`legacy`): no list offers 2.0 or its voices, and films made with them still speak.
 */
import { randomUUID } from 'node:crypto';
import { billedBy, call, failure, landing, libraryVoicesOf, needed, serviceUrl, sleep, wav, wavSeconds } from 'openfilm/service';

/** `dialogue`: the model that speaks two voices taking turns (doubao-dialogue.mjs); a run with two voices takes it. */
export const DOUBAO_TTS_MODELS = [
  { id: 'seed-tts-3.0', name: 'Doubao TTS 3.0' },
  { id: 'seed-tts-2.0', name: 'Doubao TTS 2.0', legacy: true },
  { id: 'seed-podcast', name: 'Doubao Podcast · two voices', dialogue: true },
];
const TTS3 = 'seed-tts-3.0';
const TTS2 = 'seed-tts-2.0';
/** TTS 3.0's name at Doubao (its `model_id`). */
const TTS3_MODEL_ID = 'doubao-seed-tts-3.0';
/** Whether a voice is one of TTS 3.0's: `multi_<gender>_<name>_v3_<series>_bigtts` (its voice list, voice-list-3-0-1). */
export const isTts3Voice = (/** @type {string} */ voice) => /^multi_\w+_v3_[a-z]+_bigtts$/.test(voice);
/**
 * The same complete stock catalog the resource library shows (openfilm/service libraryVoicesOf). Where the services
 * run without the library beside them (OpenFilm's service ships them alone), none: the person's Studio has the
 * catalog, and a voice's language is then the text's own.
 */
export const DOUBAO_VOICES = libraryVoicesOf('doubao');
/**
 * How long to wait before asking again when Doubao answers 55000000 (its own speech service failed) before any audio:
 * once. It does so for about one voice-over in 26 on OpenFilm's service, on short lines and many voices alike (86 of
 * 2,258, every day of 2026-11-28 to 12-11), and nothing was made yet (tests make it short). TTS 3.0's `internal_error`
 * before any audio is asked again the same way.
 */
export const internalErrorWaits = { ms: [1500] };

/**
 * The languages TTS 3.0 speaks (`language_code`), and those it times word by word (`enable_subtitle`; with its own
 * guess of the language, one it cannot time refuses the request), as its language list says
 * (https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-language-support, checked 2026-12-20). Chinese dialects
 * are `zh-CN-x-<place>`, all timed.
 */
const TTS3_LANGUAGES = new Set(('af am ar as ast az be bg bn bs ca ceb ckb cs cy da de el en en-GB es es-MX et fa fi fil fr fuv gl gu ha he hi '
  + 'hr hu hy id ig is it ja jv ka kam kea kk km kn ko ky lb lg ln lo lt luo lv mi mk ml mn mr ms mt my ne nl no nso ny oc ory pa pl ps pt '
  + 'pt-BR ro ru sd sk sl sn sq sr sv sw ta te tg th tr uk umb ur uz vi wo xh yo yue zh zu').split(' '));
const TTS3_TIMED = new Set('ar bn de el en en-GB es es-MX fil fr id it ja ko ms nl pl pt pt-BR ro ru th tr uk vi yue zh'.split(' '));

/** TTS 3.0's code for a language asked (`en-US` is `en`, `zh-CN-x-sichuan` itself), or null: its own guess then. */
export function tts3Language(/** @type {string} */ language) {
  if (!language) return null;
  const lower = language.toLowerCase();
  if (/^zh-cn-x-[a-z]+$/.test(lower)) return `zh-CN-x-${lower.slice(8)}`;
  const exact = [...TTS3_LANGUAGES].find((c) => c.toLowerCase() === lower);
  if (exact) return exact;
  const base = lower.split(/[-_]/)[0];
  return TTS3_LANGUAGES.has(base) ? base : null;
}
const timed = (/** @type {string} */ code) => TTS3_TIMED.has(code) || code.startsWith('zh-CN-x-');

/** @param {Record<string, unknown>} args @param {import('openfilm/service').RunContext} ctx */
export async function doubaoTts(args, ctx) {
  const said = needed(args, 'text');
  const voice = needed(args, 'voice');
  const asked = ctx.model ?? TTS3;
  if (!DOUBAO_TTS_MODELS.some((m) => m.id === asked && !m.dialogue)) throw new Error('Choose a Doubao Speech TTS model.');
  /* each model speaks its own voices: a voice of the other is spoken by its own */
  const model = isTts3Voice(voice) ? TTS3 : TTS2;
  const notes = model === asked ? [] : [`${voice} is a ${model === TTS3 ? 'Doubao TTS 3.0' : 'Doubao TTS 2.0'} voice: spoken by ${model === TTS3 ? 'Doubao TTS 3.0' : 'Doubao TTS 2.0'}`];
  const language = String(args.language || '').toLowerCase();
  for (let attempt = 0; ; attempt++) {
    try {
      if (model === TTS3) {
        const { pcm, words, requestId } = await synthesize3(said, voice, tts3Language(language), ctx);
        return landed(pcm, words, requestId, said, voice, model, args, notes);
      }
      const known = String(language || DOUBAO_VOICES.find((v) => v.id === voice)?.language || '').toLowerCase();
      const subtitles = (!known || /^(zh|en)(-|$)/.test(known)) && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Cyrillic}]/u.test(said);
      const { pcm, words, requestId } = await synthesize(said, voice, model, subtitles, ctx);
      return landed(pcm, words, requestId, said, voice, model, args, notes);
    } catch (e) {
      if (!(e instanceof Error && /** @type {any} */ (e).internal) || attempt >= internalErrorWaits.ms.length) throw e;
      ctx.say?.(`Doubao's speech service failed before any audio (${/** @type {any} */ (e).code}): asking again in ${(internalErrorWaits.ms[attempt] / 1000).toFixed(1)} s`);
      await sleep(internalErrorWaits.ms[attempt], ctx.signal);
    }
  }
}

/**
 * Reads a voice-over as Doubao streams it, a JSON object a line, until it ends: `consume` takes each line.
 * @param {Response} res @param {(line: string) => void} consume
 */
async function lines(res, consume) {
  if (!res.body) throw new Error('Doubao returned no audio stream.');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let bytesSeen = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytesSeen += value.byteLength;
      if (bytesSeen > 100 << 20) throw new Error('Doubao audio exceeded 100 MB.');
      pending += decoder.decode(value, { stream: true });
      const all = pending.split('\n'); pending = all.pop() ?? '';
      for (const line of all) if (line.trim()) consume(line);
    }
    pending += decoder.decode();
    if (pending.trim()) consume(pending);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/**
 * A word timing as Doubao gives it (seconds), kept once and only when it makes sense.
 * @param {{ token: string, start: number, end: number }[]} words @param {Set<string>} seen @param {any} w
 */
function addWord(words, seen, w) {
  if (typeof w?.word !== 'string' || !w.word.trim() || !Number.isFinite(w.startTime) || !Number.isFinite(w.endTime) || w.startTime < 0 || w.endTime < w.startTime) return;
  const key = `${w.startTime}/${w.endTime}/${w.word}`;
  if (!seen.has(key)) { words.push({ token: w.word, start: w.startTime, end: w.endTime }); seen.add(key); }
}

/**
 * One request to TTS 2.0: its audio, and its words' timings where it gave them. An error of Doubao's own speech service
 * (55000000) before any audio is `internal`: worth asking once more, unless Doubao says the voice is not this model's
 * (the same code, and no second try mends it). What it said is in the error, short: the code alone tells nothing.
 * @param {string} said @param {string} voice @param {string} model @param {boolean} subtitles @param {import('openfilm/service').RunContext} ctx
 */
async function synthesize(said, voice, model, subtitles, ctx) {
  const requestId = randomUUID();
  const res = await call('Doubao', serviceUrl('DOUBAO_TTS', 'https://openspeech.bytedance.com/api/v3/tts/unidirectional'), {
    method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'X-Api-Key': '{key}',
      'X-Api-Resource-Id': model, 'X-Api-Request-Id': requestId },
    body: JSON.stringify({ req_params: { text: said, speaker: voice,
      audio_params: { format: 'pcm', sample_rate: 24000, ...(subtitles ? { enable_subtitle: true } : {}) } } }),
  }, ctx);
  /** @type {Buffer[]} */
  const pcm = [];
  /** @type {{ token: string, start: number, end: number }[]} */
  const words = [];
  const seen = new Set();
  await lines(res, (line) => {
    const event = JSON.parse(line);
    const code = event.code;
    if (code !== 0 && code !== 20000000) {
      const why = typeof event.message === 'string' ? event.message.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
      const otherVoice = /resource id.*mismatch.*speaker/i.test(why);
      const hint = otherVoice ? ' Doubao TTS 2.0 does not speak this voice: choose another Doubao voice.'
        : code === 55000000 ? ' Doubao reported an internal speech service error. Try again shortly.' : '';
      throw Object.assign(new Error(`Doubao synthesis failed (${code ?? 'unknown'}${why ? `: ${why}` : ''}). Request: ${requestId}.${hint}`),
        { internal: code === 55000000 && !otherVoice && !pcm.length, code });
    }
    if (typeof event.data === 'string' && event.data) pcm.push(Buffer.from(event.data, 'base64'));
    for (const w of event.sentence?.words ?? []) addWord(words, seen, w);
  });
  if (!pcm.length) throw new Error('Doubao returned no audio.');
  return { pcm, words, requestId };
}

/**
 * One request to TTS 3.0 (`POST /api/v3/text-to-speech/{voice}/streaming`): its audio as 24 kHz PCM, and its words'
 * timings where it gave them (`alignment` events, in seconds). With its own guess of the language, one it cannot time
 * refuses the timings: asked once more without them. Its `internal_error` before any audio is `internal`.
 * @param {string} said @param {string} voice @param {string | null} language @param {import('openfilm/service').RunContext} ctx
 */
async function synthesize3(said, voice, language, ctx) {
  const url = `${serviceUrl('DOUBAO_VOICE', 'https://voice.cn-beijing.volces.com')}/api/v3/text-to-speech/${encodeURIComponent(voice)}/streaming`;
  let subtitles = language === null || timed(language);
  for (;;) {
    const requestId = randomUUID();
    const res = await call('Doubao', url, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'X-Api-Key': '{key}', 'X-Request-Id': requestId },
      body: JSON.stringify({ text: said, model_id: TTS3_MODEL_ID, ...(language ? { language_code: language } : {}),
        output_format: { format: 'pcm', sample_rate: 24000 }, ...(subtitles ? { enable_subtitle: true } : {}) }),
    }, ctx, { keep: [400, 500] });
    if (res.status === 400 || res.status === 500) {
      const error = /** @type {any} */ (await res.clone().json().catch(() => null))?.error ?? {};
      /* its guess of the language is one it does not time: the voice-over without timings */
      if (res.status === 400 && subtitles && language === null && /subtitle|字幕|timestamp|时间戳/i.test(`${error.param ?? ''} ${error.message ?? ''}`)) {
        await res.body?.cancel();
        subtitles = false;
        continue;
      }
      const refused = await failure('Doubao', res, ctx);
      throw Object.assign(refused, { status: res.status, answered: true, code: error.code ?? res.status, internal: res.status === 500 },
        res.status === 500 ? { message: `${refused.message} Request: ${requestId}.` } : {});
    }
    /** @type {Buffer[]} */
    const pcm = [];
    /** @type {{ token: string, start: number, end: number }[]} */
    const words = [];
    const seen = new Set();
    let ended = false;
    await lines(res, (line) => {
      const event = JSON.parse(line);
      if (event.event === 'audio' && typeof event.audio === 'string' && event.audio) pcm.push(Buffer.from(event.audio, 'base64'));
      else if (event.event === 'alignment') for (const w of event.words ?? []) addWord(words, seen, w);
      else if (event.event === 'final') ended = true;
      else if (event.event === 'error') {
        const code = event.error?.code ?? 'unknown';
        throw Object.assign(new Error(`Doubao synthesis failed (${code}${event.error?.message ? `: ${event.error.message}` : ''}). Request: ${requestId}.`),
          { internal: code === 'internal_error' && !pcm.length, code });
      }
    });
    if (!pcm.length) throw new Error(`Doubao returned no audio. Request: ${requestId}.`);
    if (!ended) throw new Error(`Doubao's voice-over stopped before its end. Request: ${requestId}.`);
    return { pcm, words, requestId };
  }
}

/**
 * The voice-over as a file, its index line and its receipt.
 * @param {Buffer[]} pcm @param {{ token: string, start: number, end: number }[]} words @param {string} requestId
 * @param {string} said @param {string} voice @param {string} model @param {Record<string, unknown>} args @param {string[]} notes
 */
function landed(pcm, words, requestId, said, voice, model, args, notes) {
  const bytes = wav(new Uint8Array(Buffer.concat(pcm)), 24000);
  const dur = wavSeconds(bytes);
  const path = landing('audio/vo', args.out, 'wav');
  const timed = words.filter((w) => dur !== null && w.end <= dur + 0.15).sort((a, b) => a.start - b.start);
  return { files: [{ path, bytes }], index: [{ src: path, kind: 'audio', dur, text: said, voice, ...(timed.length ? { words: timed } : {}),
    from: { mode: 'synth', provider: 'doubao', model, voice, text: said } }],
    receipt: { provider: 'doubao', model, src: path, dur, voice, words: timed.length, requestId, ...(notes.length ? { notes } : {}) }, cost: billedBy('Doubao') };
}

// @ts-check
/**
 * Doubao Speech's voice-over with its stock voices: TTS 3.0 (its own API at voice.cn-beijing.volces.com,
 * https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-intro), whose voices are multilingual, `multi_…_v3_…`.
 * TTS 2.0 was taken down on 2026-12-29: a film, a board or an older app that still names it, or one of its voices, is
 * spoken by TTS 3.0, by the same person's voice there or the nearest one (doubao-voices-2.mjs), and the run says so.
 */
import { randomUUID } from 'node:crypto';
import { billedBy, call, failure, landing, libraryVoicesOf, needed, outOfBalance, serviceUrl, sleep, wav, wavSeconds } from 'openfilm/service';
import { isTts3Voice, tts3VoiceFor } from './doubao-voices-2.mjs';

export { isTts3Voice };

const TTS3 = 'seed-tts-3.0';
/**
 * `dialogue`: the model that speaks two voices taking turns (doubao-dialogue.mjs); a run with two voices takes it.
 * `legacy`: TTS 2.0's id, which now runs TTS 3.0, so who had chosen it goes on speaking; no menu lists it.
 */
export const DOUBAO_TTS_MODELS = [
  { id: TTS3, name: 'Doubao TTS 3.0' },
  { id: 'seed-tts-2.0', name: 'Doubao TTS 3.0', legacy: true },
  { id: 'seed-podcast', name: 'Doubao Podcast · two voices', dialogue: true },
];
/** TTS 3.0's name at Doubao (its `model_id`). */
const TTS3_MODEL_ID = 'doubao-seed-tts-3.0';
/** The stock voices the resource library lists (openfilm/service libraryVoicesOf); none where the services run without it. */
export const DOUBAO_VOICES = libraryVoicesOf('doubao');
/**
 * How long to wait before asking again when Doubao's own speech service failed (`internal_error`) before any audio: once,
 * since nothing was made yet (tests make it short).
 */
export const internalErrorWaits = { ms: [1500] };
/**
 * How long a voice-over waits for a free place when the account makes as many at once as it may (ten, 2026-12-29): the
 * one refused was not started nor charged, so it is sent again after 1, 2, 4… seconds, for up to a minute (tests make it short).
 */
export const roomWaits = { first: 1000, most: 8000, all: 60_000 };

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
  if (!DOUBAO_TTS_MODELS.some((m) => m.id === (ctx.model ?? TTS3) && !m.dialogue)) throw new Error('Choose a Doubao Speech TTS model.');
  const { id, same } = tts3VoiceFor(voice);
  const notes = id === voice ? [] : [same ? `${voice} was a Doubao TTS 2.0 voice: spoken by the same voice in Doubao TTS 3.0, ${id}`
    : `${voice} was a Doubao TTS 2.0 voice that Doubao TTS 3.0 does not have: spoken by the nearest one, ${id}`];
  const language = tts3Language(String(args.language || ''));
  for (let attempt = 0; ; attempt++) {
    try {
      const { pcm, words, requestId } = await synthesize(said, id, language, ctx);
      return landed(pcm, words, requestId, said, id, args, notes);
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
 * One request to TTS 3.0 (`POST /api/v3/text-to-speech/{voice}/streaming`): its audio as 24 kHz PCM, and its words'
 * timings where it gave them (`alignment` events, in seconds). With its own guess of the language, one it cannot time
 * refuses the timings: asked once more without them. A 429 waits for a free place (`roomWaits`). Its `internal_error`
 * before any audio is `internal`.
 * @param {string} said @param {string} voice @param {string | null} language @param {import('openfilm/service').RunContext} ctx
 */
async function synthesize(said, voice, language, ctx) {
  const url = `${serviceUrl('DOUBAO_VOICE', 'https://voice.cn-beijing.volces.com')}/api/v3/text-to-speech/${encodeURIComponent(voice)}/streaming`;
  let subtitles = language === null || timed(language);
  const until = Date.now() + roomWaits.all;
  let wait = roomWaits.first;
  for (;;) {
    const requestId = randomUUID();
    const res = await call('Doubao', url, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'X-Api-Key': '{key}', 'X-Request-Id': requestId },
      body: JSON.stringify({ text: said, model_id: TTS3_MODEL_ID, ...(language ? { language_code: language } : {}),
        output_format: { format: 'pcm', sample_rate: 24000 }, ...(subtitles ? { enable_subtitle: true } : {}) }),
    }, ctx, { keep: [400, 403, 429, 500] });
    if (res.status === 429 && Date.now() + wait <= until && !outOfBalance(429, await res.clone().text().catch(() => ''))) {
      await res.body?.cancel();
      await sleep(wait, ctx.signal);
      wait = Math.min(2 * wait, roomWaits.most);
      continue;
    }
    if ([400, 403, 429, 500].includes(res.status)) {
      const error = /** @type {any} */ (await res.clone().json().catch(() => null))?.error ?? {};
      /* its guess of the language is one it does not time: the voice-over without timings */
      if (res.status === 400 && subtitles && language === null && /subtitle|字幕|timestamp|时间戳/i.test(`${error.param ?? ''} ${error.message ?? ''}`)) {
        await res.body?.cancel();
        subtitles = false;
        continue;
      }
      /* a voice it does not have comes as a 403 with the key in order: said as what it is */
      if (res.status === 403 && /mismatch.*speaker/i.test(String(error.message ?? ''))) {
        await res.body?.cancel();
        throw Object.assign(new Error(`Doubao TTS 3.0 does not speak the voice ${voice}: choose another Doubao voice (\`openfilm media get voice\`). Request: ${requestId}.`), { status: 403, answered: true, code: error.code });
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
 * @param {string} said @param {string} voice @param {Record<string, unknown>} args @param {string[]} notes
 */
function landed(pcm, words, requestId, said, voice, args, notes) {
  const bytes = wav(new Uint8Array(Buffer.concat(pcm)), 24000);
  const dur = wavSeconds(bytes);
  const path = landing('audio/vo', args.out, 'wav');
  const timed = words.filter((w) => dur !== null && w.end <= dur + 0.15).sort((a, b) => a.start - b.start);
  return { files: [{ path, bytes }], index: [{ src: path, kind: 'audio', dur, text: said, voice, ...(timed.length ? { words: timed } : {}),
    from: { mode: 'synth', provider: 'doubao', model: TTS3, voice, text: said } }],
    receipt: { provider: 'doubao', model: TTS3, src: path, dur, voice, words: timed.length, requestId, ...(notes.length ? { notes } : {}) }, cost: billedBy('Doubao') };
}

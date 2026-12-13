// @ts-check
/** Doubao Speech's HTTP TTS v3 (TTS 2.0) with its stock voices. */
import { randomUUID } from 'node:crypto';
import { billedBy, call, landing, libraryVoicesOf, needed, serviceUrl, sleep, wav, wavSeconds } from 'openfilm/service';

/** `dialogue`: the model that speaks two voices taking turns (doubao-dialogue.mjs); a run with two voices takes it. */
export const DOUBAO_TTS_MODELS = [
  { id: 'seed-tts-2.0', name: 'Doubao TTS 2.0' },
  { id: 'seed-podcast', name: 'Doubao Podcast · two voices', dialogue: true },
];
/**
 * The same complete stock catalog the resource library shows (openfilm/service libraryVoicesOf). Where the services
 * run without the library beside them (OpenFilm's service ships them alone), none: the person's Studio has the
 * catalog, and a voice's language is then the text's own.
 */
export const DOUBAO_VOICES = libraryVoicesOf('doubao');
/**
 * How long to wait before asking again when Doubao answers 55000000 (its own speech service failed) before any audio:
 * once. It does so for about one voice-over in 26 on OpenFilm's service, on short lines and many voices alike (86 of
 * 2,258, every day of 2026-11-28 to 12-11), and nothing was made yet (tests make it short).
 */
export const internalErrorWaits = { ms: [1500] };

/** @param {Record<string, unknown>} args @param {import('openfilm/service').RunContext} ctx */
export async function doubaoTts(args, ctx) {
  const said = needed(args, 'text');
  const voice = needed(args, 'voice');
  const model = ctx.model ?? 'seed-tts-2.0';
  if (!DOUBAO_TTS_MODELS.some((m) => m.id === model && !m.dialogue)) throw new Error('Choose a Doubao Speech TTS model.');
  const language = String(args.language || DOUBAO_VOICES.find((v) => v.id === voice)?.language || '').toLowerCase();
  const subtitles = (!language || /^(zh|en)(-|$)/.test(language)) && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Cyrillic}]/u.test(said);
  for (let attempt = 0; ; attempt++) {
    try {
      const { pcm, words, requestId } = await synthesize(said, voice, model, subtitles, ctx);
      return landed(pcm, words, requestId, said, voice, model, args);
    } catch (e) {
      if (!(e instanceof Error && /** @type {any} */ (e).internal) || attempt >= internalErrorWaits.ms.length) throw e;
      ctx.say?.(`Doubao's speech service failed before any audio (55000000): asking again in ${(internalErrorWaits.ms[attempt] / 1000).toFixed(1)} s`);
      await sleep(internalErrorWaits.ms[attempt], ctx.signal);
    }
  }
}

/**
 * One request to Doubao: its audio, and its words' timings where it gave them. An error of Doubao's own speech service
 * (55000000) before any audio is `internal`: worth asking once more.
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
  let pending = '';
  let bytesSeen = 0;
  const consume = (/** @type {string} */ line) => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    const code = event.code;
    if (code !== 0 && code !== 20000000) {
      const hint = code === 55000000 ? ' Doubao reported an internal speech service error. Try again shortly.' : '';
      throw Object.assign(new Error(`Doubao synthesis failed (${code ?? 'unknown'}). Request: ${requestId}.${hint}`), { internal: code === 55000000 && !pcm.length });
    }
    if (typeof event.data === 'string' && event.data) pcm.push(Buffer.from(event.data, 'base64'));
    for (const w of event.sentence?.words ?? []) {
      if (typeof w.word !== 'string' || !w.word.trim() || !Number.isFinite(w.startTime) || !Number.isFinite(w.endTime) || w.startTime < 0 || w.endTime < w.startTime) continue;
      const key = `${w.startTime}/${w.endTime}/${w.word}`;
      if (!seen.has(key)) { words.push({ token: w.word, start: w.startTime, end: w.endTime }); seen.add(key); }
    }
  };
  if (!res.body) throw new Error('Doubao returned no audio stream.');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytesSeen += value.byteLength;
      if (bytesSeen > 100 << 20) throw new Error('Doubao audio exceeded 100 MB.');
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split('\n'); pending = lines.pop() ?? '';
      for (const line of lines) consume(line);
    }
    pending += decoder.decode();
    consume(pending);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  if (!pcm.length) throw new Error('Doubao returned no audio.');
  return { pcm, words, requestId };
}

/**
 * The voice-over as a file, its index line and its receipt.
 * @param {Buffer[]} pcm @param {{ token: string, start: number, end: number }[]} words @param {string} requestId
 * @param {string} said @param {string} voice @param {string} model @param {Record<string, unknown>} args
 */
function landed(pcm, words, requestId, said, voice, model, args) {
  const bytes = wav(new Uint8Array(Buffer.concat(pcm)), 24000);
  const dur = wavSeconds(bytes);
  const path = landing('audio/vo', args.out, 'wav');
  const timed = words.filter((w) => dur !== null && w.end <= dur + 0.15).sort((a, b) => a.start - b.start);
  return { files: [{ path, bytes }], index: [{ src: path, kind: 'audio', dur, text: said, voice, ...(timed.length ? { words: timed } : {}),
    from: { mode: 'synth', provider: 'doubao', model, voice, text: said } }],
    receipt: { provider: 'doubao', model, src: path, dur, voice, words: timed.length, requestId }, cost: billedBy('Doubao') };
}

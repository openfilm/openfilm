// @ts-check
/**
 * Voice input (`/api/speech`): what a person says into the composer's microphone, as text. By OpenFilm's service, with
 * the key this computer holds, or by a model on this computer the person chose instead (Settings → Services → Voice
 * input; local-voice.mjs): then nothing of it leaves the computer, and it never falls back to the service by itself.
 * Nothing is kept: neither the recording nor the words.
 *
 * `GET`: whether it can hear now, asked before one begins to speak (the model here begins to load): `{ ready }`, with
 * `code` why not, and `wav` where the recording is wanted as 16 kHz WAV. `POST { audio, format }` (the recording in
 * base64): `{ text }`, empty when nobody spoke; else `{ error, code }`, the code for the page to say in the person's
 * language: `signIn`, `credits`, `dailyLimit`, `freeLimit` (what is free in a day), `busy` (too many at once), `down` (the
 * service's own trouble, or no answer in time), `offline`, `unavailable`, `local` (the model here is gone, or cannot run)
 * or `failed`.
 */
import { providerKey, readSettings } from './keys.mjs';
import { json, readJson } from './http.mjs';
import { anySound, hearsHere, localVoice, samplesOf } from './local-voice.mjs';
import openfilm from './providers/openfilm.mjs';
import { serviceUrl } from './providers/common.mjs';
import { serviceFetch } from './service-fetch.mjs';

/** Five minutes as the browser records speech is about 1.6 MB in base64; for a model here, 13. */
const LIMIT = 16 << 20;
/** The service asks again by itself while it is busy, for less than this. */
const WAIT_MS = 90_000;
const FORMATS = new Set(['webm', 'ogg', 'm4a', 'mp3', 'wav', 'flac']);

/** @typedef {'signIn' | 'credits' | 'dailyLimit' | 'freeLimit' | 'busy' | 'down' | 'offline' | 'unavailable' | 'local' | 'failed'} SpeechProblem */

/** The model on this computer, while voice input uses one. */
const here = localVoice();

/** What the service's refusal means for the person. @param {number} status @param {unknown} code @returns {SpeechProblem} */
export function speechProblem(status, code) {
  if (status === 401) return 'signIn';
  if (status === 402) return code === 'daily_limit' ? 'dailyLimit' : 'credits';
  /* a service that does not hear yet */
  if (status === 404 || status === 405 || code === 'not_configured') return 'unavailable';
  if (code === 'free_limit') return 'freeLimit';
  if (status === 429) return 'busy';
  if (status >= 500) return 'down';
  return 'failed';
}

/**
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res
 * @param {{ fetch?: typeof fetch, settings?: typeof readSettings, local?: Pick<typeof here, 'warm' | 'hear'>, hears?: typeof hearsHere }} [options]
 */
export async function speechRoute(req, res, { fetch: send = serviceFetch, settings: read = readSettings, local = here, hears = hearsHere } = {}) {
  const refuse = (/** @type {number} */ status, /** @type {SpeechProblem} */ code, error = 'The recording could not be turned into text.') => json(res, status, { error, code });
  const settings = await read();
  const model = settings.voiceInput ?? null;
  const key = model ? null : providerKey(openfilm, settings)?.key || null;
  const ready = model ? await hears(model, settings) : Boolean(key);
  if (req.method === 'GET') {
    if (model && ready) local.warm(model);
    return json(res, 200, { ready, ...(ready ? {} : { code: model ? 'local' : 'signIn' }), ...(model ? { wav: true } : {}) });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
  const { audio, format } = await readJson(req, LIMIT);
  if (typeof audio !== 'string' || !audio || !FORMATS.has(format)) return refuse(400, 'failed', 'Send the recording in base64, with its format.');
  if (model) {
    if (!ready) return refuse(409, 'local', 'The model chosen for voice input is not on this computer.');
    const samples = format === 'wav' ? samplesOf(Buffer.from(audio, 'base64')) : null;
    if (!samples) return refuse(400, 'failed', 'Send the recording as 16 kHz mono WAV: a model on this computer hears it.');
    if (!anySound(samples)) return json(res, 200, { text: '' });
    try { return json(res, 200, { text: await local.hear(model, samples) }); } catch { return refuse(502, 'local'); }
  }
  if (!key) return refuse(409, 'signIn', 'Sign in to OpenFilm first: its service turns speech into text.');
  /* the person took it back, or left */
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  try {
    const answer = await send(`${serviceUrl('API', 'https://openfilm.dev')}/v1/agent/audio/transcriptions`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([gone.signal, AbortSignal.timeout(WAIT_MS)]),
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ input_audio: { data: audio, format } }),
    });
    const body = await answer.json().catch(() => null);
    if (answer.ok && typeof body?.text === 'string') return json(res, 200, { text: body.text.trim() });
    return refuse(answer.ok ? 502 : answer.status, answer.ok ? 'failed' : speechProblem(answer.status, body?.error?.code));
  } catch (e) {
    if (gone.signal.aborted) return undefined;
    return refuse(502, /** @type {Error} */ (e)?.name === 'TimeoutError' ? 'down' : 'offline');
  }
}

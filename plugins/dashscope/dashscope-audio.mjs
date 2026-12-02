// @ts-check
/** Alibaba Cloud Model Studio's prompt-based music and sound effects. */
import { billedBy, download, landing, needed, number, text, wavSeconds } from 'openfilm/service';

export const QWEN_AUDIO_MODEL = { id: 'qwen-audio-3.1-tts-next', name: 'Qwen Audio 3.1 TTS Next' };
export const QWEN_AUDIO_PATH = '/api/v1/services/audio/tts/SpeechSynthesizer';
export const QWEN_AUDIO_MAX_SECONDS = 120;

/** @typedef {import('openfilm/service').RunContext} RunContext */

/** Bailian may return an HTTP OSS address. Its signed query works over HTTPS without an API key. */
function audioUrl(/** @type {unknown} */ value, /** @type {string} */ name) {
  const url = URL.parse(text(value));
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port
    || !url.hostname.endsWith('.aliyuncs.com')) throw new Error(`${name} did not return a downloadable audio file.`);
  url.protocol = 'https:';
  return url;
}

/**
 * @param {'music' | 'sfx'} verb @param {Record<string, unknown>} args @param {RunContext} ctx
 * @param {{ provider: string, name: string, submit: (init: RequestInit) => Promise<Response> }} service
 */
export async function qwenAudioGeneration(verb, args, ctx, { provider, name, submit }) {
  const prompt = needed(args, 'prompt');
  const sec = number(args.sec);
  if (sec !== null && (sec <= 0 || sec > QWEN_AUDIO_MAX_SECONDS)) {
    throw Object.assign(new Error(`${QWEN_AUDIO_MODEL.name} makes up to ${QWEN_AUDIO_MAX_SECONDS} seconds of ${verb === 'music' ? 'music' : 'sound effects'}.`), { rejected: true });
  }
  const asked = sec === null ? prompt : `${prompt}\n\nAim for a total length of ${sec} seconds.`;
  if ([...asked].length > 3000) throw Object.assign(new Error(`${name} accepts at most 3000 characters, including the requested duration.`), { rejected: true });
  const path = landing(verb === 'music' ? 'audio/music' : 'audio/sfx', args.out, 'wav');
  const model = QWEN_AUDIO_MODEL.id;
  let url;
  if (ctx.resume) {
    url = audioUrl(ctx.resume.url, name);
  } else {
    const response = await submit({
      method: 'POST', redirect: 'error',
      headers: { authorization: 'Bearer {key}', 'content-type': 'application/json' },
      body: JSON.stringify({ model, input: { text_prompt: asked, format: 'wav' } }),
    });
    const body = await response.json().catch(() => null);
    url = audioUrl(body?.output?.audio?.url, name);
    await ctx.checkpoint?.({ url: url.href });
  }
  const { bytes } = await download(name, url.href, { ...ctx, networkTimeoutMs: 60_000 }, { redirect: 'error' })
    .catch(() => { throw Object.assign(new Error(`${name} could not download the generated audio.`), { mediaUncertain: true }); });
  const dur = wavSeconds(bytes);
  if (!(dur && dur > 0)) throw new Error(`${name} did not return a readable WAV file.`);
  return {
    files: [{ path, bytes }],
    index: [{ src: path, kind: 'audio', dur, from: { mode: 'generate', prompt, ...(sec !== null ? { sec } : {}), provider, model } }],
    receipt: { provider, model, src: path, dur },
    cost: billedBy(name),
  };
}

// @ts-check
/** Alibaba Cloud Model Studio's prompt-based music and sound effects. */
import { billedBy, download, landing, needed, number, text, wavSeconds } from 'openfilm/service';

export const QWEN_AUDIO_MODEL = { id: 'qwen-audio-3.1-tts-next', name: 'Qwen Audio 3.1 TTS Next' };
export const QWEN_AUDIO_PATH = '/api/v1/services/audio/tts/SpeechSynthesizer';
export const QWEN_AUDIO_MAX_SECONDS = 120;
/** Music is offered from this many seconds (the manifest's `spec.seconds`); a sound effect from any length. */
export const QWEN_AUDIO_MIN_MUSIC_SECONDS = 3;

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
 * Finalize the streaming length placeholders that DashScope can leave on a downloadable PCM WAV.
 * @param {Uint8Array} bytes
 */
export function finalizeQwenWav(bytes) {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (file.length < 44 || file.toString('ascii', 0, 4) !== 'RIFF' || file.toString('ascii', 8, 12) !== 'WAVE') return null;
  const riffSize = file.readUInt32LE(4);
  let blockAlign = 0;
  for (let at = 12; at + 8 <= file.length;) {
    const id = file.toString('ascii', at, at + 4);
    const size = file.readUInt32LE(at + 4);
    const start = at + 8;
    if (id === 'data') {
      if (!blockAlign) return null;
      if (riffSize === 0x7fffffbf && size === riffSize - at) {
        const actual = file.length - start;
        if (!actual || actual % blockAlign) return null;
        const finalized = Buffer.from(file);
        finalized.writeUInt32LE(file.length - 8, 4);
        finalized.writeUInt32LE(actual, at + 4);
        return finalized;
      }
      return size > 0 && size % blockAlign === 0 && start + size <= riffSize + 8 && riffSize + 8 <= file.length
        ? bytes : null;
    }
    if (start + size > file.length) return null;
    if (id === 'fmt ' && size >= 16 && file.readUInt16LE(start) === 1) blockAlign = file.readUInt16LE(start + 12);
    at = start + size + (size & 1);
  }
  return null;
}

/**
 * @param {'music' | 'sfx'} verb @param {Record<string, unknown>} args @param {RunContext} ctx
 * @param {{ provider: string, name: string, submit: (init: RequestInit) => Promise<Response> }} service
 */
export async function qwenAudioGeneration(verb, args, ctx, { provider, name, submit }) {
  const prompt = needed(args, 'prompt');
  const sec = number(args.sec);
  const tooShort = sec !== null && (verb === 'music' ? sec < QWEN_AUDIO_MIN_MUSIC_SECONDS : sec <= 0);
  if (sec !== null && (tooShort || sec > QWEN_AUDIO_MAX_SECONDS)) {
    throw Object.assign(new Error(verb === 'music'
      ? `${QWEN_AUDIO_MODEL.name} makes ${QWEN_AUDIO_MIN_MUSIC_SECONDS} to ${QWEN_AUDIO_MAX_SECONDS} seconds of music.`
      : `${QWEN_AUDIO_MODEL.name} makes up to ${QWEN_AUDIO_MAX_SECONDS} seconds of sound effects.`), { rejected: true });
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
  const { bytes: downloaded } = await download(name, url.href, { ...ctx, networkTimeoutMs: 60_000 }, { redirect: 'error' })
    .catch(() => { throw Object.assign(new Error(`${name} could not download the generated audio.`), { mediaUncertain: true }); });
  const bytes = finalizeQwenWav(downloaded);
  const dur = bytes && wavSeconds(bytes);
  if (!bytes || !(dur && dur > 0)) throw new Error(`${name} did not return a readable WAV file.`);
  return {
    files: [{ path, bytes }],
    index: [{ src: path, kind: 'audio', dur, from: { mode: 'generate', prompt, ...(sec !== null ? { sec } : {}), provider, model } }],
    receipt: { provider, model, src: path, dur },
    cost: billedBy(name),
  };
}

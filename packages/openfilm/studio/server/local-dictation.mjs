// @ts-check
/** Desktop dictation is separate from project imports and metered speech services. The recording goes from
 * MediaRecorder to ffmpeg to the local worker over pipes. Only editable text comes back to the composer. */
import { execFile } from 'node:child_process';
import { HttpError, json } from './http.mjs';
import { runLocal } from './providers/local.mjs';

const LIMIT = 4 << 20;
const RATE = 16000;
const SECOND = RATE * Float32Array.BYTES_PER_ELEMENT;
const tooLong = () => new HttpError(413, 'Recording too long', { code: 'too_long' });
let busy = false;

/** @param {import('./http.mjs').Req} req */
async function recording(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'audio/webm') throw new HttpError(415, 'Expected WebM audio');
  if (Number(req.headers['content-length']) > LIMIT) throw tooLong();
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > LIMIT) throw tooLong();
    parts.push(part);
  }
  const bytes = Buffer.concat(parts);
  if (bytes.length < 4 || bytes.readUInt32BE() !== 0x1a45dfa3) throw new HttpError(400, 'Invalid recording');
  return bytes;
}

/** Only decode the desktop recorder's format. No file or network access, bounded even for an invalid duration.
 * @param {Buffer} audio @param {AbortSignal} signal @returns {Promise<Buffer>} */
function decode(audio, signal) {
  return new Promise((resolve, reject) => {
    const failed = () => reject(new HttpError(422, 'Could not read the recording'));
    const child = execFile('ffmpeg', [
      '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'pipe', '-f', 'matroska', '-codec_whitelist', 'opus',
      '-i', 'pipe:0', '-map', '0:a:0', '-t', '62', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1',
    ], { encoding: 'buffer', timeout: 15000, killSignal: 'SIGKILL', signal, maxBuffer: 63 * SECOND, windowsHide: true },
    (error, pcm) => error || !pcm.length ? failed() : resolve(pcm));
    child.stdin?.on('error', failed);
    child.stdin?.end(audio);
  });
}

/** @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} id */
export async function localDictation(req, res, id) {
  const audio = await recording(req);
  if (busy) throw new HttpError(409, 'Already transcribing', { code: 'busy' });
  busy = true;
  const stop = new AbortController();
  const cancel = () => stop.abort();
  res.once('close', cancel);
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(180000)]);
  try {
    if (res.destroyed) return;
    const pcm = await decode(audio, signal);
    // Allow the recorder's final packet and timer jitter. Never send more than a minute to the model.
    if (pcm.length >= 61 * SECOND) throw tooLong();
    const clip = pcm.subarray(0, 60 * SECOND);
    const samples = new Float32Array(clip.buffer, clip.byteOffset, clip.length / 4);
    // Skip empty taps and muted microphones: recognizers can invent words even on digital silence.
    if (samples.length < RATE / 5 || !samples.some((s) => Math.abs(s) > 0.001)) return json(res, 200, { text: '' });
    signal.throwIfAborted();
    const result = await runLocal(['dictate', id], signal, clip);
    if (typeof result.text !== 'string') throw new Error('Missing transcript');
    if (!res.destroyed) json(res, 200, { text: result.text.trim() });
  } catch (error) {
    if (res.destroyed) return;
    if (error instanceof HttpError) throw error;
    if (signal.aborted) throw new HttpError(504, 'Local dictation timed out');
    throw new HttpError(500, 'Local dictation failed');
  } finally {
    res.off('close', cancel);
    busy = false;
  }
}

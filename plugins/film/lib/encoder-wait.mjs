import { ffmpeg } from 'openfilm/kernel/media-tools';
import { nvencBusy, nvencDevice } from 'openfilm/kernel/encoders';

/**
 * A pipe write or encoder flush can wait forever when a GPU driver stops responding. This is an inactivity
 * deadline for an encoder operation, never a limit on how long drawing a film may take. The caller stops the
 * process on failure; the `ffmpeg:` prefix lets render's hardware fallback retry with the processor.
 *
 * `alive`: when the encoder last wrote a frame out (render's encode reads ffmpeg's progress). The deadline then runs
 * from that or from the wait's start, whichever is later: an encoder at work is waited for however long its work
 * takes, one that writes nothing out is not. Without it the deadline ran from the wait's start alone, and x264 at
 * master quality, flushing a 4K part of a film in grain (three seconds of the processor a frame, sixty frames held),
 * was told it had stopped while it worked: One Prompt's 4K export failed there every time.
 * @template T
 * @param {Promise<T> | T} pending
 * @param {{ signal?: AbortSignal, timeoutMs?: number, alive?: { at: number } }} [opts]
 * @returns {Promise<T>}
 */
export function encoderWait(pending, { signal, timeoutMs = 60_000, alive } = {}) {
  return new Promise((resolve, reject) => {
    let timer;
    const start = Date.now();
    const clear = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    const abort = () => { clear(); reject(new Error('cancelled')); };
    Promise.resolve(pending).then(value => { clear(); resolve(value); }, error => { clear(); reject(error); });
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    const check = () => {
      const quiet = alive ? Date.now() - Math.max(start, alive.at) : timeoutMs;
      if (quiet < timeoutMs) { timer = setTimeout(check, timeoutMs - quiet); timer.unref?.(); return; }
      clear();
      reject(Object.assign(new Error(`ffmpeg: encoder stopped responding for ${Math.round(timeoutMs / 1000)} s`), { code: 'ENCODER_STALLED' }));
    };
    timer = setTimeout(check, timeoutMs);
    timer.unref?.();
  });
}

/** Raw and file encodes share the same failure boundary. A hardware decoder can
 * retry on the CPU. A corrupt packet rejected there must not turn into a held frame.
 * On the systems whose reads stop at the first error (`-xerror`: macOS and Windows, as in encodeGraph).
 * @param {unknown} error @param {string[]} args @param {NodeJS.Platform} [platform] */
export function decodeFailure(error, args, platform = process.platform) {
  if ((platform === 'darwin' || platform === 'win32') && !args.includes('-hwaccel') && error instanceof Error
      && /(?:error (?:submitting packet to decoder|while decoding stream|during decoding)|corrupt input packet|invalid NAL unit size|packet corrupt)/i.test(error.message)) {
    return new FootageDecodeError(error.message, { cause: error });
  }
  return error;
}

/** Run a file-to-file encoding graph until it finishes or stops advancing. Abort and reap the same process
 * before another decoder, encoder or browser may write its output path.
 * @param {string[]} args
 * @param {{ cwd?: string, signal?: AbortSignal, timeoutMs?: number, onFrames?: (n: number) => void }} options */
export async function encodeGraph(args, { cwd, signal, timeoutMs, onFrames }) {
  signal?.throwIfAborted();
  const stop = new AbortController();
  const alive = { at: Date.now() };
  let written = 0;
  // A hardware decoder may drop a corrupt packet and ffmpeg can still exit successfully.
  // The fps filter then repeats the preceding picture. Stop this attempt before it is cached.
  const checked = process.platform === 'darwin' || process.platform === 'win32';
  const run = ffmpeg(checked ? ['-xerror', ...nvencDevice(args), ...args] : args, { cwd, signal: stop.signal, onFrames(n) {
    if (n > written) {
      written = n;
      alive.at = Date.now();
    }
    onFrames?.(n);
  } });
  try {
    await encoderWait(run.done, { signal, timeoutMs, alive });
  } catch (error) {
    throw decodeFailure(error, args);
  } finally {
    stop.abort();
    await run.done.catch(() => {});
  }
}

/** Both decoders were tried with the same encoder. Preserve the watchdog code for the software retry.
 * @param {unknown} previous @param {unknown} error @param {string[]} video @param {NodeJS.Platform} [platform] */
export function graphFailure(previous, error, video, platform = process.platform) {
  const codec = video.indexOf('-c:v');
  const encoder = codec < 0 ? null : video[codec + 1];
  // A strict delivery cannot recover a failed encoder by changing the input decoder.
  if (platform === 'darwin' && /^(h264|hevc)_videotoolbox$/.test(encoder ?? '')
    && video.includes('-allow_sw') && video[video.indexOf('-allow_sw') + 1] === '0'
    && video.includes('-require_sw') && video[video.indexOf('-require_sw') + 1] === '0') throw error;
  // Changing the decoder or drawing this chunk again cannot free an NVENC session.
  if (platform === 'win32' && nvencBusy(encoder, error)) throw error;
  const stalled = (/** @type {unknown} */ value) => value instanceof Error &&
    /** @type {NodeJS.ErrnoException} */ (value).code === 'ENCODER_STALLED';
  if (!stalled(previous) || !stalled(error)) return error;
  // Apple's software Main 10 session shares the HEVC encoder name. Keep special sessions on their own paths.
  const ordinaryHevc = platform === 'darwin' && encoder === 'hevc_videotoolbox' &&
    !video.some(arg => ['-alpha_quality', '-require_sw', '-allow_sw', '-require_hw', '-profile:v'].includes(arg));
  const windows = platform === 'win32' && /^(h264|hevc)_(nvenc|qsv|amf)$/.test(encoder ?? '');
  if (!windows && encoder !== 'h264_videotoolbox' && !ordinaryHevc) return error;
  return new RepeatedEncoderStall(/** @type {Error} */ (error).message, { cause: error });
}

export class RepeatedEncoderStall extends Error {
  code = 'ENCODER_STALLED';
}

/** The input decoder could not deliver the requested source pictures. */
export class FootageDecodeError extends Error {
  code = 'FOOTAGE_DECODE';
}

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

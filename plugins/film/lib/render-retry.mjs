// @ts-check
// One failure does not lose a render. What it finished is kept (render-resume.mjs), so when a browser crashes, a page
// stops answering, memory runs out or the process drawing it ends, the render goes on from there, with fewer browsers
// where those may have been too many. It fails once a few tries in a row have finished nothing more, and at once where
// another can't help: the film's own error, media that can't be read, a full disk.
import { rmSync } from 'node:fs';
import { basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { BrowserMemoryError } from 'openfilm/kernel/browser-memory';
import { browserFailed } from './browser-pool.mjs';
import { FrameError, loadFailed, PageFrameError } from './host.mjs';

/**
 * What ended a render: the `film` itself (its page's error, media missing or damaged), a full `disk`, `memory`, what may
 * go well the next time (`passing`: a browser that crashed or stopped answering, a page not loaded in time, its process
 * ended, a file another program holds), the `encoder`, or something `other`.
 * @typedef {'film' | 'disk' | 'memory' | 'passing' | 'encoder' | 'other'} Failure
 */

/** Whether an error is the disk being full, in ffmpeg's words or the system's (a Mac, Linux, Windows). @param {unknown} e */
export const diskFull = (e) => /** @type {{ code?: unknown }} */ (e)?.code === 'ENOSPC'
  || /no space left on device|not enough space on the disk|\bENOSPC\b/i.test(e instanceof Error ? e.message : String(e));

/** What a program out of memory says: x264's failed malloc, ENOMEM, or Windows ending it (STATUS_NO_MEMORY, STATUS_COMMITMENT_LIMIT). */
const OUT_OF_MEMORY = /malloc of size \d+ failed|cannot allocate memory|out of memory|\bENOMEM\b|exit (?:3221225495|3221225773)\b/i;
/** And what is no shortage of the computer's: a graphics chip's own memory, a script past the most it may take, a filter
    ffmpeg could not set up (it says so of an expression it finds too long, 0.6.1's volume lines among them). */
const OWN_LIMIT = /out of memory \(10\)|CUDA_ERROR_OUT_OF_MEMORY|heap out of memory|Failed to configure (?:in|out)put pad on Parsed_a?eval/i;
/** @param {string} message */
export const ranOutOfMemory = (message) => OUT_OF_MEMORY.test(message) && !OWN_LIMIT.test(message);

/** A file another program holds, or a program the system would not start just now. */
const REFUSED = /^(?:EPERM|EBUSY|EACCES|ENOTEMPTY|EAGAIN|UNKNOWN)$/;

/** What an error ended a render for (`failure`: as the process it was drawn in said it). @param {unknown} e @returns {Failure} */
export function failureOf(e) {
  const error = /** @type {Error & { code?: string, failure?: Failure }} */ (e);
  if (error?.failure) return error.failure;
  if (diskFull(e)) return 'disk';
  if (!(error instanceof Error)) return 'other';
  const { code = '', message } = error;
  if (code === 'FOOTAGE_DECODE' || code === 'MOVIE_AUDIO') return 'film';
  if (code === 'ENCODER_OOM' || ranOutOfMemory(message)) return 'memory';
  /* a browser ended for its memory (BrowserMemoryError) drew many parts in it: a new one starts on the next part clean */
  if (browserFailed(error) || error instanceof BrowserMemoryError || loadFailed(error) || REFUSED.test(code)
    || (/^browserType\.launch:/.test(message) && !/Executable doesn't exist/.test(message))) return 'passing';
  /* a video not ready in time may be, with fewer playing beside it; a loop in the page's code would loop again */
  if (error instanceof PageFrameError && !error.localVideoTimedOut) return 'film';
  if (error instanceof FrameError && (error.missingFiles.length || /still running code/.test(message))) return 'film';
  return code === 'ENCODER_STALLED' || /^ffmpeg[: ]/.test(message) ? 'encoder' : 'other';
}

/** Tries in a row that finish nothing more before a render fails. The most for memory: it comes back as other apps let go of it. */
const TRIES = { film: 0, disk: 0, memory: 8, passing: 4, encoder: 2, other: 2 };

/**
 * How a try of a render starts: with at most `startWith` browsers, and no more of them for `growAfterMs`. When another
 * render of the same file is drawing, it draws in a folder of its own, named by `partsOf` (this process) and given to the
 * next try (`partsIn`), which goes on from there (render-resume.mjs).
 * @typedef {{ startWith?: number, growAfterMs?: number, partsOf?: number, partsIn?: string }} Start
 */

/**
 * A render drawn to its end, over as many tries as that takes. After one that ran out of memory, or a second failure,
 * the next draws with at most half the browsers and takes more of them later; a first crash may be no doing of theirs
 * and takes none away. A failure of the encoder, or one not known, is tried again only once the render has finished
 * something: otherwise it never worked here, and the caller may have another way. The error of one given up says how
 * many frames are `kept`, and by its `code` (EXPORT_MEMORY_LOW) that memory was short. A folder of its own goes with the
 * last try: a later render finds the parts in the one it shares with the others, or none.
 * @template T
 * @param {(start: Start, onKept: (frames: number, folder?: string) => void, onBrowsers: (n: number) => void) => Promise<T>} attempt
 *   one try; it says the frames kept for the next and the folder they are in, and how many browsers draw, as they change
 * @param {{ signal?: AbortSignal, short?: () => boolean, plenty?: () => boolean, room?: () => boolean, wait?: (ms: number) => Promise<unknown>,
 *   onRetry?: (why: { failure: Failure, memory: boolean, browsers: number, kept: number, error: Error }) => unknown }} [how]
 *   `short`: whether memory was short as it failed; `plenty`: whether there was a lot of it all along, so that a program
 *   that said it had none met another limit, and says which (its error is kept as it is); `room`: whether there is enough again for a browser
 * @returns {Promise<T>}
 */
export async function keepRendering(attempt, { signal, short = () => false, plenty = () => false, room = () => true, onRetry, wait = (ms) => sleep(ms, undefined, { signal }) } = {}) {
  /** @type {Start} */
  let start = {};
  /* the folder the tries draw in when it is their own */
  let apart = '';
  try {
    for (let failures = 0, barren = 0, best = 0; ; failures++) {
      let kept = 0;
      let browsers = start.startWith ?? 0;
      try {
        return await attempt({ ...start, partsOf: process.pid, ...(apart ? { partsIn: apart } : {}) }, (frames, folder) => {
          kept = frames;
          if (folder) apart = basename(folder).startsWith('.parts-') ? folder : '';
        }, (n) => { browsers = n; });
      } catch (e) {
        if (signal?.aborted) throw e;
        const error = e instanceof Error ? e : new Error(String(e));
        const told = failureOf(error);
        const failure = told === 'memory' && plenty() ? 'encoder' : told;
        const memory = failure === 'memory' || (failure === 'passing' && short());
        barren = kept > best ? 0 : barren + 1;
        best = Math.max(best, kept);
        const once = best > 0 || failure === 'memory' || failure === 'passing';
        if (!once || barren >= TRIES[memory ? 'memory' : failure]) {
          throw Object.assign(error, { kept: apart ? 0 : best }, memory ? { code: 'EXPORT_MEMORY_LOW' } : {});
        }
        await onRetry?.({ failure, memory, browsers, kept: best, error });
        /* memory that is back is not waited for longer */
        const seconds = memory ? Math.min(60, 5 * 2 ** barren) : barren && 2 ** (barren - 1);
        for (let s = 0; s < seconds && !(memory && s >= 2 && room()); s++) await wait(1000);
        start = !memory && !failures ? {}
          : { ...(browsers ? { startWith: Math.max(1, Math.floor(browsers / 2)) } : {}), growAfterMs: 60_000 * 2 ** Math.min(failures, 5) };
      }
    }
  } finally {
    /* one still held is swept away once this process is gone */
    if (apart) try { rmSync(apart, { recursive: true, force: true, maxRetries: 5 }); } catch { /* swept later */ }
  }
}

/**
 * The app's own log (logs/studio.log), written a little at a time: what is said waits a moment (at most `wait`) and goes
 * with what came after it, in one write to a file held open, and once the file is larger than `max` it starts again,
 * the one before kept beside it as `studio.1.log` (the diagnostic file takes the end of each).
 *
 * Each line used to be written alone, the file opened and closed for it, on the main thread. macOS counts each such
 * write as at least the 16 KB page it touches, so a Studio saying a great deal (an error and its stack for each
 * request that failed) was gigabytes in the system's reports of disk writes, and a window that answered late (#680).
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { closeSync, fstatSync, mkdirSync, openSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

/** How long a line waits for others, at most (ms). */
export const LOG_WAIT = 1000;
/** What waits, at most, before it is written all the same (bytes). */
export const LOG_MOST = 64 * 1024;
/** How large the log grows before it starts again (bytes). */
export const LOG_MAX = 8 * 1024 * 1024;

/**
 * `{ write(text), flush(), close() }`. `write` never throws and never waits on the disk; `flush` writes what waits now
 * (before the app exits at once); `close` flushes and lets the file go.
 * @param {string} file
 * @param {{ wait?: number, most?: number, max?: number }} [options]
 */
export function logFile(file, { wait = LOG_WAIT, most = LOG_MOST, max = LOG_MAX } = {}) {
  /** @type {number | null} */
  let fd = null;
  let size = 0;
  /** @type {string[]} */
  let waiting = [];
  let waitingBytes = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  const open = () => {
    mkdirSync(dirname(file), { recursive: true });
    fd = openSync(file, 'a');
    size = fstatSync(fd).size;
  };
  const shut = () => {
    if (fd === null) return;
    try { closeSync(fd); } catch { /* gone already */ }
    fd = null;
  };
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!waiting.length) return;
    const bytes = Buffer.from(waiting.join(''));
    waiting = [];
    waitingBytes = 0;
    try {
      if (fd === null) open();
      if (size > 0 && size + bytes.length > max) {
        shut();
        /* where it cannot be moved aside (another program holds it, on Windows), it goes on growing: kept is better */
        try { renameSync(file, file.replace(/(\.log)?$/, '.1.log')); } catch { /* kept as it is */ }
        open();
      }
      let at = 0;
      while (at < bytes.length) at += writeSync(/** @type {number} */ (fd), bytes, at);
      size += bytes.length;
    } catch {
      /* no log: tried again with what is said next */
      shut();
    }
  };
  return {
    /** @param {string} text */
    write(text) {
      const line = String(text);
      waiting.push(line);
      waitingBytes += line.length;
      if (waitingBytes >= most) flush();
      else if (!timer) {
        timer = setTimeout(flush, wait);
        timer.unref?.();
      }
    },
    flush,
    close() { flush(); shut(); },
  };
}

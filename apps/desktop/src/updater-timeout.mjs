/**
 * Workaround for `electron-updater`'s `ElectronHttpExecutor` inheriting `HttpExecutor.addTimeOutHandler()`, which
 * listens for Node's `'socket'` event (`request.on('socket', socket => socket.setTimeout(...))`). Electron's
 * `net.request()` (`ClientRequest`) never emits `'socket'`, so stalled update feed checks and downloads hang until
 * the OS/Chromium TCP timeout (~130+ s).
 *
 * Pure Node (no Electron imports), so unit tests exercise it directly under `node --test`.
 */

/** Default inactivity timeout for updater requests (matches `ffmpeg-runtime.mjs` `STALL_MS`). */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/**
 * Attach an inactivity timeout directly to an Electron `ClientRequest` (no `'socket'` event required).
 * Resets on `'response'` and on every response `'data'` chunk, so active downloads never time out; aborts with
 * `code: 'ETIMEDOUT'` (classified as `'offline'` by `update-controller.mjs`) if the request stalls.
 *
 * @param {import('node:events').EventEmitter & { abort?: () => void }} request
 * @param {(error: Error) => void} callback
 * @param {number} timeoutMs
 */
export function attachRequestTimeout(request, callback, timeoutMs) {
  let timer = null;
  let settled = false;

  const clear = () => {
    if (timer != null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const finish = () => {
    settled = true;
    clear();
  };
  const reset = () => {
    if (settled) return;
    clear();
    timer = setTimeout(() => {
      if (settled) return;
      finish();
      const error = Object.assign(new Error('Request timed out'), { code: 'ETIMEDOUT' });
      /* Reject before aborting so a synchronous 'aborted' event cannot overwrite ETIMEDOUT with a generic error. */
      callback(error);
      try { request.abort?.(); } catch { /* already closed */ }
    }, timeoutMs);
    timer.unref?.();
  };

  /* Do not listen for request 'close': Electron's ClientRequest is a Writable that closes right after end(),
     before any response arrives. Response end/close/error and request redirect/error/abort/aborted cover completion. */
  request.once('redirect', finish);
  request.once('error', finish);
  request.once('abort', finish);
  request.once('aborted', finish);
  request.once('response', (response) => {
    if (settled) return;
    if (!response || response.complete) {
      finish();
      return;
    }
    reset();
    response.on?.('data', reset);
    response.once?.('end', finish);
    response.once?.('close', finish);
    response.once?.('error', finish);
  });

  reset();
}

/**
 * Patch an `electron-updater` `ElectronHttpExecutor` instance so `addTimeOutHandler` enforces a real inactivity
 * timeout on Electron `net.ClientRequest` objects.
 *
 * @param {{ addTimeOutHandler?: (request: any, callback: (error: Error) => void, timeout?: number) => void } | null | undefined} httpExecutor
 * @param {{ timeoutMs?: number }} [options]
 * @returns {boolean}
 */
export function installRequestTimeout(httpExecutor, { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = {}) {
  if (!httpExecutor || typeof httpExecutor !== 'object') return false;
  httpExecutor.addTimeOutHandler = (request, callback, timeout) => {
    const limit = typeof timeout === 'number' && timeout > 0 ? Math.min(timeout, timeoutMs) : timeoutMs;
    attachRequestTimeout(request, callback, limit);
  };
  return true;
}

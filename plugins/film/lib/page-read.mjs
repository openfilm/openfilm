// @ts-check
import { memoryError } from 'openfilm/kernel/browser-memory';

/**
 * A dropped CDP reply may never settle. During planning the render does not yet
 * watch its browser, so listen here too. During encoding the chunk signal suffices.
 * @template T
 * @param {Promise<T>} pending
 * @param {AbortSignal} [signal]
 * @param {import('playwright-core').Browser} [browser]
 * @returns {Promise<T>}
 */
export function pageRead(pending, signal, browser) {
  if (process.platform !== 'darwin' || (!signal && !browser)) return pending;
  return new Promise((resolve, reject) => {
    const clear = () => {
      signal?.removeEventListener('abort', abort);
      browser?.off('disconnected', closed);
    };
    const abort = () => { clear(); reject(new Error('cancelled')); };
    const closed = () => { clear(); reject((browser && memoryError(browser)) ?? new Error('the browser drawing the page closed')); };
    pending.then(value => { clear(); resolve(value); }, error => { clear(); reject(error); });
    if (signal?.aborted) return abort();
    if (browser && !browser.isConnected()) return closed();
    signal?.addEventListener('abort', abort, { once: true });
    browser?.on('disconnected', closed);
  });
}

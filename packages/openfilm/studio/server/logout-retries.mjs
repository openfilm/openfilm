// @ts-check
/** A pending logout can only revoke that one device. It cannot sign in, read
 * an account or spend credits. Only the first, live attempt uses the old key. */
import { createHash, createHmac } from 'node:crypto';
import { acknowledgeLogout, logoutReceipts, providersFile, stageLogout } from './keys.mjs';

const endpoint = 'https://openfilm.dev/api/connect/revoke-device';
const receiptFormat = /^v1\.[a-f0-9]{24}\.[a-f0-9]{64}$/;

/** @param {import('./keys.mjs').ProviderSettings} settings @param {string} key @param {string} revoke */
export function queueDeviceLogout(settings, key, revoke) {
  if (revoke !== 'https://openfilm.dev/api/connect/revoke' || !/^ofk_[a-z2-9]{32}$/.test(key)) return null;
  const digest = createHash('sha256').update(key).digest();
  const mac = createHmac('sha256', digest).update('openfilm.dev/revoke-device/v1').digest('hex');
  return stageLogout(settings, 'v1.' + digest.toString('hex').slice(0, 24) + '.' + mac);
}

/** One worker per desktop Studio. No network requests when the outbox is empty. */
export function createLogoutRetries(file = providersFile(), send = fetch) {
  let timer = /** @type {NodeJS.Timeout | undefined} */ (undefined);
  let active = /** @type {Promise<void> | null} */ (null);
  const stop = new AbortController();
  let delay = 10_000;
  let lastSend = -Infinity;
  function schedule() {
    if (stop.signal.aborted || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      // Another logout may have been committed after a slow batch took its snapshot.
      if (active || performance.now() - lastSend < 3000) schedule();
      else void retry();
    }, delay).unref();
    delay = Math.min(delay * 2, 300_000);
  }
  async function drain() {
    let remaining = false;
    for (const { id, proof } of await logoutReceipts(file)) {
      if (stop.signal.aborted) return;
      if (!proof || !receiptFormat.test(proof)) continue;
      try {
        lastSend = performance.now();
        const res = await send(endpoint, {
          method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
          headers: { authorization: 'OpenFilm-Revoke ' + proof },
          signal: AbortSignal.any([stop.signal, AbortSignal.timeout(8000)]),
        });
        if (res.status === 204 && res.headers.get('x-openfilm-revoked') === 'device-v1') {
          await acknowledgeLogout(id, file);
          continue;
        }
        await res.body?.cancel();
        if (res.status === 401 && res.headers.get('x-openfilm-revoked') === 'unconfirmed-v1') {
          await acknowledgeLogout(id, file, true);
          continue;
        }
      } catch { /* Keep the receipt after a timeout or a failed local write. */ }
      remaining = true;
    }
    if (remaining) schedule();
    else delay = 10_000;
  }
  function retry() {
    if (active) return active;
    if (stop.signal.aborted || performance.now() - lastSend < 3000) return Promise.resolve();
    clearTimeout(timer);
    timer = undefined;
    active = drain().catch(schedule).finally(() => { active = null; });
    return active;
  }
  return {
    retry,
    dismissReminder: () => acknowledgeLogout(null, file),
    async status() {
      const entries = await logoutReceipts(file);
      // A damaged receipt can't be retried. Offer the website instead of promising recovery.
      if (entries.some(({ proof }) => !proof || !receiptFormat.test(proof))) return { pending: true, manual: true };
      return { pending: entries.length > 0 };
    },
    /** @param {string} id @param {boolean} confirmed */
    async finish(id, confirmed) {
      if (confirmed) {
        try { await acknowledgeLogout(id, file); return; }
        catch { /* A repeat after a failed acknowledgement is safe. */ }
      }
      schedule();
    },
    close() { stop.abort(); clearTimeout(timer); },
  };
}

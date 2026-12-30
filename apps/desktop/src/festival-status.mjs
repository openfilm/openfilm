import { readFileSync, writeFileSync } from 'node:fs';
import { offerEndsAt, offerStartsAt } from './deepseek-offer.mjs';

// Only an affirmative server response arms free-only billing. Keep the protection
// through pauses, disconnects, window changes and restarts. It grants no entitlement.
let until = 0;
export function freeOnlyRequested() { return Date.now() < until; }

export function desktopFestival(file, readStatus) {
  try { until = Number(readFileSync(file, 'utf8')) || 0; }
  catch { until = 0; }
  let pending;
  async function read() {
    const status = await readStatus();
    const { now, startsAt, enabled, freeChat, sale } = status ?? {};
    const visible = enabled === true && Number.isSafeInteger(now) && Number.isSafeInteger(startsAt)
      && startsAt >= offerStartsAt && startsAt <= now && startsAt < offerEndsAt;
    const live = visible && now < offerEndsAt;
    if (live && freeChat === true) {
      // Project the official deadline onto this machine's clock. Give other
      // windows one refresh to remove a stale offer before any paid send.
      const deadline = Date.now() + offerEndsAt - now + 65_000;
      if (Math.abs(deadline - until) > 5000) {
        writeFileSync(file, String(deadline), { mode: 0o600 });
        until = deadline;
      }
    }
    return { enabled: visible, now, startsAt, freeChat: live && freeChat === true, sale: live && sale === true };
  }
  return () => pending ??= read().finally(() => { pending = null; });
}

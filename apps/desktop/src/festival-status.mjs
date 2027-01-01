import { readFileSync, writeFileSync } from 'node:fs';
import { offerEndsAt, offerStartsAt } from './deepseek-offer.mjs';

// Only an affirmative server response arms free-only billing. Keep the protection
// through pauses, disconnects, window changes and restarts. It grants no entitlement.
let until = 0;
const grace = 65_000;
export function freeOnlyRequested(intent = {}) {
  // A visible free offer stays free-only even if the machine sleeps before dispatch.
  if (intent?.freeOnly === true) return true;
  const now = Date.now();
  // The post-expiry confirmation applies only to this attempt, including during the UI refresh grace.
  if (intent?.paidResume === true && now >= until - grace) return false;
  const at = intent?.submittedAt;
  return now < until || (until > 0 && Number.isSafeInteger(at) && at < until && at >= until - grace - (offerEndsAt - offerStartsAt));
}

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
      const deadline = Date.now() + offerEndsAt - now + grace;
      if (Math.abs(deadline - until) > 5000) {
        writeFileSync(file, String(deadline), { mode: 0o600 });
        until = deadline;
      }
    }
    // Only what the service said counts as closed: the pages stay open over an answer that says nothing.
    return { enabled: typeof enabled === 'boolean' ? visible : null, now, startsAt, freeChat: live && freeChat === true, sale: live && sale === true };
  }
  return () => pending ??= read().finally(() => { pending = null; });
}

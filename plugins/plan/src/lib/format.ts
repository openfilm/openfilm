/**
 * Small formats the plan's panels share: a time as words about now ("3 minutes ago", "in 2 hours"), a stretch of
 * time (`08:12` under an hour, hours and minutes over it), money as yuan, a count through a phrase. Every phrase
 * goes through the plugin's words (lib/words), so nothing here is said in one language only.
 */
import type { Words } from './store-api';

/** A minute, in ms. */
const MIN = 60_000;

/**
 * An ISO time said about now: inside a minute "just now", inside a day by the hours and minutes, inside a month by
 * the days, else its date (`YYYY-MM-DD`). A future time says how far off it is. An unreadable time comes back as is.
 */
export function relTime(iso: string | null | undefined, words: Words, now: number = Date.now()): string {
  if (!iso) return '';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return iso;
  const diff = at - now;
  const late = diff < 0;
  const step = Math.abs(diff);
  const key = (past: string, later: string) => (late ? past : later);
  if (step < MIN) return words(key('shell.justNow', 'shell.justNow'));
  if (step < 60 * MIN) return words(key('shell.minAgo', 'shell.minLater'), { n: Math.floor(step / MIN) });
  if (step < 24 * 60 * MIN) return words(key('shell.hourAgo', 'shell.hourLater'), { n: Math.floor(step / (60 * MIN)) });
  if (step < 30 * 24 * 60 * MIN) return words(key('shell.dayAgo', 'shell.dayLater'), { n: Math.floor(step / (24 * 60 * MIN)) });
  return iso.slice(0, 10);
}

/** A stretch of seconds: `mm:ss` under an hour (`08:12`), hours and minutes over it. */
export function duration(seconds: number, words: Words): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.round(seconds);
  if (total < 3600) {
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return words('shell.durHm', { h: Math.floor(total / 3600), m: Math.floor((total % 3600) / 60) });
}

/** An amount of money as yuan: `¥6.20`. */
export function money(yuan: number): string {
  if (!Number.isFinite(yuan)) return '¥0.00';
  return `¥${yuan.toFixed(2)}`;
}

/** A count through a phrase: `count(words, 'common.tasks', 12)` says "12 tasks" in the person's language. */
export function count(words: Words, key: string, n: number): string {
  return words(key, { n });
}

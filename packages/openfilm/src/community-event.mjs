// @ts-check
/** Public events in the Community index. A news card's free-form URL is never a popup action. */
const PLACES = new Set([
  'openfilm://community/featured', 'openfilm://community/examples', 'openfilm://community/skills',
  'openfilm://community/plugins', 'openfilm://community/assets', 'openfilm://community/tutorials', 'openfilm://community/creators',
  'https://openfilm.dev/community/', 'https://openfilm.dev/community/films/',
  'https://openfilm.dev/docs/', 'https://openfilm.dev/docs/quickstart/',
]);
const POSTER = /^https:\/\/openfilm\.dev\/assets\/media\/(?:[a-z0-9_-]{1,64}\/){0,3}[a-z0-9_-]{1,64}\.[a-f0-9]{10}\.(?:jpg|jpeg|png|webp)$/;
const ID = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** @param {unknown} url */
export const eventDestination = (url) => typeof url === 'string' && PLACES.has(url);

/** @param {string} day */
function valid(day) {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day;
}

/** @param {unknown} raw @param {number} limit */
function lines(raw, limit) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  /** @type {Record<string, string>} */
  const result = {};
  for (const [language, line] of Object.entries(raw)) {
    if (!['en', 'zh-CN', 'ja', 'ko', 'es'].includes(language) || typeof line !== 'string' || line.length > limit ||
        !line.trim() || /[\p{Cc}\p{Bidi_Control}\u2028\u2029<>]/u.test(line)) return null;
    result[language] = line.trim();
  }
  return result.en ? result : null;
}

/** @typedef {{ id: string; title: Record<string, string>; text: Record<string, string>; image: string | null;
 *   link: string | null; from: string; until: string; popup: 'modal' | 'corner' }} CommunityEvent */

/**
 * Select only the public fields of an active event. Dates are UTC, both days included.
 * @param {unknown} raw @param {string} [today]
 * @returns {CommunityEvent | null}
 */
export function communityEvent(raw, today = new Date().toISOString().slice(0, 10)) {
  const n = /** @type {any} */ (raw);
  if (n?.popup !== 'modal' && n?.popup !== 'corner') return null;
  if (typeof n.id !== 'string' || n.id.length > 80 || !ID.test(n.id)) return null;
  if (!valid(n.from) || !valid(n.until) || n.from > today || n.until < today) return null;
  if (n.link != null && !eventDestination(n.link)) return null;
  if (n.image != null && (typeof n.image !== 'string' || !POSTER.test(n.image))) return null;
  const title = lines(n.title, 60);
  const text = n.text == null ? {} : lines(n.text, 140);
  if (!title || !text) return null;
  return { id: n.id, title, text, link: n.link ?? null, image: n.image ?? null, from: n.from, until: n.until, popup: n.popup };
}

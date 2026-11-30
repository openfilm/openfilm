/**
 * The Community's words in every language, as its index and catalog carry them (the cloud's community-translate.ts:
 * a record's `words`): the language its author wrote in, for each word (`name`, `about`, `title`, `description`, a
 * pack's `section:0`…) the languages OpenFilm translated, and the description, title and description in each
 * language. Read as they hold; what does not is left out, and its author's own words are shown.
 *
 * @typedef {{ source: string, machine: Record<string, string[]>, about?: Record<string, string>, title?: Record<string, string>, description?: Record<string, string> }} Words
 */

const LANGUAGES = ['en', 'zh-CN', 'ja', 'ko', 'es'];
const isObject = (/** @type {unknown} */ v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** @param {unknown} map @param {number} max @returns {Record<string, string> | undefined} */
function inLanguages(map, max) {
  if (!isObject(map)) return undefined;
  const m = /** @type {Record<string, unknown>} */ (map);
  const out = Object.fromEntries(LANGUAGES.filter((l) => typeof m[l] === 'string' && /** @type {string} */ (m[l]).trim()).map((l) => [l, /** @type {string} */ (m[l]).trim().slice(0, max)]));
  return Object.keys(out).length ? out : undefined;
}

/** A record's words, as they may be shown; none when they do not hold. @param {unknown} words @returns {Words | undefined} */
export function wordsOf(words) {
  if (!isObject(words)) return undefined;
  const w = /** @type {Record<string, unknown>} */ (words);
  if (typeof w.source !== 'string' || !LANGUAGES.includes(w.source)) return undefined;
  const machine = isObject(w.machine)
    ? Object.fromEntries(Object.entries(/** @type {Record<string, unknown>} */ (w.machine))
      .filter(([key, langs]) => /^[a-z]+(?::\d{1,3})?$/.test(key) && Array.isArray(langs))
      .map(([key, langs]) => [key, /** @type {unknown[]} */ (langs).filter((l) => typeof l === 'string' && LANGUAGES.includes(l))]))
    : {};
  const about = inLanguages(w.about, 300);
  const title = inLanguages(w.title, 80);
  const description = inLanguages(w.description, 300);
  return { source: w.source, machine: /** @type {Record<string, string[]>} */ (machine), ...(about ? { about } : {}), ...(title ? { title } : {}), ...(description ? { description } : {}) };
}

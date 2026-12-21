// @ts-check
/** Matching shared by Community search and the filters on the Films and Posts pages. */
/** @typedef {{ title: string, description?: string, tags?: string[], models?: string[], words?: { title?: unknown, description?: unknown } }} Work */
export const normalize = (/** @type {string} */ value) => value.normalize('NFKC').toLowerCase();
const titleWords = (/** @type {string} */ value) => normalize(value).replace(/[\s_-]+/g, ' ').trim();

/** @returns {string[]} */
function words(/** @type {unknown} */ value) {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(words) : [];
}

/** @param {string} term @param {string[]} names */
export function score(term, names) {
  if (!term) return -1;
  if (names.includes(term)) return 0;
  if (names.some(name => name.startsWith(term))) return 1;
  if (names.some(name => name.includes(term))) return 2;
  return -1;
}

/** @param {string} query @param {unknown[]} titles */
export function titleScore(query, titles) {
  return score(titleWords(query), titles.flatMap(words).map(titleWords));
}

/** A tag or a model's name as one word, however it is spaced: "MiniMax-M4", "minimax m4" and "#MiniMaxM4" are the same. */
const label = (/** @type {string} */ value) => normalize(value).replace(/^\s*#/, '').replace(/[\s_\p{Pd}]+/gu, '');

/**
 * Where a film or post says the words searched: its title first (0 to 2, as any title), then a tag or a model it was made
 * with (3 the whole of one, 4 part of one), then its description (5), in any language it is written in. -1: nowhere.
 * Past the title, the words searched hold a letter or a digit, and two characters or more to be part of a name or
 * in a description: a comma or one letter typed is in nearly every description.
 * @param {string} query @param {Work} work
 */
export function workScore(query, work) {
  const title = titleScore(query, [work.title, work.words?.title]);
  if (title >= 0) return title;
  const named = label(query);
  if (!/[\p{L}\p{N}]/u.test(named)) return -1;
  const labels = [...(work.tags ?? []), ...(work.models ?? [])].map(label);
  if (labels.includes(named)) return 3;
  if ([...named].length < 2) return -1;
  if (labels.some(name => name.includes(named))) return 4;
  return titleScore(query, [work.description, work.words?.description]) >= 0 ? 5 : -1;
}

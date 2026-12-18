// @ts-check
import { isPlugin, revocationOf, revokedNow } from '../../src/skills.mjs';
import { ask, publicProfile } from './community-share.mjs';
import { listExamples } from './examples.mjs';
import { libraryIndex } from './library.mjs';
import { catalogSkills } from './skill-catalog.mjs';

/** @typedef {{ name: string, displayName: string, avatar: string | null }} Creator */
/** @typedef {{ films: string[], skills: string[], plugins: string[], packs: string[], assets: string[], creators: Creator[] }} Matches */
/** @typedef {{ id: string, name: unknown, by?: string, words?: { title?: unknown } }} Listing */
/** @typedef {{ id: string, title: string, description?: string, owner?: string, shared?: boolean, tags?: string[], models?: string[], words?: { title?: unknown, description?: unknown } }} Film */
/** @typedef {{ items: { by?: string }[], packs: (Listing & { lone?: boolean, retired?: boolean })[] }} Library */
const normalize = (/** @type {string} */ value) => value.normalize('NFKC').toLowerCase();
const titleWords = (/** @type {string} */ value) => normalize(value).replace(/[\s_-]+/g, ' ').trim();

/** @returns {string[]} */
function words(/** @type {unknown} */ value) {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(words) : [];
}

/** @param {string} term @param {string[]} names */
function score(term, names) {
  if (!term) return -1;
  if (names.includes(term)) return 0;
  if (names.some(name => name.startsWith(term))) return 1;
  if (names.some(name => name.includes(term))) return 2;
  return -1;
}

/** A tag or a model's name as one word, however it is spaced: "MiniMax-M4", "minimax m4" and "#MiniMaxM4" are the same. */
const label = (/** @type {string} */ value) => normalize(value).replace(/^\s*#/, '').replace(/[\s_\p{Pd}]+/gu, '');

/**
 * Where a film says the words searched: its title first (0 to 2, as any title), then a tag or a model it was made
 * with (3 the whole of one, 4 part of one), then its description (5), in any language it is written in. -1: nowhere.
 * Past the title, the words searched hold a letter or a digit, and two characters or more to be part of a name or
 * in a description: a comma or one letter typed is in nearly every film's.
 * @param {string} query @param {Film} film
 */
export function filmScore(query, film) {
  const term = titleWords(query);
  const title = score(term, [film.title, film.words?.title].flatMap(words).map(titleWords));
  if (title >= 0) return title;
  const named = label(query);
  if (!/[\p{L}\p{N}]/u.test(named)) return -1;
  const labels = [...(film.tags ?? []), ...(film.models ?? [])].map(label);
  if (labels.includes(named)) return 3;
  if ([...named].length < 2) return -1;
  if (labels.some(name => name.includes(named))) return 4;
  return score(term, [film.description, film.words?.description].flatMap(words).map(titleWords)) >= 0 ? 5 : -1;
}

/** @template T @param {readonly T[]} items @param {(item: T) => number} rank @param {(item: T) => string} id */
function matching(items, rank, id) {
  return items.map(item => ({ item, score: rank(item) })).filter(hit => hit.score >= 0)
    .sort((a, b) => a.score - b.score).slice(0, 200).map(({ item }) => id(item).toLowerCase());
}

let retryAt = 0;
/** @returns {Promise<Matches | null>} */
async function cloudSearch(/** @type {string} */ query) {
  if (Date.now() < retryAt) return null;
  try {
    const result = await ask('GET', `/v1/community/search?${new URLSearchParams({ q: query })}`, { timeoutMs: 2500 });
    return result?.version === 2 && ['films', 'skills', 'plugins', 'packs', 'assets', 'creators'].every(key => Array.isArray(result[key])) ? result : null;
  } catch {
    retryAt = Date.now() + 60_000;
    return null;
  }
}

/** Search ranked public listings at the service. The Studio server also searches its shipped and cached catalogs. */
export async function searchCommunity(/** @type {string} */ query, /** @type {ReturnType<typeof import('../../src/plugins.mjs').pluginStates>} */ own) {
  const input = normalize(query.trim());
  const handleOnly = input.startsWith('@');
  const term = handleOnly ? input.slice(1).trim() : input;
  const byTitle = (/** @type {unknown[]} */ titles) => score(titleWords(term), titles.flatMap(words).map(titleWords));
  /** @type {Matches} */
  const empty = { films: [], skills: [], plugins: [], packs: [], assets: [], creators: [] };
  if (!term) return empty;
  const [remote, films] = await Promise.all([cloudSearch(query), listExamples().catch(() => [])]);
  const library = /** @type {Library} */ (libraryIndex());
  const packs = library.packs.filter(p => !p.lone && !p.retired);
  const withdrawn = revokedNow();
  const code = catalogSkills().filter(skill => !revocationOf(skill, withdrawn));
  const skillScore = (/** @type {typeof code[number]} */ skill) =>
    byTitle([skill.shown?.title, skill.name]);
  const merge = (/** @type {string[]} */ local, /** @type {string[] | undefined} */ online) => [...new Set([...(online ?? []), ...local])];
  const names = new Set([
    ...films.map(e => e.owner), ...code.map(skill => skill.uid.split('/')[0]), ...packs.map(p => p.by),
    ...library.items.map(item => item.by), 'openfilm',
  ].filter((name) => Boolean(name)).map(name => String(name).toLowerCase()));
  let creators = remote?.creators ?? [];
  if (!remote || !creators.length) {
    // Older services still serve public profiles by name. Bound the work for autocomplete.
    const known = [...names].filter(name => !handleOnly || name.includes(term))
      .sort((a, b) => Number(b.includes(term)) - Number(a.includes(term))).slice(0, 20);
    const profiles = await Promise.all([...new Set([term, ...known])].map(async name => {
      const profile = await publicProfile(name, { timeoutMs: 1500 });
      return profile ? { ...profile, requested: name }
        : names.has(name) ? { name, displayName: name === 'openfilm' ? 'OpenFilm' : name, avatar: null, requested: name } : null;
    }));
    const ranked = profiles.flatMap(profile => {
      if (!profile) return [];
      const handles = [profile.name, profile.requested].map(normalize);
      const rank = score(term, handleOnly ? handles : [...handles, normalize(profile.displayName)]);
      return rank < 0 ? [] : [{ profile, rank }];
    }).sort((a, b) => a.rank - b.rank);
    creators = [...new Map(ranked.map(({ profile: { name, displayName, avatar } }) => [name, { name, displayName, avatar }])).values()];
  }
  if (handleOnly) return { ...empty, creators };
  return {
    films: merge(matching(films, e => filmScore(term, e),
      e => `example:${e.owner ?? ''}/${e.shared ? e.id.slice((e.owner?.length ?? 0) + 1) : e.id}`), remote?.films),
    skills: merge(matching(code.filter(p => !isPlugin(p)), skillScore, p => `skill:${p.uid}`), remote?.skills),
    plugins: merge([
      ...matching(own.filter(p => !p.soon && (p.workbench || p.tab || p.mcpServers)), p => byTitle([p.title, p.id]), p => `plugin:${p.id}`),
      ...matching(code.filter(isPlugin), skillScore, p => `skill:${p.uid}`),
    ], remote?.plugins),
    packs: merge(matching(packs, p => byTitle([p.name, p.words?.title]), p => `pack:${p.id}`), remote?.packs),
    // Keep the field for older clients. Community asset search returns packs.
    assets: [],
    creators,
  };
}

// @ts-check
import { normalize, score, titleScore, workScore } from '../../src/community-match.mjs';
import { isPlugin, revocationOf, revokedNow } from '../../src/skills.mjs';
import { ask, publicProfile } from './community-share.mjs';
import { listExamples, listTutorials } from './examples.mjs';
import { libraryIndex } from './library.mjs';
import { catalogSkills } from './skill-catalog.mjs';

/** @typedef {{ name: string, displayName: string, avatar: string | null }} Creator */
/** @typedef {{ films: string[], posts: string[], skills: string[], plugins: string[], packs: string[], assets: string[], creators: Creator[] }} Matches */
/** @typedef {{ id: string, name: unknown, by?: string, words?: { title?: unknown } }} Listing */
/** @typedef {{ items: { by?: string }[], packs: (Listing & { lone?: boolean, retired?: boolean })[] }} Library */

/** @template T @param {readonly T[]} items @param {(item: T) => number} rank @param {(item: T) => string} id */
function matching(items, rank, id) {
  return items.map(item => ({ item, score: rank(item) })).filter(hit => hit.score >= 0)
    .sort((a, b) => a.score - b.score).slice(0, 200).map(({ item }) => id(item).toLowerCase());
}

const merge = (/** @type {string[]} */ local, /** @type {string[] | undefined} */ online) => [...new Set([...(online ?? []), ...local])];

/** Older services don't return posts. Search the public index without fetching individual articles.
 * @param {string} term @param {import('./examples.mjs').Tutorial[]} posts @param {unknown} [online]
 */
export function postMatches(term, posts, online) {
  const local = matching(posts, post => workScore(term, post), post => `tutorial:${post.owner}/${post.name}`);
  return merge(local, Array.isArray(online) ? online.filter(id => typeof id === 'string' && id.startsWith('tutorial:')) : []);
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

/**
 * OpenFilm's own plugins that a search finds by their names, in any language: those the Community lists, each with an
 * editor, a tab of the library or a connector (to a service's server, or through a company's own command line).
 * @param {string} query @param {readonly import('../../src/plugins.mjs').Plugin[]} own @returns {string[]}
 */
export function ownMatches(query, own) {
  return matching(own.filter(p => !p.soon && !p.chat && (p.workbench || p.tab || p.mcpServers || p.commandLine)),
    p => titleScore(query, [p.title, p.id]), p => `plugin:${p.id}`);
}

/** Search ranked public listings at the service. The Studio server also searches its shipped and cached catalogs. */
export async function searchCommunity(/** @type {string} */ query, /** @type {ReturnType<typeof import('../../src/plugins.mjs').pluginStates>} */ own) {
  const input = normalize(query.trim());
  const handleOnly = input.startsWith('@');
  const term = handleOnly ? input.slice(1).trim() : input;
  const byTitle = (/** @type {unknown[]} */ titles) => titleScore(term, titles);
  /** @type {Matches} */
  const empty = { films: [], posts: [], skills: [], plugins: [], packs: [], assets: [], creators: [] };
  if (!term) return empty;
  const [remote, films, posts] = await Promise.all([
    cloudSearch(query), listExamples().catch(() => []), handleOnly ? [] : listTutorials().catch(() => []),
  ]);
  const library = /** @type {Library} */ (libraryIndex());
  const packs = library.packs.filter(p => !p.lone && !p.retired);
  const withdrawn = revokedNow();
  const code = catalogSkills().filter(skill => !revocationOf(skill, withdrawn));
  const skillScore = (/** @type {typeof code[number]} */ skill) =>
    byTitle([skill.shown?.title, skill.name]);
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
    films: merge(matching(films, e => workScore(term, e),
      e => `example:${e.owner ?? ''}/${e.shared ? e.id.slice((e.owner?.length ?? 0) + 1) : e.id}`), remote?.films),
    posts: postMatches(term, posts, remote?.posts),
    skills: merge(matching(code.filter(p => !isPlugin(p)), skillScore, p => `skill:${p.uid}`), remote?.skills),
    plugins: merge([...ownMatches(query, own), ...matching(code.filter(isPlugin), skillScore, p => `skill:${p.uid}`)], remote?.plugins),
    packs: merge(matching(packs, p => byTitle([p.name, p.words?.title]), p => `pack:${p.id}`), remote?.packs),
    // Keep the field for older clients. Community asset search returns packs.
    assets: [],
    creators,
  };
}

// @ts-check
/**
 * The example films the Projects window and the Community offer, the Community's news and the shelves it opens on:
 * all read from the Community's index (OpenFilm's service, community-index.mjs: its `examples`, `news` and
 * `featured`), or from OPENFILM_EXAMPLES_INDEX (another address, or a file on this computer, to try a new index). An
 * example is a whole project someone shared in the Community, its files kept by OpenFilm's service (fetch-hosted.mjs);
 * one listed before the Community was OpenFilm's own is kept in its publisher's repository and opened with the same
 * fetch as "Get from GitHub". Unreachable, or not an index: no examples, and the window shows none.
 *
 *   { "examples": [{ "name": "one-prompt", "owner": "openfilm", "repo": "https://github.com/openfilm/examples",
 *       "path": "one-prompt", "commit": "<sha>", "title": "…", "description": "…", "poster": "look.jpg", "duration": "1:31" }],
 *     "news": [{ "id": "2026-11-17-examples", "title": { "en": "…" }, "text": { "en": "…" }, "link": "openfilm://community/examples",
 *       "from": "2026-11-17", "until": "2026-12-31" }],
 *     "featured": { "shelves": [{ "id": "start-here", "title": { "en": "…" }, "text": { "en": "…" },
 *       "items": ["example:openfilm/one-prompt", "skill:openfilm/replicate"] }], "makers": ["mira"] } }
 *
 * An example's `poster` (and `video`, a short preview played under the pointer) is an address, or a path in its folder,
 * read at the commit it is listed at. Its folder is fetched from the repository's `main` (the fetch takes branches,
 * not commits). An index of the older shape (`repo`, `branch`, `examples: [{ folder, … }]`, paths from the repository's
 * top) is read too, from an index tried from a file.
 *
 * An index read from a file on this computer (trying a new one) has its posters and previews served by Studio from
 * the folder it is in (`/api/examples/file/<path>`), so they show before the repository has them.
 *
 * The Community's index shows at once after the first time: the last one read is kept in Studio's home and shown
 * while the service is asked in the background (Studio asks as it starts); one that cannot be read, or has no examples
 * yet, leaves them shown. OpenFilm comes with no copy of it: a new person sees the examples once the service answers.
 *
 * `duration` is seconds or "m:ss". Optional: `category` (what kind of film it is, as the examples window groups them:
 * a short word such as "launch" or "explainer"), `segments` (its parts, so one can be pointed at:
 * `[{ "title": "S2-Hook", "from": 12, "to": 30 }]`).
 */
import { wordsOf } from './community-words.mjs';
import { hostedAddress } from './fetch-hosted.mjs';
import { mkdirSync, readFileSync, statSync, writeFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { studioHomeDir } from '../../src/locations.mjs';
import { isProjectFolder } from '../../src/project-folder.mjs';
import { fetchCommunityIndex } from './community-index.mjs';

/**
 * The Community's own index, read from OpenFilm's service (community-index.mjs): this word names it where another
 * index is named by its address or its file.
 */
export const EXAMPLES_INDEX = 'openfilm';
const DEFAULT_REPO = { owner: 'openfilm', repo: 'examples', branch: 'main' };
/* an index read is kept a while (what the Community approves shows within it; the service keeps its index a minute),
   one that failed is tried again sooner */
const KEEP_MS = 2 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const NAME = /^[\w.-]+$/;
/** Where the last of the Community's indexes read is kept, for the next start. */
const savedIndex = (/** @type {string} */ home) => join(home, 'cache', 'examples-index.json');

/**
 * @typedef {{ title: string, from: number, to: number }} ExampleSegment
 * @typedef {{ id: string, title: string, description: string, words?: import('./community-words.mjs').Words, poster: string | null, video: string | null,
 *   duration: number | null, url: string, category: string | null, segments: ExampleSegment[], owner: string, shared?: true,
 *   contents?: { parts: string[], files: number | null, bytes: number | null },
 *   playback?: { master: string, preview?: string, frames?: { url: string, step: number, width: number, height: number, columns: number, count: number } } }} Example
 *   `shared`: someone shared it from OpenFilm (its `owner` is their name in the Community, not a GitHub login);
 *   `contents`: what one shared so holds, as its page says before it is copied (the parts it was shared with, the edit
 *   always; how many files; how large)
 * @typedef {{ id: string, title: Record<string, string>, text: Record<string, string>, image: string | null,
 *   link: string | null, from: string, until: string | null }} News
 * @typedef {{ kind: 'skill' | 'example' | 'pack' | 'asset', id: string }} FeaturedItem
 *   `id` as OpenFilm knows the thing: a skill's `owner/name`, an example's id here, a pack's `by/slug`, an asset's
 *   `category/slug`
 * @typedef {{ id: string, title: Record<string, string>, text: Record<string, string>, items: FeaturedItem[] }} FeaturedShelf
 * @typedef {{ shelves: FeaturedShelf[], makers: string[] }} Featured
 */

/**
 * Where a film shared from OpenFilm is played, as the index says it (http(s) addresses only), or null.
 * @param {unknown} raw
 * @returns {{ master: string, preview?: string, frames?: { url: string, step: number, width: number, height: number, columns: number, count: number } } | null}
 */
function playbackOf(raw) {
  const p = /** @type {Record<string, any> | null} */ (raw && typeof raw === 'object' ? raw : null);
  const https = (/** @type {unknown} */ v) => typeof v === 'string' && /^https?:\/\/\S+$/.test(v) && v.length <= 2000;
  if (!p || !https(p.master) || !/\.m3u8(\?|$)/.test(p.master)) return null;
  const f = p.frames && typeof p.frames === 'object' ? p.frames : null;
  const n = (/** @type {unknown} */ v, /** @type {number} */ max) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max;
  const frames = f && https(f.url) && n(f.step, 600) && n(f.width, 640) && n(f.height, 640) && n(f.columns, 100) && n(f.count, 10_000)
    ? { url: f.url, step: f.step, width: f.width, height: f.height, columns: f.columns, count: f.count } : null;
  return { master: p.master, ...(https(p.preview) ? { preview: p.preview } : {}), ...(frames ? { frames } : {}) };
}

/** "1:29" or 89 → 89; anything else → null. @param {unknown} value */
export function exampleSeconds(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const m = typeof value === 'string' ? /^(?:(\d+):)?(\d{1,2}):(\d{2})$|^(\d+(?:\.\d+)?)$/.exec(value.trim()) : null;
  if (!m) return null;
  if (m[4]) return Number(m[4]) || null;
  return (Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) || null;
}

/** A path inside the repository: names joined by slashes, no `..`. @param {unknown} path */
const repoPath = (path) => typeof path === 'string' && path.split('/').every((p) => NAME.test(p) && p !== '.' && p !== '..');

/**
 * The examples an index lists, each with the address that fetches it. Entries that are not well formed are left out.
 * @param {unknown} raw @param {string} [source] where the index was read (its repository, when it is GitHub's raw files)
 * @returns {Example[]}
 */
export function readExamples(raw, source = EXAMPLES_INDEX) {
  const index = /** @type {any} */ (raw);
  if (!index || typeof index !== 'object' || !Array.isArray(index.examples)) return [];
  const fromRaw = /^https:\/\/raw\.githubusercontent\.com\/([\w.-]+)\/([\w.-]+)\/([\w.-]+)\//.exec(source);
  const fromRepo = typeof index.repo === 'string' ? /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(index.repo) : null;
  const owner = fromRepo?.[1] ?? fromRaw?.[1] ?? DEFAULT_REPO.owner;
  const repo = fromRepo?.[2] ?? fromRaw?.[2] ?? DEFAULT_REPO.repo;
  const branch = typeof index.branch === 'string' && /^[\w.-]+$/.test(index.branch) ? index.branch : fromRaw?.[3] ?? DEFAULT_REPO.branch;
  /** @type {Example[]} */
  const out = [];
  /* an index read from a file on this computer: its posters and previews are beside it */
  const local = source !== EXAMPLES_INDEX && !/^https?:\/\//.test(source);
  for (const entry of index.examples.slice(0, 50)) {
    if (!entry || typeof entry !== 'object' || typeof entry.title !== 'string' || !entry.title.trim()) continue;
    /* a film someone shared from OpenFilm: in no repository, its files with OpenFilm's service (fetch-hosted.mjs),
       which is asked for them with the digest the index says they have. Its id is its account and its name, as two
       accounts may each have a film of one name */
    if (entry.via === 'openfilm') {
      const { owner, name } = entry;
      const manifest = entry.hosted?.manifest;
      if (typeof owner !== 'string' || !/^(?=[a-z0-9_-]*[a-z])[a-z0-9](?:[a-z0-9_-]{0,37}[a-z0-9])?$/.test(owner) || typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 40
        || typeof manifest !== 'string' || !/^[a-f0-9]{64}$/.test(manifest)) continue;
      const poster = `${hostedAddress(owner, name)}/poster`;
      /* what it holds, as its page says before it is copied: the parts it was shared with, its files and bytes */
      const hosted = entry.hosted ?? {};
      const parts = Array.isArray(hosted.parts) ? hosted.parts.filter((/** @type {unknown} */ p) => typeof p === 'string' && /^[a-z][\w-]{0,40}$/.test(p)).slice(0, 12) : [];
      const count = (/** @type {unknown} */ n) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null);
      const contents = parts.length || count(hosted.files) != null ? { parts, files: count(hosted.files), bytes: count(hosted.bytes) } : null;
      /* where anyone plays it, once the Community put it there (its HLS, a preview for its card, its frames for the bar) */
      const playback = playbackOf(entry.playback);
      out.push({
        id: `${owner}.${name}`,
        title: entry.title.trim().slice(0, 80),
        description: typeof entry.description === 'string' ? entry.description.trim().slice(0, 300) : '',
        ...(wordsOf(entry.words) ? { words: wordsOf(entry.words) } : {}),
        poster,
        video: playback?.preview ?? null,
        duration: exampleSeconds(entry.duration),
        url: hostedAddress(owner, name, manifest),
        category: typeof entry.category === 'string' && /^[\w-]{1,30}$/.test(entry.category) ? entry.category : null,
        segments: [],
        owner,
        shared: true,
        ...(contents ? { contents } : {}),
        ...(playback ? { playback } : {}),
      });
      continue;
    }
    /* the Community's listing: its own repository, folder and commit; else the older shape's folder of one repository */
    const listed = typeof entry.name === 'string' && typeof entry.repo === 'string';
    const own = listed ? /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(entry.repo) : null;
    /* a listing without a path is its repository's top: one example, one repository */
    const folder = listed ? entry.path ?? '' : entry.folder;
    if (listed && (!own || !NAME.test(entry.name) || !/^[0-9a-f]{40}$/.test(String(entry.commit)))) continue;
    if (!(listed && folder === '') && !repoPath(folder)) continue;
    const id = listed ? entry.name : folder;
    const [o, r, at] = own ? [own[1], own[2], entry.commit] : [owner, repo, branch];
    /* a listing's paths are in its folder; the older shape's from the repository's top */
    const inRepo = (/** @type {string} */ v) => (listed && folder ? `${folder}/${v}` : v);
    const media = (/** @type {unknown} */ v) => (typeof v === 'string' && /^https:\/\//.test(v) ? v
      : !repoPath(v) ? null
        : local ? `/api/examples/file/${inRepo(String(v)).split('/').map(encodeURIComponent).join('/')}`
          : `https://raw.githubusercontent.com/${o}/${r}/${at}/${inRepo(String(v))}`);
    const segments = Array.isArray(entry.segments) ? entry.segments.slice(0, 40).flatMap((/** @type {any} */ g) => {
      const [from, to] = [exampleSeconds(g?.from) ?? (g?.from === 0 ? 0 : null), exampleSeconds(g?.to)];
      return typeof g?.title === 'string' && g.title.trim() && from != null && to != null && to > from ? [{ title: g.title.trim().slice(0, 60), from, to }] : [];
    }) : [];
    out.push({
      id,
      title: entry.title.trim().slice(0, 80),
      description: typeof entry.description === 'string' ? entry.description.trim().slice(0, 300) : '',
      ...(wordsOf(entry.words) ? { words: wordsOf(entry.words) } : {}),
      poster: media(entry.poster),
      video: media(entry.video),
      duration: exampleSeconds(entry.duration),
      url: `https://github.com/${o}/${r}/tree/${own ? 'main' : branch}${folder ? `/${folder}` : ''}`,
      category: typeof entry.category === 'string' && /^[\w-]{1,30}$/.test(entry.category) ? entry.category : null,
      segments,
      owner: listed && typeof entry.owner === 'string' && NAME.test(entry.owner) ? entry.owner : o,
    });
  }
  return out;
}

/**
 * A file beside an index read from this computer (its posters and previews), or null: a path inside its folder only.
 * @param {string} path @param {{ source?: string }} [options]
 */
export function exampleFile(path, { source = process.env.OPENFILM_EXAMPLES_INDEX || EXAMPLES_INDEX } = {}) {
  if (!repoPath(path) || source === EXAMPLES_INDEX || /^https?:\/\//.test(source)) return null;
  return join(dirname(source), ...path.split('/'));
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A language's words: `{ en, zh-CN, … }`, each a short line; English must be there. @param {unknown} v @param {number} max */
const words = (v, max) => {
  if (!v || typeof v !== 'object') return null;
  /** @type {Record<string, string>} */
  const out = {};
  for (const [lang, text] of Object.entries(v)) if (/^[a-z]{2}(?:-[A-Z]{2})?$/.test(lang) && typeof text === 'string' && text.trim()) out[lang] = text.trim().slice(0, max);
  return out.en ? out : null;
};

/**
 * The news an index lists, newest first, those whose days are now (`today`, YYYY-MM-DD, by this computer's clock): a
 * title, a line, a picture (an https address) and where it leads (an https address,
 * or `openfilm://community/<line>`). Entries that are not well formed are left out.
 * @param {unknown} raw @param {string} [today]
 * @returns {News[]}
 */
export function readNews(raw, today = new Date().toLocaleDateString('sv')) {
  const list = /** @type {any} */ (raw)?.news;
  if (!Array.isArray(list)) return [];
  /** @type {News[]} */
  const out = [];
  for (const entry of list.slice(0, 20)) {
    const title = words(entry?.title, 60);
    if (!title || typeof entry.id !== 'string' || !NAME.test(entry.id) || !DAY_RE.test(String(entry.from))) continue;
    const until = DAY_RE.test(String(entry.until)) ? String(entry.until) : null;
    if (entry.from > today || (until && until < today)) continue;
    const image = typeof entry.image === 'string' && /^https:\/\/\S+$/.test(entry.image) ? entry.image : null;
    const link = typeof entry.link === 'string' && (/^https:\/\/\S+$/.test(entry.link) || /^openfilm:\/\/community\/[a-z]+$/.test(entry.link)) ? entry.link : null;
    out.push({ id: entry.id, title, text: words(entry.text, 140) ?? {}, image, link, from: entry.from, until });
  }
  return out.sort((a, b) => b.from.localeCompare(a.from));
}

/* a thing on a shelf, as the Community's featured.json names it: its kind, then its owner (or category) and its name */
const FEATURED_ITEM = /^(skill|example|pack|asset):([a-z0-9][\w.-]{0,99})\/([a-z0-9][\w.-]{0,99})$/;
const NO_SHELVES = () => /** @type {Featured} */ ({ shelves: [], makers: [] });

/**
 * The shelves an index puts forward (its `featured`: what a maintainer picked, in their order) and the makers it
 * names: each shelf a title, a line and its things, each thing by its kind and the id OpenFilm knows it by. Shelves
 * and things that are not well formed are left out; an index without any is no shelves. Whether a thing named is
 * still there to show is for whoever shows it: the things are read elsewhere (the skills, the library).
 * @param {unknown} raw
 * @returns {Featured}
 */
export function readFeatured(raw) {
  const index = /** @type {any} */ (raw);
  const out = NO_SHELVES();
  const list = index?.featured?.shelves;
  if (!Array.isArray(list)) return out;
  /* an example's id here: `<account>.<name>` for one shared from OpenFilm, its name for any other (readExamples) */
  const shared = new Set((Array.isArray(index.examples) ? index.examples : []).filter((/** @type {any} */ e) => e?.via === 'openfilm').map((/** @type {any} */ e) => `${e.owner}/${e.name}`));
  for (const shelf of list.slice(0, 8)) {
    const title = words(shelf?.title, 60);
    if (!title || typeof shelf.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(shelf.id) || shelf.id.length > 40 || !Array.isArray(shelf.items)) continue;
    if (out.shelves.some((x) => x.id === shelf.id)) continue;
    /** @type {FeaturedItem[]} */
    const items = [];
    for (const item of shelf.items.slice(0, 12)) {
      const at = typeof item === 'string' ? FEATURED_ITEM.exec(item) : null;
      if (!at) continue;
      const kind = /** @type {FeaturedItem['kind']} */ (at[1]);
      const id = kind !== 'example' ? `${at[2]}/${at[3]}` : shared.has(`${at[2]}/${at[3]}`) ? `${at[2]}.${at[3]}` : at[3];
      if (!items.some((x) => x.kind === kind && x.id === id)) items.push({ kind, id });
    }
    if (items.length) out.shelves.push({ id: shelf.id, title, text: words(shelf.text, 140) ?? {}, items });
  }
  for (const maker of Array.isArray(index.featured.makers) ? index.featured.makers.slice(0, 12) : []) {
    if (typeof maker === 'string' && /^(?=[a-z0-9_-]*[a-z])[a-z0-9](?:[a-z0-9_-]{0,37}[a-z0-9])?$/.test(maker) && !out.makers.includes(maker)) out.makers.push(maker);
  }
  return out;
}

/** What an index gives: its examples, its news, its shelves and its tutorials. @typedef {{ examples: Example[], news: unknown, featured: Featured, tutorials?: Tutorial[] }} Read */

/**
 * A tutorial the Community lists (its index's `tutorials`): its words, licence, how long it is and how many pictures
 * it holds, the film it goes with; its Markdown and pictures are fetched when it is opened (community-share.mjs).
 * @typedef {{ owner: string, name: string, title: string, description: string, words?: import('./community-words.mjs').Words, language: string, languages: string[], type: string, at?: string, tags: string[], license: string, version: number, length: number, pictures: number, film?: string }} Tutorial
 */

/** The tutorials an index lists, those well formed. @param {any} raw @returns {Tutorial[]} */
export function readTutorials(raw) {
  const list = Array.isArray(raw?.tutorials) ? raw.tutorials : [];
  return list.flatMap((/** @type {any} */ t) => {
    if (t?.kind !== 'tutorial' || typeof t.owner !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,38}$/.test(t.owner) || typeof t.name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(t.name)
      || typeof t.title !== 'string' || !t.title.trim()) return [];
    return [{
      owner: t.owner, name: t.name, title: t.title.slice(0, 80), description: typeof t.description === 'string' ? t.description.slice(0, 300) : '',
      language: typeof t.language === 'string' ? t.language : 'en',
      languages: Array.isArray(t.languages) ? t.languages.filter((/** @type {unknown} */ x) => typeof x === 'string').slice(0, 8) : [typeof t.language === 'string' ? t.language : 'en'],
      type: ['tutorial', 'making-of', 'lessons', 'review'].includes(t.type) ? t.type : 'tutorial', tags: Array.isArray(t.tags) ? t.tags.filter((/** @type {unknown} */ x) => typeof x === 'string').slice(0, 8) : [],
      license: typeof t.license === 'string' ? t.license : 'CC0-1.0', version: Number.isInteger(t.version) ? t.version : 1,
      length: Number.isInteger(t.length) ? t.length : 0, pictures: Number.isInteger(t.pictures) ? t.pictures : 0,
      ...(typeof t.film === 'string' && /^example:/.test(t.film) ? { film: t.film } : {}),
      ...(typeof t.at === 'string' && !Number.isNaN(Date.parse(t.at)) ? { at: t.at } : {}),
      ...(wordsOf(t.words) ? { words: wordsOf(t.words) } : {}),
    }];
  });
}

/**
 * The Community's tutorials, read from the same index. Never fails: none when it lists none or cannot be read.
 * @param {{ source?: string, fetchImpl?: typeof fetch, home?: string }} [options]
 */
export async function listTutorials(options = {}) {
  return (await listed(options)).tutorials ?? [];
}

/** @type {Map<string, { at: number, ok: boolean, read: Read }>} */
const cache = new Map();

/** @type {Map<string, Promise<Read>>} */
const reading = new Map();

/** An index kept on disk (the last read); null when there is none or it lists no examples. @param {string} file */
function indexAt(file) {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const examples = readExamples(raw, EXAMPLES_INDEX);
    return examples.length ? { examples, news: raw?.news ?? null, featured: readFeatured(raw), tutorials: readTutorials(raw) } : null;
  } catch { return null; }
}

/** What the Community's index showed last, kept in Studio's home. @param {string} home */
const keptIndex = (home) => indexAt(savedIndex(home));

/**
 * The index read (cached a while). Never fails: an index that cannot be read is no examples and no news.
 * The Community's index never waits on the service when there is one to show: the last read (here, then in Studio's
 * home), while the service is asked in the background.
 * @param {{ source?: string, fetchImpl?: typeof fetch, home?: string }} options
 * @returns {Promise<Read>}
 */
async function listed({ source = process.env.OPENFILM_EXAMPLES_INDEX || EXAMPLES_INDEX, fetchImpl = fetch, home = studioHomeDir() }) {
  const kept = cache.get(source);
  if (kept && Date.now() - kept.at < (kept.ok ? KEEP_MS : RETRY_MS)) return kept.read;
  if (source === EXAMPLES_INDEX) {
    const now = kept?.ok ? kept.read : keptIndex(home);
    const asked = readIndex(source, fetchImpl, home);
    if (now?.examples.length) { asked.catch(() => {}); return now; }
    return asked;
  }
  return readIndex(source, fetchImpl, home);
}

/**
 * The examples, read from the index. Never fails.
 * @param {{ source?: string, fetchImpl?: typeof fetch, home?: string }} [options]
 */
export async function listExamples(options = {}) {
  return (await listed(options)).examples;
}

/**
 * The Community's news that is now, read from the same index. Never fails.
 * @param {{ source?: string, fetchImpl?: typeof fetch, home?: string, today?: string }} [options]
 */
export async function listNews(options = {}) {
  return readNews({ news: (await listed(options)).news }, options.today);
}

/**
 * The shelves the Community opens on and the makers it puts forward, read from the same index. Never fails: none when
 * the index has none or cannot be read.
 * @param {{ source?: string, fetchImpl?: typeof fetch, home?: string }} [options]
 */
export async function listFeatured(options = {}) {
  return (await listed(options)).featured;
}

/** The index read now (one read at a time), kept here and, the Community's, in Studio's home. */
function readIndex(/** @type {string} */ source, /** @type {typeof fetch} */ fetchImpl, /** @type {string} */ home) {
  if (!reading.has(source)) {
    reading.set(source, fetchIndex(source, fetchImpl, home).finally(() => reading.delete(source)));
  }
  return /** @type {Promise<Read>} */ (reading.get(source));
}

async function fetchIndex(/** @type {string} */ source, /** @type {typeof fetch} */ fetchImpl, /** @type {string} */ home) {
  /** @type {Read} */
  let read = { examples: [], news: null, featured: NO_SHELVES() };
  let ok = false;
  try {
    /* the Community's index: from OpenFilm's service */
    const raw = source === EXAMPLES_INDEX ? (await fetchCommunityIndex(fetchImpl, { accept: (v) => Boolean(v) && typeof v === 'object' })).raw
      : /^https?:\/\//.test(source) ? await fetchImpl(source, { signal: AbortSignal.timeout(5000) }).then((res) => (res.ok ? res.json() : null))
        : JSON.parse(await readFile(source, 'utf8'));
    read = { examples: readExamples(raw, source), news: raw?.news ?? null, featured: readFeatured(raw), tutorials: readTutorials(raw) };
    ok = raw != null;
    if (ok && source === EXAMPLES_INDEX && read.examples.length) {
      try { mkdirSync(dirname(savedIndex(home)), { recursive: true }); writeFileSync(savedIndex(home), JSON.stringify(raw)); } catch { /* kept here only */ }
    }
  } catch { /* offline, private, or not an index: none */ }
  /* the Community's index unread, or listing no examples yet: the examples shown so far stay (its news, when it has
     some; its shelves, when it was read) */
  if (source === EXAMPLES_INDEX && !read.examples.length) {
    const before = cache.get(source)?.read ?? keptIndex(home);
    if (before) read = { examples: before.examples, news: read.news ?? before.news, featured: ok ? read.featured : before.featured, tutorials: ok ? read.tutorials : before.tutorials };
  }
  /* a failed read keeps the last good one */
  const kept = cache.get(source);
  if (!ok && kept?.ok) { kept.at = Date.now() - KEEP_MS + RETRY_MS; return kept.read; }
  cache.set(source, { at: Date.now(), ok, read });
  return read;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * The film an example renders to, to play on its page: a video at the top of its folder that none of the pages there
 * plays itself (the project's own render, which `openfilm render` writes beside its film), the largest if there are
 * several; null when it has none, or no page. @param {string} folder @returns {string | null}
 */
export function exampleVideo(folder) {
  let names;
  try { names = readdirSync(folder); } catch { return null; }
  const pages = names.filter((name) => /\.html?$/i.test(name)).map((name) => { try { return readFileSync(join(folder, name), 'utf8'); } catch { return ''; } });
  if (!pages.length) return null;
  let best = null, bytes = 0;
  for (const name of names) {
    if (!/\.(mp4|webm|mov|m4v)$/i.test(name) || pages.some((page) => page.includes(name))) continue;
    const size = statSync(join(folder, name)).size;
    if (size > bytes) { best = name; bytes = size; }
  }
  return best;
}

/**
 * An example's folder on this computer, for an agent to read how it is made (a part of it pointed at from the chat):
 * fetched from its repository into Studio's cache (`<home>/cache/examples/<id>`, fetched again after a day), or, for an
 * index read from a file, its folder beside the index. Throws when there is no such example or it cannot be fetched.
 * @param {string} id
 * @param {{ home: string, source?: string, fetchFolder: (url: string, into: string) => Promise<string>, now?: () => number }} options
 *   `fetchFolder`: a repository folder's address fetched into a folder (fetch-repo.mjs), → where it landed
 */
export async function exampleFolder(id, { home, source = process.env.OPENFILM_EXAMPLES_INDEX || EXAMPLES_INDEX, fetchFolder, now = Date.now }) {
  if (!repoPath(id) || id.includes('/')) throw new Error('There is no such example.');
  /* an index read from a file: the example is the folder beside it */
  if (source !== EXAMPLES_INDEX && !/^https?:\/\//.test(source)) {
    const dir = join(dirname(source), id);
    if (isProjectFolder(dir)) return dir;
    throw new Error('There is no such example.');
  }
  const example = (await listExamples({ source })).find((e) => e.id === id);
  if (!example) throw new Error('There is no such example.');
  const cache = join(home, 'cache', 'examples');
  const dir = join(cache, id);
  try { if (now() - statSync(dir).mtimeMs < DAY && isProjectFolder(dir)) return dir; } catch { /* not kept yet */ }
  await mkdir(cache, { recursive: true });
  const work = await mkdtemp(join(cache, `.${id}-`));
  try {
    const landed = await fetchFolder(example.url, work);
    await rm(dir, { recursive: true, force: true });
    await rename(landed, dir);
    return dir;
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

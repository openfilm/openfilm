// @ts-check
/**
 * The example films the Projects window and the Community offer, the Community's news and the shelves it opens on:
 * all read from the Community's index (OpenFilm's service, community-index.mjs: its `examples`, `news` and
 * `featured`), or from OPENFILM_EXAMPLES_INDEX (another address, or a file on this computer, to try a new index). An
 * example is a whole project someone shared in the Community: its files kept by OpenFilm's service (fetch-hosted.mjs),
 * which serves its poster and, once the Community cut it for streaming, where it plays (`playback`: its HLS, a preview
 * for its card, its frames for the bar). A film listed from a repository, as the Community's index listed them before
 * it was OpenFilm's own, is no example: OpenFilm reads none from GitHub. Unreachable, or not an index: no examples,
 * and the window shows none.
 *
 *   { "examples": [{ "name": "one-prompt", "owner": "openfilm", "via": "openfilm", "title": "…", "description": "…",
 *       "duration": 90.9, "category": "music-video", "hosted": { "parts": ["edit"], "files": 98, "bytes": 188743680,
 *       "manifest": "<sha256>" }, "playback": { "master": "https://…/master.m3u8", "preview": "https://…/preview.mp4" } }],
 *     "news": [{ "id": "2026-11-17-examples", "title": { "en": "…" }, "text": { "en": "…" }, "link": "openfilm://community/examples",
 *       "from": "2026-11-17", "until": "2026-12-31" }],
 *     "featured": { "shelves": [{ "id": "start-here", "title": { "en": "…" }, "text": { "en": "…" },
 *       "items": ["example:openfilm/one-prompt", "skill:openfilm/replicate"] }], "makers": ["mira"] } }
 *
 * The Community's index shows at once after the first time: the last one read is kept in Studio's home and shown
 * while the service is asked in the background (Studio asks as it starts); one that cannot be read, or has no examples
 * yet, leaves them shown. OpenFilm comes with no copy of it: a new person sees the examples once the service answers.
 *
 * `duration` is seconds or "m:ss". Optional: `category` (what kind of film it is, as the examples window groups them:
 * a short word such as "launch" or "explainer").
 */
import { wordsOf } from './community-words.mjs';
import { communityEvent } from '../../src/community-event.mjs';
import { hostedAddress } from './fetch-hosted.mjs';
import { mkdirSync, readFileSync, statSync, writeFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { studioHomeDir } from '../../src/locations.mjs';
import { isProjectFolder } from '../../src/project-folder.mjs';
import { fetchCommunityIndex, indexRetryMs } from './community-index.mjs';
import { createHash } from 'node:crypto';
import { readCollections } from './community-collections.mjs';
import { serviceFetch } from './service-fetch.mjs';

/**
 * The Community's own index, read from OpenFilm's service (community-index.mjs): this word names it where another
 * index is named by its address or its file.
 */
export const EXAMPLES_INDEX = 'openfilm';
/* an index read is kept a little while, then shown while it is asked again (with its tag, community-index.mjs: an
   unchanged one answers 304 and nothing more, so asking often costs a round trip; the service renders it at most once
   a minute); one that failed is tried again sooner */
const KEEP_MS = 20 * 1000;
const RETRY_MS = 5 * 1000;
const NAME = /^[\w.-]+$/;
/** Where the last of the Community's indexes read is kept, for the next start. */
const savedIndex = (/** @type {string} */ home) => join(home, 'cache', 'examples-index.json');
/* the index written there last (an unchanged one, read again, is the same: not written again) */
let savedRaw = /** @type {unknown} */ (null);

/**
 * @typedef {{ title: string, from: number, to: number }} ExampleSegment
 * @typedef {{ id: string, title: string, description: string, words?: import('./community-words.mjs').Words, poster: string | null, video: string | null,
 *   duration: number | null, url: string, category: string | null, categories?: string[], styles?: string[], segments: ExampleSegment[], owner: string, shared?: true,
 *   videoOnly?: true, contents?: { parts: string[], files: number | null, bytes: number | null },
 *   playback?: { master: string, preview?: string, frames?: { url: string, step: number, width: number, height: number, columns: number, count: number } },
 *   remixable?: boolean, posterFile?: string, posterSha256?: string, look?: import('./community-pictures.mjs').PictureLook,
 *   readme?: { text: string, whole: boolean, languages?: string[] } }} Example
 * `posterFile`: its poster's own address on the Community's media, beside its playback (posterFileOf)
 * `look`: its poster's look as the index carries it (indexLook), until Studio has drawn its own
 *   `shared`: someone shared it from OpenFilm (its `owner` is their name in the Community, not a GitHub login);
 *   `readme`: its 说明's beginning as the index carries it, shown the moment its page opens (`whole`: that is all of it),
 *   and the languages it was also written in;
 *   `contents`: what one shared so holds, as its page says before it is copied (the parts it was shared with, the edit
 *   always; how many files; how large)
 * @typedef {{ id: string, title: Record<string, string>, text: Record<string, string>, image: string | null,
 *   link: string | null, from: string, until: string | null, popup?: 'modal' | 'corner' }} News
 * @typedef {{ kind: 'skill' | 'example' | 'pack' | 'asset', id: string }} FeaturedItem
 *   `id` as OpenFilm knows the thing: a skill's `owner/name`, an example's id here, a pack's `by/slug`, an asset's
 *   `category/slug`
 * @typedef {{ id: string, title: Record<string, string>, text: Record<string, string>, items: FeaturedItem[] }} FeaturedShelf
 * @typedef {Partial<Record<'hero' | 'posts' | 'films' | 'plugins' | 'skills' | 'assets' | 'creators', string[]>>} HomeItems
 * @typedef {{ shelves: FeaturedShelf[], makers: string[], pins: string[], homeOrder?: string[], homeItems?: HomeItems, create?: object }} Featured
 *   `pins`: the posts pinned over the others, by their owner and name (`<owner>/<name>`)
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

/**
 * A listed film's poster's own address on the Community's media: beside its playback (`…/films/<owner>/<name>/v<n>/
 * master.m3u8`), named by its SHA-256 as the index says it (`picture-<sha256>.jpg`: the service's film-media.ts), a
 * CDN's address that never changes. Null when it has no playback there, or the index names no poster.
 * @param {unknown} poster the index's `poster` ({ sha256 }) @param {string | undefined} master
 * @returns {string | null}
 */
export function posterFileOf(poster, master) {
  const sha = pictureDigest(poster);
  if (!sha || typeof master !== 'string') return null;
  const beside = /^(https:\/\/[^/?#]+\/films\/[^/?#]+\/[^/?#]+\/)v\d+\/[^?#]+$/.exec(master);
  return beside ? `${beside[1]}picture-${sha}.jpg` : null;
}

/** @param {unknown} poster */
function pictureDigest(poster) {
  const sha = poster && typeof poster === 'object' ? /** @type {{ sha256?: unknown }} */ (poster).sha256 : null;
  return typeof sha === 'string' && /^[a-f0-9]{64}$/.test(sha) ? sha : null;
}

/**
 * A picture's look as the index carries it (a film's `poster.look`, a post's `cover.look`): what the service drew of
 * it as it was listed, its colour, itself 16 wide (a JPEG, shown blurred) and its width over its height, so a card the
 * first time shows its colour and shape at once, as Studio shows one it has drawn itself (community-pictures.mjs), while
 * the picture comes. Null when it carries none, or one not well formed.
 * @param {unknown} said @returns {import('./community-pictures.mjs').PictureLook | null}
 */
export function indexLook(said) {
  const l = /** @type {{ color?: unknown, lqip?: unknown, shape?: unknown } | null} */ (said && typeof said === 'object' ? said : null);
  const { color, lqip, shape } = l ?? {};
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color) || typeof lqip !== 'string' || lqip.length > 6000
    || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(lqip)) return null;
  return { color: color.toLowerCase(), lqip, ...(typeof shape === 'number' && shape >= 0.1 && shape <= 10 ? { shape: Math.round(shape * 1000) / 1000 } : {}) };
}

/**
 * The examples an index lists, each with the address that fetches it: the films shared from OpenFilm, their files
 * with OpenFilm's service (fetch-hosted.mjs), which is asked for them with the digest the index says they have. Each
 * is told by its account and its name, as two accounts may each have a film of one name. A film listed from a
 * repository, and an entry not well formed, are left out.
 * @param {unknown} raw
 * @returns {Example[]}
 */
export function readExamples(raw) {
  const index = /** @type {any} */ (raw);
  if (!index || typeof index !== 'object' || !Array.isArray(index.examples)) return [];
  /** @type {Example[]} */
  const out = [];
  // The feed cursor starts after the entire head (100 plus retained picks).
  // Truncating it to 50 loses films permanently, even when sorted by newest.
  for (const entry of index.examples) {
    if (!entry || typeof entry !== 'object' || typeof entry.title !== 'string' || !entry.title.trim() || entry.via !== 'openfilm') continue;
    const { owner, name } = entry;
    const manifest = entry.hosted?.manifest;
    const videoOnly = entry.videoOnly === true;
    const playback = playbackOf(entry.playback);
    /* Older readers require a manifest. A finished film must not advertise one, even alongside a stream. */
    if (entry.videoOnly != null && typeof entry.videoOnly !== 'boolean') continue;
    if (videoOnly && (!playback?.master.startsWith('https://') || entry.hosted != null)) continue;
    if (typeof owner !== 'string' || !/^(?=[a-z0-9_-]*[a-z])[a-z0-9](?:[a-z0-9_-]{0,37}[a-z0-9])?$/.test(owner) || typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 40
      || (!videoOnly && (typeof manifest !== 'string' || !/^[a-f0-9]{64}$/.test(manifest)))) continue;
    const poster = `${hostedAddress(owner, name)}/poster`;
    /* what it holds, as its page says before it is copied: the parts it was shared with, its files and bytes */
    const hosted = entry.hosted ?? {};
    const parts = Array.isArray(hosted.parts) ? hosted.parts.filter((/** @type {unknown} */ p) => typeof p === 'string' && /^[a-z][\w-]{0,40}$/.test(p)).slice(0, 12) : [];
    const count = (/** @type {unknown} */ n) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null);
    const contents = parts.length || count(hosted.files) != null ? { parts, files: count(hosted.files), bytes: count(hosted.bytes) } : null;
    /* where anyone plays it, once the Community put it there (its HLS, a preview for its card, its frames for the bar) */
    const posterFile = posterFileOf(entry.poster, playback?.master);
    const posterSha256 = pictureDigest(entry.poster);
    const look = indexLook(entry.poster?.look);
    const readme = readmeOf(entry.readme);
    out.push({
      id: `${owner}.${name}`,
      title: entry.title.trim().slice(0, 80),
      description: typeof entry.description === 'string' ? entry.description.trim().slice(0, 300) : '',
      ...(wordsOf(entry.words) ? { words: wordsOf(entry.words) } : {}),
      poster,
      video: playback?.preview ?? null,
      ...(posterFile ? { posterFile } : {}),
      ...(posterSha256 ? { posterSha256 } : {}),
      ...(look ? { look } : {}),
      duration: exampleSeconds(entry.duration),
      ...(videoOnly ? { url: '', videoOnly: /** @type {const} */ (true) } : { url: hostedAddress(owner, name, manifest) }),
      ...(videoOnly || hosted.remixable === true ? {} : { remixable: false }),
      category: typeof entry.category === 'string' && /^[\w-]{1,30}$/.test(entry.category) ? entry.category : null,
      /* its kinds, the main one first, and its styles, as a reviewer sorted it */
      ...(sortedOf(entry.categories).length ? { categories: sortedOf(entry.categories) } : {}),
      ...(sortedOf(entry.styles).length ? { styles: sortedOf(entry.styles) } : {}),
      segments: segmentsOf(entry.segments),
      owner,
      shared: true,
      /* when it was first listed, its tags, the language of its words and what is spoken in it, the models it was made with */
      ...(typeof entry.at === 'string' && Number.isFinite(Date.parse(entry.at)) ? { at: new Date(entry.at).toISOString() } : {}),
      ...(tagsOf(entry.tags).length ? { tags: tagsOf(entry.tags) } : {}),
      ...(typeof entry.language === 'string' && LANGUAGE.test(entry.language) ? { language: entry.language } : {}),
      ...(typeof entry.spoken === 'string' && (entry.spoken === 'none' || LANGUAGE.test(entry.spoken)) ? { spoken: entry.spoken } : {}),
      /* the models it was made with, as its author or a reviewer named them */
      ...(modelsOf(entry.models).length ? { models: modelsOf(entry.models) } : {}),
      /* where else it can be watched, as its author gave it */
      ...(elsewhereOf(entry.elsewhere).length ? { elsewhere: elsewhereOf(entry.elsewhere) } : {}),
      /* what it loads from other sites as it plays, as OpenFilm found sharing it: said to whoever makes it their own */
      ...(!videoOnly && networkOf(entry.network).length ? { network: networkOf(entry.network) } : {}),
      ...(contents ? { contents } : {}),
      ...(playback ? { playback } : {}),
      ...(!videoOnly && readme ? { readme } : {}),
    });
  }
  return out;
}

/** @param {unknown} list the kinds or the styles a film is sorted by: short words, each once, a few at most */
const sortedOf = (list) => (Array.isArray(list) ? [...new Set(list.filter((word) => typeof word === 'string' && /^[\w-]{1,30}$/.test(word)))].slice(0, 8) : []);

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A language as the Community names one: `en`, `zh-CN`, `fr`… */
const LANGUAGE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
/** A film's chapters as the index carries them (its segments): each titled, in order, a stretch of it. @param {unknown} raw */
function segmentsOf(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {{ title: string, from: number, to: number }[]} */
  const out = [];
  for (const s of raw.slice(0, 200)) {
    const title = typeof s?.title === 'string' ? s.title.trim().slice(0, 80) : '';
    const from = Number(s?.from), to = Number(s?.to);
    if (!title || !Number.isFinite(from) || !Number.isFinite(to) || from < (out.at(-1)?.to ?? 0) - 0.001 || to <= from) return out.length > 1 ? out : [];
    out.push({ title, from, to });
  }
  return out.length > 1 ? out : [];
}
/**
 * A film's 说明 as the index carries it: its README.md's beginning, whether that is all of it, and the languages it was
 * also written in (README.zh-CN.md…); null when the index has none, or it is not well formed.
 * @param {unknown} raw @returns {{ text: string, whole: boolean, languages?: string[] } | null}
 */
function readmeOf(raw) {
  const r = /** @type {any} */ (raw);
  if (!r || typeof r !== 'object' || typeof r.text !== 'string' || !r.text.trim() || r.text.length > 8000 || typeof r.whole !== 'boolean') return null;
  const languages = Array.isArray(r.languages) ? [...new Set(r.languages.filter((/** @type {unknown} */ l) => typeof l === 'string' && LANGUAGE.test(l)))].slice(0, 20) : [];
  return { text: r.text, whole: r.whole, ...(languages.length ? { languages: /** @type {string[]} */ (languages) } : {}) };
}
/** A film's tags: up to 8 words. @param {unknown} raw */
function tagsOf(raw) {
  return Array.isArray(raw) ? [...new Set(raw.filter((t) => typeof t === 'string' && t.trim() && t.trim().length <= 24).map((t) => t.trim()))].slice(0, 8) : [];
}
/**
 * What a film loads from other sites (the film library's web-libraries.mjs names them): each a site, maybe a library's
 * name and version; up to 30. @param {unknown} raw @returns {{ host: string, name?: string, version?: string }[]}
 */
function networkOf(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 30).flatMap((one) => {
    const { host, name, version } = one && typeof one === 'object' ? one : {};
    if (typeof host !== 'string' || !/^[a-z0-9.-]{1,253}$/i.test(host)) return [];
    return [{ host, ...(typeof name === 'string' && name.trim() && name.length <= 80 ? { name: name.trim() } : {}), ...(typeof version === 'string' && /^[\w.+-]{1,40}$/.test(version) ? { version } : {}) }];
  });
}

/** The models a film was made with (Claude Opus 5.5, Seedance 2.0…): up to 8, each a line of at most 40 characters. @param {unknown} raw */
function modelsOf(raw) {
  return Array.isArray(raw) ? [...new Set(raw.filter((m) => typeof m === 'string' && /^[^\p{Cc}\p{Cf}]{1,40}$/u.test(m.trim())).map((m) => m.trim()))].slice(0, 8) : [];
}
/** Where else a film can be watched: up to 8 https addresses, each at most 500 characters. @param {unknown} raw */
function elsewhereOf(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((address) => typeof address === 'string' && address.length <= 500 && /^https:\/\/[^\s<>"'\\]+$/.test(address) && URL.canParse(address)))].slice(0, 8);
}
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
export function readNews(raw, today) {
  const localDay = today ?? new Date().toLocaleDateString('sv');
  const list = /** @type {any} */ (raw)?.news;
  if (!Array.isArray(list)) return [];
  /** @type {News[]} */
  const out = [];
  let ordinary = 0, events = 0;
  for (const entry of list) {
    if (ordinary >= 20 && events >= 20) break;
    if (entry?.popup !== undefined) {
      if (events >= 20) continue;
      const event = communityEvent(entry, today);
      // The inbox keeps the details. Only the freshly verified popup asks for its poster.
      if (event) { out.push({ ...event, image: null }); events++; }
      continue;
    }
    if (ordinary++ >= 20) continue;
    const title = words(entry?.title, 60);
    if (!title || typeof entry.id !== 'string' || !NAME.test(entry.id) || !DAY_RE.test(String(entry.from))) continue;
    const until = DAY_RE.test(String(entry.until)) ? String(entry.until) : null;
    if (entry.from > localDay || (until && until < localDay)) continue;
    const image = typeof entry.image === 'string' && /^https:\/\/\S+$/.test(entry.image) ? entry.image : null;
    const link = typeof entry.link === 'string' && (/^https:\/\/\S+$/.test(entry.link) || /^openfilm:\/\/community\/[a-z]+$/.test(entry.link)) ? entry.link : null;
    /* what one takes part in is told of like any news, and leads to its page */
    out.push({ id: entry.id, title, text: words(entry.text, 140) ?? {}, image, link, from: entry.from, until, ...(entry.activity ? { activity: true } : {}) });
  }
  return out.sort((a, b) => b.from.localeCompare(a.from));
}

/* a thing on a shelf, as the Community's featured.json names it: its kind, then its owner (or category) and its name */
const FEATURED_ITEM = /^(skill|example|pack|asset):([a-z0-9][\w.-]{0,99})\/([a-z0-9][\w.-]{0,99})$/;
const FEATURED_POST = /^tutorial:([a-z0-9][\w-]{0,38})\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const FEATURED_CREATOR = /^(?=[a-z0-9_-]*[a-z])[a-z0-9](?:[a-z0-9_-]{0,37}[a-z0-9])?$/;
const NO_SHELVES = () => /** @type {Featured} */ ({ shelves: [], makers: [], pins: [] });

/** @param {unknown} raw @returns {HomeItems} */
function readHomeItems(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const source = /** @type {Record<string, unknown>} */ (raw);
  /** @type {HomeItems} */
  const out = {};
  /* The client resolves these preferences per category. Plugins and skills share the skill: prefix. */
  if (Array.isArray(source.hero)) {
    const hero = new Set();
    for (const id of source.hero) {
      if (typeof id === 'string' && (FEATURED_ITEM.test(id) || FEATURED_POST.test(id))) hero.add(id);
      if (hero.size === 6) break;
    }
    if (hero.size) out.hero = [...hero];
  }
  const sections = /** @type {const} */ (['posts', 'films', 'plugins', 'skills', 'assets', 'creators']);
  for (const section of sections) {
    const list = source[section];
    if (!Array.isArray(list)) continue;
    /* films without end: their page goes on past those named */
    const limit = section === 'films' ? list.length : section === 'plugins' || section === 'skills' || section === 'creators' ? 6 : 4;
    const items = [...new Set(list.slice(0, limit).filter((id) => {
      if (typeof id !== 'string') return false;
      if (section === 'posts') return FEATURED_POST.test(id);
      if (section === 'creators') return FEATURED_CREATOR.test(id);
      const kind = FEATURED_ITEM.exec(id)?.[1];
      return section === 'films' ? kind === 'example' : section === 'assets' ? kind === 'asset' || kind === 'pack' : kind === 'skill';
    }))];
    if (items.length) out[section] = items;
  }
  return out;
}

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
  const order = index?.featured?.homeOrder;
  if (Array.isArray(order)) out.homeOrder = order.slice(0, 32).filter((id) => typeof id === 'string');
  const homeItems = readHomeItems(index?.featured?.homeItems);
  if (Object.keys(homeItems).length) out.homeItems = homeItems;
  /* the rows on the home of the app: read by home-cards.mjs */
  if (index?.featured?.create && typeof index.featured.create === 'object') out.create = index.featured.create;
  /* the posts pinned (`tutorial:<owner>/<name>`), whatever shelves there are */
  for (const pin of Array.isArray(index?.featured?.pins) ? index.featured.pins.slice(0, 6) : []) {
    const at = typeof pin === 'string' ? FEATURED_POST.exec(pin) : null;
    if (at && !out.pins.includes(`${at[1]}/${at[2]}`)) out.pins.push(`${at[1]}/${at[2]}`);
  }
  const list = index?.featured?.shelves;
  for (const shelf of Array.isArray(list) ? list.slice(0, 8) : []) {
    const title = words(shelf?.title, 60);
    if (!title || typeof shelf.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(shelf.id) || shelf.id.length > 40 || !Array.isArray(shelf.items)) continue;
    if (out.shelves.some((x) => x.id === shelf.id)) continue;
    /** @type {FeaturedItem[]} */
    const items = [];
    for (const item of shelf.items.slice(0, 12)) {
      const at = typeof item === 'string' ? FEATURED_ITEM.exec(item) : null;
      if (!at) continue;
      const kind = /** @type {FeaturedItem['kind']} */ (at[1]);
      /* an example by its id here, its account and its name (readExamples) */
      const id = kind !== 'example' ? `${at[2]}/${at[3]}` : `${at[2]}.${at[3]}`;
      if (!items.some((x) => x.kind === kind && x.id === id)) items.push({ kind, id });
    }
    if (items.length) out.shelves.push({ id: shelf.id, title, text: words(shelf.text, 140) ?? {}, items });
  }
  for (const maker of Array.isArray(index?.featured?.makers) ? index.featured.makers.slice(0, 12) : []) {
    if (typeof maker === 'string' && FEATURED_CREATOR.test(maker) && !out.makers.includes(maker)) out.makers.push(maker);
  }
  return out;
}

/** What an index gives: its examples, its news, its shelves, its tutorials, how many there are past it, and its makers' collections. @typedef {{ examples: Example[], news: unknown, featured: Featured, tutorials?: Tutorial[], more?: { examples: number, tutorials: number, head: number } | null, collections?: import('./community-collections.mjs').Collection[] }} Read */

/**
 * A tutorial the Community lists (its index's `tutorials`): its words, licence, how long it is and how many pictures
 * it holds, the film it goes with; its Markdown and pictures are fetched when it is opened (community-share.mjs).
 * @typedef {{ owner: string, name: string, title: string, description: string, words?: import('./community-words.mjs').Words, language: string, languages: string[], type: string, at?: string, tags: string[], license: string, version: number, length: number, pictures: number, film?: string, cover: boolean, coverSha256?: string, coverDrawn?: boolean, look?: import('./community-pictures.mjs').PictureLook }} Tutorial
 *   `cover`: false for a post of words only; `coverDrawn`: its cover is one of OpenFilm's drawn ones, not a picture of its own;
 *   `look`: its cover's look as the index carries it (indexLook), until Studio has drawn its own
 */

/**
 * The boards a post goes in (the Community's COMMUNITY_ARTICLE_TYPES): the four articles had, then a film shown, a
 * question, a talk, people sought to make one with. One it does not know is read as a tutorial.
 */
export const POST_BOARDS = ['tutorial', 'making-of', 'lessons', 'review', 'showcase', 'question', 'discussion', 'collab'];

/** The tutorials an index lists, those well formed. @param {any} raw @returns {Tutorial[]} */
export function readTutorials(raw) {
  const list = Array.isArray(raw?.tutorials) ? raw.tutorials : [];
  return list.flatMap((/** @type {any} */ t) => {
    if (t?.kind !== 'tutorial' || typeof t.owner !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,38}$/.test(t.owner) || typeof t.name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(t.name)
      || typeof t.title !== 'string' || !t.title.trim()) return [];
    const coverSha256 = pictureDigest(t.cover);
    return [{
      owner: t.owner, name: t.name, title: t.title.slice(0, 80), description: typeof t.description === 'string' ? t.description.slice(0, 300) : '',
      language: typeof t.language === 'string' ? t.language : 'en',
      languages: Array.isArray(t.languages) ? t.languages.filter((/** @type {unknown} */ x) => typeof x === 'string').slice(0, 8) : [typeof t.language === 'string' ? t.language : 'en'],
      type: POST_BOARDS.includes(t.type) ? t.type : 'tutorial', cover: Boolean(t.cover), ...(t.cover && t.coverDrawn === true ? { coverDrawn: true } : {}), tags: Array.isArray(t.tags) ? t.tags.filter((/** @type {unknown} */ x) => typeof x === 'string').slice(0, 8) : [],
      license: typeof t.license === 'string' ? t.license.trim() : '', version: Number.isInteger(t.version) ? t.version : 1,
      length: Number.isInteger(t.length) ? t.length : 0, pictures: Number.isInteger(t.pictures) ? t.pictures : 0,
      ...(typeof t.film === 'string' && /^example:/.test(t.film) ? { film: t.film } : {}),
      ...(coverSha256 ? { coverSha256 } : {}),
      ...(t.cover && indexLook(t.cover.look) ? { look: indexLook(t.cover.look) } : {}),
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
  return withAddedHere((await listed(options)).tutorials ?? []);
}

/*
 * Posts just published from here (community-share.mjs startTutorialShare, once the Community listed them): in every list
 * at once, as a social app shows one's own post the moment it is sent, until the Community's index lists them (it
 * renders it at most once a minute; a version as new or newer), and at most ADDED_MS.
 */
/** @type {Map<string, { at: number, tutorial: Tutorial }>} */
const addedHere = new Map();
const ADDED_MS = 10 * 60_000;

/** A post the Community just listed from here, as its index will list it. @param {Tutorial} tutorial */
export function addPostHere(tutorial) {
  addedHere.set(`${tutorial.owner}/${tutorial.name}`, { at: Date.now(), tutorial });
}

/** The tutorials listed, with those just published here first (or in place of their older version). @param {Tutorial[]} list */
function withAddedHere(list) {
  if (!addedHere.size) return list;
  const now = Date.now();
  const out = [...list];
  for (const [key, { at, tutorial }] of addedHere) {
    const i = out.findIndex((t) => `${t.owner}/${t.name}` === key);
    if (now - at > ADDED_MS || (i >= 0 && out[i].version >= tutorial.version)) { addedHere.delete(key); continue; }
    if (i >= 0) out[i] = tutorial; else out.unshift(tutorial);
  }
  return out;
}

/** @type {Map<string, { at: number, ok: boolean, read: Read }>} */
const cache = new Map();

/** @type {Map<string, { read: Promise<Read>, refresh: boolean }>} */
const reading = new Map();

/* bumped when the index read here is forgotten: a read begun before keeps nothing of what it read */
let generation = 0;
/* a share just went live from here: until OpenFilm's service has been asked again, the Community's index is waited
   for, not shown from the copy kept on disk, so what was shared is in the next list */
let askFirst = false;

/**
 * Forget the index read here: a share just went live, and the next list (articles, films, shelves) asks OpenFilm's
 * service and waits for its answer.
 */
export function forgetIndex() {
  generation += 1;
  cache.clear();
  reading.clear();
  askFirst = true;
}

/** An index kept on disk (the last read); null when there is none or it lists no examples. @param {string} file */
function indexAt(file) {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const examples = readExamples(raw);
    return examples.length ? { examples, news: raw?.news ?? null, featured: readFeatured(raw), tutorials: readTutorials(raw), more: readMore(raw), collections: readCollections(raw) } : null;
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
async function listed({ source = process.env.OPENFILM_EXAMPLES_INDEX || EXAMPLES_INDEX, fetchImpl = serviceFetch, home = studioHomeDir() }) {
  const kept = cache.get(source);
  if (kept && Date.now() - kept.at < (kept.ok ? KEEP_MS : RETRY_MS)) return kept.read;
  if (source === EXAMPLES_INDEX && !askFirst) {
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

/** The news of the same index as it is written there, whatever its days: its activities are read from it (community-activities.mjs). */
export const listIndexNews = async (options = {}) => (await listed(options)).news;

/**
 * The shelves the Community opens on and the makers it puts forward, read from the same index. Never fails: none when
 * the index has none or cannot be read.
 * @param {{ source?: string, fetchImpl?: typeof fetch, home?: string }} [options]
 */
export async function listFeatured(options = {}) {
  return (await listed(options)).featured;
}

/**
 * How many films and posts the Community lists in all, once its index carries only the newest of them and those put
 * forward (`head` of the newest: the rest a page at a time, community-feed.mjs); null while it carries them all.
 * @param {any} raw @returns {{ examples: number, tutorials: number, head: number } | null}
 */
export function readMore(raw) {
  const more = raw?.more;
  const n = (/** @type {unknown} */ v) => (Number.isInteger(v) && /** @type {number} */ (v) >= 0 ? /** @type {number} */ (v) : 0);
  return more && typeof more === 'object' && n(more.head) > 0 ? { examples: n(more.examples), tutorials: n(more.tutorials), head: n(more.head) } : null;
}

/**
 * How many films and posts the Community lists past what its index carries (readMore), read from the same index.
 * Never fails: null when it carries them all or cannot be read.
 * @param {{ source?: string, fetchImpl?: typeof fetch, home?: string }} [options]
 */
export async function listMore(options = {}) {
  return (await listed(options)).more ?? null;
}

/**
 * The makers' collections of their films, read from the same index (community-collections.mjs). Never fails: none when
 * it has none or cannot be read.
 * @param {{ source?: string, fetchImpl?: typeof fetch, home?: string }} [options]
 */
export async function listCollections(options = {}) {
  return (await listed(options)).collections ?? [];
}

/** The index read now (one read at a time), kept here and, the Community's, in Studio's home. */
function readIndex(/** @type {string} */ source, /** @type {typeof fetch} */ fetchImpl, /** @type {string} */ home, refresh = false) {
  const pending = reading.get(source);
  if (pending) return pending.read;
  const read = fetchIndex(source, fetchImpl, home, refresh).finally(() => { if (reading.get(source)?.read === read) reading.delete(source); });
  reading.set(source, { read, refresh });
  return read;
}

/** A visit leaves the previous list visible, but waits for the service before telling the
 * page which revision to display. Never report a fallback or a superseded read as fresh.
 * @param {{ source?: string, fetchImpl?: typeof fetch, home?: string }} [options] */
export async function refreshIndex({ source = process.env.OPENFILM_EXAMPLES_INDEX || EXAMPLES_INDEX, fetchImpl = serviceFetch, home = studioHomeDir() } = {}) {
  // The initial list can be reading from an old tag without contacting the service.
  // A visit must share a revalidation, never mistake that list for one.
  const pending = reading.get(source);
  if (pending && !pending.refresh) await pending.read;
  const read = await readIndex(source, fetchImpl, home, true);
  const current = cache.get(source);
  if (current?.read !== read || !current.ok) return { retryAfterMs: indexRetryMs() || RETRY_MS };
  return { revision: createHash('sha256').update(JSON.stringify(read)).digest('hex') };
}

async function fetchIndex(/** @type {string} */ source, /** @type {typeof fetch} */ fetchImpl, /** @type {string} */ home, refresh = false) {
  const begun = generation;
  /** @type {Read} */
  let read = { examples: [], news: null, featured: NO_SHELVES() };
  let ok = false;
  try {
    /* the Community's index: from OpenFilm's service */
    const raw = source === EXAMPLES_INDEX ? (await fetchCommunityIndex(fetchImpl, {
      refresh,
      // A news-only index can update announcements over the saved list. A
      // film revalidation must still receive the film list before reporting success.
      accept: (v) => Array.isArray(v?.examples) || (!refresh && v?.version === 1 && Array.isArray(v.news)),
    })).raw
      : /^https?:\/\//.test(source) ? await fetchImpl(source, { signal: AbortSignal.timeout(5000) }).then((res) => (res.ok ? res.json() : null))
        : JSON.parse(await readFile(source, 'utf8'));
    read = { examples: readExamples(raw), news: raw?.news ?? null, featured: readFeatured(raw), tutorials: readTutorials(raw), more: readMore(raw), collections: readCollections(raw) };
    ok = raw != null;
    /* begun before the index was forgotten: what it read may be from before the share, so it is not kept */
    if (begun !== generation) return read;
    if (ok && source === EXAMPLES_INDEX && read.examples.length && raw !== savedRaw) {
      try { mkdirSync(dirname(savedIndex(home)), { recursive: true }); writeFileSync(savedIndex(home), JSON.stringify(raw)); savedRaw = raw; } catch { /* kept here only */ }
    }
  } catch { /* offline, private, or not an index: none */ }
  /* the Community's index unread, or listing no examples yet: the examples shown so far stay (its news, when it has
     some; its shelves, when it was read) */
  if (source === EXAMPLES_INDEX && !read.examples.length) {
    const before = cache.get(source)?.read ?? keptIndex(home);
    if (before) read = { examples: before.examples, news: read.news ?? before.news, featured: ok ? read.featured : before.featured, tutorials: ok ? read.tutorials : before.tutorials, more: ok ? read.more : before.more, collections: ok ? read.collections : before.collections };
  }
  if (begun !== generation) return read;
  if (source === EXAMPLES_INDEX) askFirst = false;
  /* a failed read keeps the last good one */
  const kept = cache.get(source);
  if (!ok && kept?.ok) { cache.set(source, { at: Date.now(), ok: false, read: kept.read }); return kept.read; }
  cache.set(source, { at: Date.now(), ok, read });
  return read;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * The film an example renders to, to play on its page: a video at the top of its folder that none of the pages there
 * plays itself (the project's own render, which `openfilm film render` writes beside its film), the largest if there are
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
 * fetched from OpenFilm's service into Studio's cache (`<home>/cache/examples/<id>`, fetched again after a day).
 * Throws when there is no such example or it cannot be fetched.
 * @param {string} id
 * @param {{ home: string, source?: string, fetchFolder: (url: string, into: string) => Promise<string>, now?: () => number }} options
 *   `fetchFolder`: a listed film's address (fetch-hosted.mjs) fetched into a folder, → where it landed
 */
export async function exampleFolder(id, { home, source = process.env.OPENFILM_EXAMPLES_INDEX || EXAMPLES_INDEX, fetchFolder, now = Date.now }) {
  if (!NAME.test(id) || id === '.' || id === '..') throw new Error('There is no such example.');
  const example = (await listExamples({ source })).find((e) => e.id === id);
  if (!example) throw new Error('There is no such example.');
  if (example.videoOnly) throw new Error('This film has no shared project.');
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

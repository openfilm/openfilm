// @ts-check
/**
 * The approved community catalog and its content-addressed files. OpenFilm's own library is in it too, as @openfilm's
 * packs (marked by their maker, nothing else).
 *
 *   v2   `…/community/v2/catalog.json`: every pack, its words, licence, version and count, and the shard of its things
 *        (`shards/<sha256>.json`, never changed once published); the starter packs, what a new OpenFilm has in its
 *        library. What OpenFilm reads now.
 *   v1   `…/community/v1/catalog.json`: the catalog an OpenFilm of before reads; read here only while no v2 is known.
 *
 * Both name their files by SHA-256 (`…/v1/blobs/<sha256>`); a thing's files are kept, checked, in the
 * person's Assets under its place (`<category>/<slug>-v<version>-<revision>/…`: library.mjs communityPlace), so every
 * OpenFilm on this computer keeps one copy. The v2 catalog read last and its shards are kept there too (`community/v2/`), so the
 * library works offline once it has been online.
 *
 * Asked for over Studio's kept connection to the service (service-fetch.mjs: HTTP/2, through the person's proxy), at
 * the place the library's host sends them on to (its CDN) once it has said so: a sound clicked from China paid two new
 * connections and a redirect each time, and waited for the catalog read again a minute after the last (2026-12-11:
 * "slow through a VPN, and without one it does not download at all"). A file is given up on when nothing of it has
 * come for a while (STALL_MS), not after a fixed time: a long piece of music on a slow line is still coming.
 */
import { wordsOf } from './community-words.mjs';
import { restoreFootage } from './community-footage.mjs';
import { serviceFetch } from './service-fetch.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const PREFIX = 'community/v1';
const MAX_CATALOG = 2 * 1024 * 1024;
const MAX_FILE = 8 * 1024 * 1024;
/** A media file (footage, a picture, a recording): larger than the library's other files */
const MAX_MEDIA = 50 * 1024 * 1024;
const MEDIA_EXT = { video: ['mp4', 'mov', 'webm'], image: ['jpg', 'jpeg', 'png', 'webp'], audio: ['m4a', 'mp3', 'wav'] };
const REFRESH = 60_000;
/* nothing has ever come to this computer (a first start on a network that does not answer): asked for again sooner */
const REFRESH_NONE = 5000;
/** A catalog with nothing of it come for this long: given up on (what was read before stays). */
const TIMEOUT = 8000;
/** A file or a shard with nothing of it come for this long: given up on. */
const STALL_MS = 20_000;
/** The catalog's parts read at a time (they come over one HTTP/2 connection: service-fetch.mjs). */
const SHARDS_AT_ONCE = 24;
/** How long where the library's host sent a file on to is asked directly (its redirect's own max-age). */
const MOVED_MS = 60 * 60_000;
const HEX = /^[a-f0-9]{64}$/;
const ITEM = /^(sound|music|transition|effect|media|text|sticker|filter|template|animation|cover)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** What v1 lists (an OpenFilm of before reads no more): the editor's own kinds are v2's */
const ITEM_V1 = /^(sound|music|transition|effect|media|text|sticker|filter|template)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** OpenFilm's own fades (Studio's transitions, ui lib/transitions), a transition of which names one */
const FADES = ['dissolve', 'dip-black', 'dip-white'];
/** The moments an animation is of */
const SLOTS = ['in', 'loop', 'out'];
/** Any item id, of a kind this OpenFilm knows or of one added to the Community later (skipped, not refused) */
const ANY_ITEM = /^[a-z][a-z0-9-]{0,31}\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A text style's variables and a filter's grade, as the catalog carries them (the community's scripts/check.mjs) */
const TEXT_VAR = /^--[a-z][a-z0-9-]{0,39}$/;
/** How a sticker may move while shown (its page and its tile draw the same keyframes) */
const STICKER_IDLE = ['bounce', 'wiggle', 'pulse', 'float', 'spin', 'pop'];
/* v1 holds a value to 200 characters; v2 to 1000 (a long shadow of many steps) */
const textVars = (/** @type {any} */ vars, max = 200) => vars && typeof vars === 'object' && !Array.isArray(vars) && Object.keys(vars).length >= 1 && Object.keys(vars).length <= 24 &&
  Object.entries(vars).every(([key, value]) => TEXT_VAR.test(key) && typeof value === 'string' && value.length <= max && /^[\x20-\x7e]*$/.test(value) &&
    !/[<>{};\\@]/.test(value) && !/\b(?:url|image-set|image|src|expression|var)\s*\(/i.test(value));
const numbers = (/** @type {unknown} */ list, /** @type {number} */ n, /** @type {number} */ lo, /** @type {number} */ hi) => Array.isArray(list) && list.length === n && list.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi);
const gradeOk = (/** @type {any} */ g) => g && typeof g === 'object' && !Array.isArray(g) && Object.keys(g).length >= 1 &&
  Object.keys(g).every((k) => ['mix', 'sat', 'all', 'r', 'g', 'b'].includes(k)) && (g.mix === undefined || numbers(g.mix, 12, -4, 4)) &&
  (g.sat === undefined || (typeof g.sat === 'number' && g.sat >= 0 && g.sat <= 4)) && ['all', 'r', 'g', 'b'].every((k) => g[k] === undefined || numbers(g[k], 17, 0, 1));
const languages = ['en', 'zh-CN', 'ja', 'ko', 'es'];
const sha256 = (/** @type {Buffer} */ bytes) => createHash('sha256').update(bytes).digest('hex');
const endpoint = () => (process.env.OPENFILM_COMMUNITY_LIBRARY_URL ??
  `${(process.env.OPENFILM_LIBRARY_URL || 'https://openfilm.dev/library').replace(/\/+$/, '')}/${PREFIX}`).replace(/\/+$/, '');
/** v2 beside v1: `…/community/v1` → `…/community/v2` (another address: OPENFILM_COMMUNITY_LIBRARY_V2_URL) */
const endpointV2 = () => (process.env.OPENFILM_COMMUNITY_LIBRARY_V2_URL ?? (/\/v1$/.test(endpoint()) ? endpoint().replace(/\/v1$/, '/v2') : `${endpoint()}/v2`)).replace(/\/+$/, '');
/** The licences a thing may have (any use, commercial too); one of another is left out. */
export const LICENSES = ['CC0-1.0', 'CC-BY-4.0', 'MIT', 'OFL-1.1'];
const MAX_SHARD = 8 * 1024 * 1024;
/** Where the catalog read last and its shards are kept: set by library.mjs (its cache). */
let cacheRoot = () => '';
/** @param {() => string} cache */
export function useCommunityCache(cache) { cacheRoot = cache; }

/** @typedef {{ sha256: string, bytes: number }} Blob */
/**
 * A thing as the library reads it. The editor's own kinds: a fade (`fade`, one of FADES, over a cut), a text animation
 * (`textmotion`: its `vars` for the line of words, its `slot` in, loop or out), a clip animation (`motion` with no
 * place: its keyframes of one `slot`), a cover's look (`cover`: its page `src` under files/, the `props` the person
 * changes, its `layout` frame or design, the films it `suits`).
 * @typedef {{ group: string, id: string, cid?: string, cat: string, kind: 'sound' | 'page' | 'file' | 'textstyle' | 'look' | 'group' | 'motion' | 'fade' | 'textmotion' | 'cover', name: Record<string,string>, durationMs: number, tags: string[], about: string, by: string, src?: string, place?: 'cut', media?: 'video' | 'image' | 'audio', poster?: string, vars?: Record<string,string>, grade?: Record<string,unknown>, sample?: string, w?: number, h?: number, fit?: number, idle?: string, slots?: number, still?: boolean, low?: boolean, lap?: boolean, motion?: Record<string,unknown>, license?: string, source?: Record<string,unknown>, credit?: string, words?: import('./community-words.mjs').Words, energy?: number, bpm?: number, loop?: boolean, cover?: string, uses?: string[], music?: string, fade?: string, slot?: 'in' | 'loop' | 'out', props?: Record<string,string>[], layout?: 'frame' | 'design', suits?: string[] }} Item
 */
/**
 * A pack: things of one maker's put together (a music pack of forty pieces), or one thing listed alone, as a pack of
 * its own (`lone`). Its id is `<maker>/<name>`; its things' `group` in the library is that id, so it is a group of
 * each category it has things in. It may name its parts (`sections`, each its things by their places here): the side
 * bar shows them under it.
 * @typedef {{ id: string, name: Record<string,string>, about: string, by: string, license?: string, version: number, cover?: string, items: string[], lone?: true, retired?: true, count?: number, sections?: { id: string, name: Record<string,string>, items: string[] }[], words?: import('./community-words.mjs').Words, at?: string }} Pack
 */
/** @typedef {{ items: Item[], groups: Record<string, { id: string, name: Record<string,string>, by: string }[]>, packs: Pack[], files: Map<string, Blob>, bundles: Map<string,string[]>, starter: string[], version: 1 | 2 }} Catalog */
const empty = () => /** @type {Catalog} */ ({ items: [], groups: {}, packs: [], files: new Map(), bundles: new Map(), starter: [], version: 1 });
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
let catalog = empty();
let last = '';
let checked = 0;
/** the reading under way began from a kept catalog (nobody waits for it) */
let keptFirst = false;
/** @type {Promise<boolean> | null} */
let refreshing = null;

/**
 * A signal given up on when nothing has come for `ms`: `poke` as each part comes, `stop` once it is whole.
 * @param {number} ms
 */
function stalling(ms) {
  const control = new AbortController();
  const give = () => control.abort(new Error('The Community library stopped answering.'));
  let timer = setTimeout(give, ms);
  return {
    signal: control.signal,
    poke() { clearTimeout(timer); timer = setTimeout(give, ms); },
    stop() { clearTimeout(timer); },
  };
}

/** Where the library's host sends its files on to (another origin, the same path), and until when that is asked directly. */
/** @type {{ from: string, to: string, until: number } | null} */
let moved = null;

/**
 * A file of the library, over Studio's kept connection. The library's host (openfilm.dev/library) answers each with a
 * redirect to its CDN; the place it sends to, the same path on another origin, is asked directly for an hour after,
 * saving a round trip and a second connection each time. Should that place fail, the host is asked again.
 * @param {string} url @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
async function libraryFetch(url, init = {}) {
  const at = new URL(url);
  if (moved && moved.from === at.origin && moved.until > Date.now()) {
    try {
      const res = await serviceFetch(new URL(`${at.pathname}${at.search}`, moved.to).href, init);
      if (res.ok || res.status === 404) return res;
      await res.body?.cancel().catch(() => {});
    } catch (e) { if (init.signal?.aborted) throw e; }
    moved = null;
  }
  const res = await serviceFetch(at.href, { ...init, redirect: 'manual' });
  const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
  if (!location) return res;
  await res.body?.cancel().catch(() => {});
  const next = new URL(location, at);
  if (next.protocol === 'https:' && next.origin !== at.origin && next.pathname === at.pathname) moved = { from: at.origin, to: next.origin, until: Date.now() + MOVED_MS };
  return serviceFetch(next.href, init);
}

/** @param {Response} res @param {number} limit @param {(part: Uint8Array) => void} [poke] told as each part comes */
async function bounded(res, limit, poke) {
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > limit) throw new Error('Community library response unavailable');
  const chunks = [];
  let total = 0;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > limit) throw new Error('Community library response exceeds its size limit');
      poke?.(part.value);
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks, total);
}

/** @param {any} json */
function decode(json) {
  if (json?.version !== 1 || !Array.isArray(json.items) || json.items.length > 1000) throw new Error('Invalid community catalog');
  const result = empty();
  const seen = new Set();
  /* the packs first: which pack each thing is in (one at most), the pack's things in its own order */
  if (json.packs !== undefined && (!Array.isArray(json.packs) || json.packs.length > 200)) throw new Error('Invalid community packs');
  /** @type {Map<string, Pack>} */
  const packOf = new Map();
  for (const entry of json.packs ?? []) {
    const { id, version, revision, name, about, by, license, items, cover } = entry ?? {};
    if (typeof id !== 'string' || id.length > 64 || !SLUG.test(id) || !Number.isSafeInteger(version) || version < 1 || !HEX.test(revision) ||
        typeof by !== 'string' || !/^[a-zA-Z0-9-]{1,39}$/.test(by) ||
        !name || !languages.every((lang) => typeof name[lang] === 'string' && name[lang].trim() && name[lang].length <= 60) ||
        typeof about !== 'string' || about.length > 300 || (license !== undefined && typeof license !== 'string') ||
        !Array.isArray(items) || !items.length || items.length > 200 || !items.every((x) => typeof x === 'string' && ANY_ITEM.test(x) && !packOf.has(x)) ||
        new Set(items).size !== items.length) throw new Error('Invalid community pack');
    const pack = /** @type {Pack} */ ({ id: `${by.toLowerCase()}/${id}`, name, about, by, version, items: [], ...(typeof license === 'string' ? { license } : {}) });
    if (result.packs.some((p) => p.id === pack.id)) throw new Error('Invalid community pack');
    if (cover !== undefined) {
      if (!cover || typeof cover.sha256 !== 'string' || !HEX.test(cover.sha256) || !Number.isInteger(cover.bytes) || cover.bytes < 1 || cover.bytes > MAX_FILE) throw new Error('Invalid community pack cover');
      pack.cover = `${PREFIX}/packs/${id}-v${version}-${revision}/cover.jpg`;
      result.files.set(pack.cover, cover);
    }
    for (const item of items) packOf.set(item, pack);
    result.packs.push(pack);
    /* a pack of only kinds a later OpenFilm knows has nothing here, and is left out with its things (below) */
  }
  for (const entry of json.items) {
    const { id, version, revision, name, about, tags, by, durationMs, files, media, vars, grade, w, h, idle, slots } = entry ?? {};
    const kind = typeof id === 'string' && id.length < 100 ? ITEM_V1.exec(id)?.[1] : undefined;
    /* a kind added to the Community after this OpenFilm: skipped, so the rest of the catalog still shows */
    if (!kind && typeof id === 'string' && ANY_ITEM.test(id) && !seen.has(id)) { seen.add(id); continue; }
    /* a media file: footage, a picture or a recording, one file (a poster beside footage); a picture lasts nothing */
    const isMedia = kind === 'media';
    if (isMedia && !['video', 'image', 'audio'].includes(media)) throw new Error('Invalid community item');
    /* a text style is its variables, a filter its grade (neither lasts); a sticker its picture at its size */
    const timeless = kind === 'text' || kind === 'filter';
    if ((kind === 'text' && !textVars(vars)) || (kind === 'filter' && !gradeOk(grade)) ||
        (kind === 'sticker' && (![w, h].every((n) => Number.isInteger(n) && n >= 1 && n <= 1024) || (idle !== undefined && !STICKER_IDLE.includes(idle))))) throw new Error('Invalid community item');
    if (!kind || seen.has(id) || !Number.isSafeInteger(version) || version < 1 || !HEX.test(revision) ||
        typeof by !== 'string' || !/^[a-zA-Z0-9-]{1,39}$/.test(by) ||
        !name || !languages.every((lang) => typeof name[lang] === 'string' && name[lang].trim() && name[lang].length <= 60) ||
        typeof about !== 'string' || about.length > 300 ||
        !Array.isArray(tags) || tags.length > 12 || !tags.every((t) => typeof t === 'string' && /^[a-z0-9-]{1,40}$/.test(t)) ||
        !Number.isInteger(durationMs) || durationMs < ((isMedia && media === 'image') || timeless ? 0 : 1) || durationMs > 3_600_000 ||
        !files || typeof files !== 'object') throw new Error('Invalid community item');
    seen.add(id);
    const base = `${PREFIX}/${id}-v${version}-${revision}`;
    const audio = kind === 'sound' || kind === 'music';
    const basename = `community-${id.replace('/', '-')}`;
    const sound = [`${basename}.m4a`, `${basename}.mp3`].find((key) => Object.hasOwn(files, key));
    const mediaFile = isMedia ? MEDIA_EXT[/** @type {'video' | 'image' | 'audio'} */ (media)].map((ext) => `${basename}.${ext}`).find((key) => Object.hasOwn(files, key)) : undefined;
    /* a template: its group, poster and preview, and its locked pages and pictures under files/ */
    const parts = kind === 'template' && files && typeof files === 'object' ? Object.keys(files).filter((key) => /^files\/[a-z0-9][a-z0-9-]{0,30}\.(?:html|jpg)$/.test(key)) : [];
    if (kind === 'template' && (!Number.isInteger(slots) || slots < 0 || slots > 24 || parts.length > 29)) throw new Error('Invalid community item');
    const picture = kind === 'sticker' ? ['files/sticker.png', 'files/sticker.webp'].find((key) => Object.hasOwn(files, key)) : undefined;
    const expected = isMedia ? [mediaFile, ...(media === 'video' ? ['poster.jpg'] : [])]
      : audio ? [sound, `waves/${basename}.png`] : kind === 'text' ? [] : kind === 'filter' ? ['sample.jpg']
        : kind === 'sticker' ? ['saved.json', 'files/sticker.html', picture] : kind === 'template' ? ['saved.json', 'poster.jpg', 'preview.mp4', ...parts]
          : ['saved.json', 'files/overlay.html', 'poster.jpg', 'preview.mp4'];
    if (Object.keys(files).length !== expected.length) throw new Error('Invalid community files');
    for (const key of expected) {
      const file = key ? files[key] : null;
      const limit = isMedia && key === mediaFile ? MAX_MEDIA : MAX_FILE;
      if (!key || !file || typeof file.sha256 !== 'string' || !HEX.test(file.sha256) ||
          !Number.isInteger(file.bytes) || file.bytes < 1 || file.bytes > limit) throw new Error('Invalid community file');
      result.files.set(`${base}/${key}`, file);
    }
    if (kind === 'template') result.bundles.set(base, ['saved.json', ...parts].map((key) => `${base}/${key}`));
    else if (kind === 'sticker') result.bundles.set(base, ['saved.json', 'files/sticker.html', /** @type {string} */ (picture)].map((key) => `${base}/${key}`));
    else if (!audio && !timeless) result.bundles.set(base, ['saved.json', 'files/overlay.html'].map((key) => `${base}/${key}`));
    /* its pack, or one of its own when it is listed alone */
    let pack = packOf.get(id);
    if (pack && pack.by.toLowerCase() !== by.toLowerCase()) throw new Error('Invalid community pack');
    if (!pack) {
      pack = { id: `${by.toLowerCase()}/${id.replace('/', '-')}`, name, about, by, version, items: [], lone: true };
      if (result.packs.some((p) => p.id === pack?.id)) throw new Error('Invalid community pack');
      result.packs.push(pack);
    }
    const itemId = isMedia ? `${base}/${mediaFile}` : audio ? `${base}/${sound}` : base;
    pack.items.push(itemId);
    const groups = (result.groups[kind] ??= []);
    if (!groups.some((g) => g.id === pack.id)) groups.push({ id: pack.id, name: pack.name, by: pack.by });
    const common = { id: itemId, cid: id, cat: kind, group: pack.id, name, about, tags, by, durationMs };
    result.items.push(isMedia
      ? { ...common, kind: 'file', media, ...(media === 'video' ? { poster: `${base}/poster.jpg` } : {}) }
      /* OpenFilm's text component draws a text style; a filter's picture is shown with its grade; a sticker is a page */
      : kind === 'text' ? { ...common, kind: 'textstyle', vars, w: 1600, h: 260, fit: 0.2 }
      : kind === 'filter' ? { ...common, kind: 'look', grade, sample: `${base}/sample.jpg` }
      : kind === 'template' ? { ...common, kind: 'group', slots, poster: `${base}/poster.jpg` }
      : kind === 'sticker' ? { ...common, kind: 'page', src: 'sticker.html', w, h, fit: 0.32, poster: `${base}/${picture}`, ...(idle ? { idle } : {}) }
      : { id: itemId, cid: id, cat: kind, group: pack.id, kind: audio ? 'sound' : 'page',
        name, about, tags, by, durationMs, ...(!audio ? { src: 'overlay.html', ...(kind === 'transition' ? { place: /** @type {const} */ ('cut') } : {}) } : {}) });
  }
  /* a pack keeps only the things the catalog has (in its own order); one left with none is no pack */
  for (const pack of result.packs) {
    const listed = (json.packs ?? []).find((/** @type {any} */ p) => `${String(p?.by).toLowerCase()}/${p?.id}` === pack.id);
    if (listed) pack.items = listed.items.map((/** @type {string} */ x) => pack.items.find((it) => it.includes(`/${x}-v`))).filter(Boolean);
  }
  result.packs = result.packs.filter((p) => p.items.length);
  return restoreFootage(result);
}

const SLUG2 = /^[a-z0-9_]+(?:-[a-z0-9_]+)*$/;
const NAME2 = /^[a-zA-Z0-9_-]{1,39}$/;
const KEY2 = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const isObject = (/** @type {unknown} */ v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * One thing of a v2 shard, as the library reads it, into `result` (its files, its bundle, its group): its place, or
 * null when it is of a kind, licence or shape this OpenFilm does not know (skipped, the rest still read). What does not
 * hold at all throws.
 * @param {any} record @param {Pack} pack @param {Catalog} result @param {Set<string>} seen @returns {string | null}
 */
function decodeThing(record, pack, result, seen) {
  const { id, version, revision, name, about, tags, by, durationMs, files, license, source, credit, words } = record ?? {};
  const kind = typeof id === 'string' && id.length < 100 ? ITEM.exec(id)?.[1] : undefined;
  if (!kind) {
    if (typeof id === 'string' && ANY_ITEM.test(id)) return null;
    throw new Error('Invalid community item');
  }
  if (seen.has(id) || !Number.isSafeInteger(version) || version < 1 || !HEX.test(revision) || typeof by !== 'string' || by.toLowerCase() !== pack.by.toLowerCase() ||
      !name || !languages.every((lang) => typeof name[lang] === 'string' && name[lang].trim() && name[lang].length <= 60) ||
      typeof about !== 'string' || about.length > 300 || !Array.isArray(tags) || tags.length > 12 || !tags.every((t) => typeof t === 'string' && /^[a-z0-9-]{1,40}$/.test(t)) ||
      !Number.isInteger(durationMs) || durationMs < 0 || durationMs > 3_600_000 || !isObject(files) ||
      (credit !== undefined && (typeof credit !== 'string' || credit.length > 200))) throw new Error('Invalid community item');
  if (license !== undefined && !LICENSES.includes(license)) return null;
  seen.add(id);
  const media = kind === 'media';
  for (const [key, file] of Object.entries(files)) {
    const limit = media && key.startsWith('community-media-') ? MAX_MEDIA : MAX_FILE;
    if (!KEY2.test(key) || key.split('/').some((part) => part.startsWith('.')) || !isObject(file) || !HEX.test(file.sha256) || !Number.isInteger(file.bytes) || file.bytes < 1 || file.bytes > limit) throw new Error('Invalid community file');
  }
  const has = (/** @type {string} */ key) => Object.hasOwn(files, key);
  const base = `${PREFIX}/${id}-v${version}-${revision}`;
  const slug = id.slice(id.indexOf('/') + 1);
  const basename = `community-${kind}-${slug}`;
  const said = wordsOf(words);
  const common = { cid: id, cat: kind, group: pack.id, name, about, tags, by, durationMs, ...(license ? { license } : {}), ...(isObject(source) ? { source } : {}), ...(credit ? { credit } : {}), ...(said ? { words: said } : {}) };
  /** @type {Item | null} */
  let item = null;
  /** @type {string[] | null} */
  let bundle = null;
  if (kind === 'sound' || kind === 'music') {
    const sound = [`${basename}.m4a`, `${basename}.mp3`].find(has);
    if (!sound || !has(`waves/${basename}.png`)) return null;
    item = /** @type {Item} */ ({ ...common, id: `${base}/${sound}`, kind: 'sound', ...(has('cover.jpg') ? { cover: `${base}/cover.jpg` } : {}),
      ...(Number.isInteger(record.energy) ? { energy: record.energy } : {}), ...(typeof record.bpm === 'number' ? { bpm: record.bpm } : {}), ...(typeof record.loop === 'boolean' ? { loop: record.loop } : {}) });
  } else if (media) {
    const ext = MEDIA_EXT[/** @type {'video' | 'image' | 'audio'} */ (record.media)];
    const file = ext?.map((e) => `${basename}.${e}`).find(has);
    if (!file) return null;
    item = /** @type {Item} */ ({ ...common, id: `${base}/${file}`, kind: 'file', media: record.media, ...(record.media === 'video' && has('poster.jpg') ? { poster: `${base}/poster.jpg` } : {}) });
  } else if (kind === 'text' && record.vars !== undefined && record.slot !== undefined) {
    /* a text animation: the line of words' variables of its moment */
    if (!SLOTS.includes(record.slot) || !textVars(record.vars, 1000) || !Object.keys(record.vars).every((k) => k === `--${record.slot}` || k.startsWith(`--${record.slot}-`))) return null;
    item = /** @type {Item} */ ({ ...common, id: base, kind: 'textmotion', vars: record.vars, slot: record.slot, ...(has('poster.jpg') ? { poster: `${base}/poster.jpg` } : {}) });
  } else if (kind === 'transition' && typeof record.fade === 'string') {
    /* one of Studio's own fades, over a cut */
    if (!FADES.includes(record.fade)) return null;
    item = /** @type {Item} */ ({ ...common, id: base, kind: 'fade', fade: record.fade, place: 'cut', ...(has('poster.jpg') ? { poster: `${base}/poster.jpg` } : {}) });
  } else if (kind === 'animation') {
    /* a clip's animation: its keyframes of one moment */
    const slot = isObject(record.motion) ? Object.keys(record.motion) : [];
    if (slot.length !== 1 || !SLOTS.includes(slot[0]) || !isObject(record.motion[slot[0]])) return null;
    item = /** @type {Item} */ ({ ...common, id: base, kind: 'motion', motion: record.motion, slot: /** @type {'in' | 'loop' | 'out'} */ (slot[0]), ...(has('poster.jpg') ? { poster: `${base}/poster.jpg` } : {}) });
  } else if (kind === 'cover') {
    /* a cover's look: its page and what of it the person changes */
    const props = Array.isArray(record.props) ? record.props.filter((/** @type {any} */ p) => isObject(p) && typeof p.name === 'string' && (p.type === 'text' || p.type === 'var')) : [];
    if (typeof record.src !== 'string' || !/^[A-Za-z0-9._-]+\.html$/.test(record.src) || !has(`files/${record.src}`) || !has('poster.jpg') || !props.length) return null;
    bundle = Object.keys(files).filter((key) => key.startsWith('files/'));
    item = /** @type {Item} */ ({ ...common, id: base, kind: 'cover', src: record.src, props, layout: record.layout === 'design' ? 'design' : 'frame',
      suits: Array.isArray(record.suits) ? record.suits.filter((/** @type {unknown} */ x) => typeof x === 'string' && SLUG.test(x)).slice(0, 8) : [], poster: `${base}/poster.jpg` });
  } else if (kind === 'text' && record.vars !== undefined) {
    if (!textVars(record.vars, 1000)) return null;
    item = /** @type {Item} */ ({ ...common, id: base, kind: 'textstyle', vars: record.vars, w: Number.isInteger(record.w) ? record.w : 1600, h: Number.isInteger(record.h) ? record.h : 260,
      fit: typeof record.fit === 'number' ? record.fit : 0.2, ...(record.low === true ? { low: true } : {}) });
  } else if (kind === 'filter') {
    if (!gradeOk(record.grade) || !has('sample.jpg')) return null;
    item = /** @type {Item} */ ({ ...common, id: base, kind: 'look', grade: record.grade, sample: `${base}/sample.jpg` });
  } else if (kind === 'transition' && record.motion !== undefined) {
    if (!isObject(record.motion)) return null;
    item = /** @type {Item} */ ({ ...common, id: base, kind: 'motion', place: 'cut', motion: record.motion, ...(record.lap === true ? { lap: true } : {}), ...(has('poster.jpg') ? { poster: `${base}/poster.jpg` } : {}) });
  } else if (has('saved.json')) {
    /* a page (and what it loads, under files/), or a template's pages; one of before names no page: its overlay or its sticker */
    const src = typeof record.src === 'string' ? record.src : has('files/overlay.html') ? 'overlay.html' : has('files/sticker.html') ? 'sticker.html' : undefined;
    if (kind !== 'template' && (!src || !/^[A-Za-z0-9._-]+\.html$/.test(src) || !has(`files/${src}`))) return null;
    const poster = ['poster.jpg', 'poster.png', 'poster.webp', 'files/sticker.png', 'files/sticker.webp'].find(has);
    bundle = ['saved.json', ...Object.keys(files).filter((key) => key.startsWith('files/'))];
    const size = (/** @type {string} */ k) => (Number.isInteger(record[k]) && record[k] >= 1 && record[k] <= 4096 ? { [k]: record[k] } : {});
    item = /** @type {Item} */ ({ ...common, id: base, kind: kind === 'template' ? 'group' : 'page', ...(src && kind !== 'template' ? { src } : {}),
      ...size('w'), ...size('h'), ...(typeof record.fit === 'number' ? { fit: record.fit } : kind === 'sticker' ? { fit: 0.32 } : {}),
      ...(record.low === true ? { low: true } : {}), ...(record.still === true ? { still: true } : {}), ...(STICKER_IDLE.includes(record.idle) ? { idle: record.idle } : {}),
      ...(kind === 'transition' ? { place: /** @type {const} */ ('cut') } : {}), ...(kind === 'template' ? { slots: Number.isInteger(record.slots) ? record.slots : 0 } : {}),
      /* the music a template plays, by its name in the Community (its place found once every pack is read) */
      ...(kind === 'template' && Array.isArray(record.uses) && typeof record.uses[0] === 'string' ? { uses: record.uses.filter((/** @type {unknown} */ u) => typeof u === 'string' && ITEM.test(u)).slice(0, 8) } : {}),
      ...(poster ? { poster: `${base}/${poster}` } : {}) });
  }
  if (!item) return null;
  for (const [key, file] of Object.entries(files)) result.files.set(`${base}/${key}`, /** @type {Blob} */ ({ sha256: file.sha256, bytes: file.bytes }));
  if (bundle) result.bundles.set(base, bundle.map((key) => `${base}/${key}`));
  result.items.push(item);
  const groups = (result.groups[kind] ??= []);
  if (!groups.some((g) => g.id === pack.id)) groups.push({ id: pack.id, name: pack.name, by: pack.by });
  return item.id;
}

/**
 * The v2 catalog as the library reads it, its packs' things from their shards (`shardOf`: a shard's JSON by its
 * SHA-256, or null when it is not here: its pack waits). A pack of a licence this OpenFilm does not know is left out.
 * `gone`: packs of catalogs read before that this one no longer lists, read from their shards kept here, each
 * `retired` (the library shows one only to whom has it: library.mjs); one that does not read is left out.
 * @param {any} json @param {(sha: string) => any} shardOf @param {any[]} [gone]
 */
function decodeV2(json, shardOf, gone = []) {
  if (json?.version !== 2 || !Array.isArray(json.packs) || json.packs.length > 20_000) throw new Error('Invalid community catalog');
  const result = empty();
  result.version = 2;
  const seen = new Set();
  const ids = new Set();
  for (const entry of json.packs) {
    const pack = decodePack(entry, shardOf, result, seen, ids);
    if (pack?.items.length) result.packs.push(pack);
  }
  for (const entry of gone) {
    try {
      const pack = decodePack(entry, shardHere, result, seen, ids);
      if (pack?.items.length) result.packs.push({ ...pack, retired: true });
    } catch { /* a pack of before that does not read: left out */ }
  }
  result.starter = Array.isArray(json.starter) ? json.starter.filter((/** @type {unknown} */ s) => typeof s === 'string' && result.packs.some((p) => p.id === s && !p.retired)) : [];
  /* a template's music: the piece of music it names, by its place here (fetched with it, put in with it) */
  const byName = new Map(result.items.map((it) => [it.cid, it]));
  for (const item of result.items) {
    const tune = item.uses?.map((u) => byName.get(u)).find((it) => it?.cat === 'music');
    if (tune) item.music = tune.id;
  }
  return restoreFootage(result);
}

/**
 * One pack of a v2 catalog, its things read into `result`: the pack, or null when it is not read (a licence not
 * known, its shard not here). What does not hold throws.
 * @param {any} entry @param {(sha: string) => any} shardOf @param {Catalog} result @param {Set<string>} seen @param {Set<string>} ids
 * @returns {Pack | null}
 */
function decodePack(entry, shardOf, result, seen, ids) {
  const { id, by, name, about, license, version, revision, cover, lone, shard, words, at } = entry ?? {};
  if (typeof id !== 'string' || id.length > 100 || typeof by !== 'string' || !NAME2.test(by) || id.split('/')[0] !== by.toLowerCase() || !SLUG2.test(id.split('/')[1] ?? '') ||
      ids.has(id) || !Number.isSafeInteger(version) || version < 1 || !HEX.test(revision) || typeof about !== 'string' || about.length > 300 ||
      !name || !languages.every((lang) => typeof name[lang] === 'string' && name[lang].trim() && name[lang].length <= 60) ||
      !isObject(shard) || !HEX.test(shard.sha256) || !Number.isInteger(shard.bytes)) throw new Error('Invalid community pack');
  ids.add(id);
  if (license !== undefined && !LICENSES.includes(license)) return null;
  const body = shardOf(shard.sha256);
  if (!body) return null;
  if (body.version !== 2 || body.pack !== id || !Array.isArray(body.items)) throw new Error('Invalid community shard');
  const said = wordsOf(words);
  /* when it was first listed (a kind's newest first): an ISO date, else not said */
  const listed = typeof at === 'string' && at.length <= 40 && Number.isFinite(Date.parse(at)) ? { at } : {};
  const pack = /** @type {Pack} */ ({ id, name, about, by, version, items: [], ...(license ? { license } : {}), ...(lone === true ? { lone: true } : {}), ...(said ? { words: said } : {}), ...listed });
  if (isObject(cover) && HEX.test(cover.sha256) && Number.isInteger(cover.bytes) && cover.bytes <= MAX_FILE) {
    pack.cover = `${PREFIX}/packs/${id.split('/')[1]}-v${version}-${revision}/cover.jpg`;
    result.files.set(pack.cover, { sha256: cover.sha256, bytes: cover.bytes });
  }
  /** @type {Map<string, string>} */
  const placeOf = new Map();
  for (const record of body.items) {
    const place = decodeThing(record, pack, result, seen);
    if (place) { pack.items.push(place); placeOf.set(record.id, place); }
  }
  /* its parts (the side bar's second level), each the things of it here by their places; a part not read is left out */
  if (Array.isArray(body.sections) && body.sections.length <= 40) {
    /** @type {NonNullable<Pack['sections']>} */
    const sections = body.sections.flatMap((/** @type {any} */ sec) => {
      if (!isObject(sec) || typeof sec.id !== 'string' || !SLUG.test(sec.id) || sec.id.length > 40 || !Array.isArray(sec.items) || !isObject(sec.name) ||
          !languages.every((lang) => typeof sec.name[lang] === 'string' && sec.name[lang].trim() && sec.name[lang].length <= 60)) return [];
      const items = [...new Set(sec.items.map((/** @type {unknown} */ i) => placeOf.get(String(i))).filter((/** @type {string | undefined} */ i) => i !== undefined))];
      return items.length ? [{ id: sec.id, name: sec.name, items }] : [];
    });
    // A lone media folder still separates its files from those at the top of the pack.
    // For other items the pack itself is the only group left.
    if (sections.length === 1) {
      const places = new Set(sections[0].items);
      if ([...placeOf].some(([cid, place]) => cid.startsWith('media/') && places.has(place))) pack.sections = sections;
    } else if (sections.length > 1 && new Set(sections.map((sec) => sec.id)).size === sections.length) {
      pack.sections = sections;
    }
  }
  return pack;
}

export const communityCatalog = () => catalog;
/** Whether a catalog has come to this computer, now or before. */
export const communityHere = () => catalog.files.size > 0;
/** The catalog as read from its JSON (for the tests). */
export const decodeForTest = decode;
export const decodeV2ForTest = decodeV2;
export const isCommunity = (/** @type {string} */ rel) => rel.startsWith('community/');

/** Where the v2 catalog read last and its shards are kept (`root`: the cache). @param {string} root */
const v2Dir = (root) => join(root, 'community', 'v2');

/** A shard of the v2 catalog on this computer, checked, or null. @param {string} sha @param {number} [bytes] */
function shardHere(sha, bytes) {
  const root = cacheRoot();
  if (!root) return null;
  try {
    const data = readFileSync(join(v2Dir(root), 'shards', `${sha}.json`));
    if ((bytes === undefined || data.length === bytes) && sha256(data) === sha) return JSON.parse(data.toString('utf8'));
  } catch { /* not here */ }
  return null;
}

/** A file kept whole or not at all. @param {string} at @param {Buffer | string} data */
function keep(at, data) {
  try {
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(`${at}.part-${process.pid}`, data);
    renameSync(`${at}.part-${process.pid}`, at);
  } catch { /* the next refresh keeps it */ }
}

/**
 * Every pack the catalogs read here listed, by its id: its entry as last listed (`community/v2/seen.json` in the cache).
 * A pack the Community no longer lists is read from it, retired, while its shard is kept here.
 * @returns {Record<string, any>}
 */
function packsSeen() {
  const root = cacheRoot();
  if (!root) return {};
  try {
    const json = JSON.parse(readFileSync(join(v2Dir(root), 'seen.json'), 'utf8'));
    return isObject(json?.packs) ? json.packs : {};
  } catch { return {}; }
}

/** The packs seen before that `json` (a v2 catalog) does not list, and those it does kept as seen. @param {any} json @param {boolean} [store] */
function goneFrom(json, store = false) {
  const listed = new Set((Array.isArray(json?.packs) ? json.packs : []).map((/** @type {any} */ p) => p?.id));
  const seen = packsSeen();
  const gone = Object.entries(seen).filter(([id]) => !listed.has(id)).map(([, entry]) => entry);
  if (store && cacheRoot()) {
    for (const entry of Array.isArray(json?.packs) ? json.packs : []) if (typeof entry?.id === 'string') seen[entry.id] = entry;
    keep(join(v2Dir(cacheRoot()), 'seen.json'), `${JSON.stringify({ version: 1, packs: seen })}\n`);
  }
  return gone;
}

/** The v2 catalog from the Community, its shards fetched as needed: true when it was read, false when there is none. */
async function readV2Live() {
  const stall = stalling(TIMEOUT);
  let bytes;
  try {
    const res = await libraryFetch(`${endpointV2()}/catalog.json`, { signal: stall.signal, cache: 'no-store' });
    if (res.status === 404) { await res.body?.cancel().catch(() => {}); return false; }
    bytes = await bounded(res, MAX_CATALOG, stall.poke);
  } finally { stall.stop(); }
  const digest = sha256(bytes);
  if (digest === last) return true;
  const json = JSON.parse(bytes.toString('utf8'));
  /** @type {Map<string, any>} */
  const shards = new Map();
  /** @type {{ sha256: string, bytes: number }[]} */
  const wanted = (Array.isArray(json?.packs) ? json.packs : []).map((/** @type {any} */ p) => p?.shard).filter((/** @type {any} */ s) => isObject(s) && HEX.test(s.sha256));
  /* side by side on the one connection, not in waves that each wait for their slowest: a new computer reads them all
     before it can show anything of the library (35 of them, 10 MB: 6 to 10 s in waves of eight, 1.3 to 3 s so). The
     reading is given up on when nothing comes for any of them; one that is not whole ends it once the others are kept,
     so the next reading has less to fetch */
  const queue = [...wanted];
  const reading = stalling(STALL_MS);
  const one = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const here = shardHere(s.sha256, s.bytes);
      if (here) { shards.set(s.sha256, here); continue; }
      // eslint-disable-next-line no-await-in-loop
      const got = await libraryFetch(`${endpointV2()}/shards/${s.sha256}.json`, { signal: reading.signal });
      // eslint-disable-next-line no-await-in-loop
      const data = await bounded(got, Math.min(s.bytes, MAX_SHARD), reading.poke);
      if (data.length !== s.bytes || sha256(data) !== s.sha256) throw new Error('Community shard checksum mismatch');
      if (cacheRoot()) keep(join(v2Dir(cacheRoot()), 'shards', `${s.sha256}.json`), data);
      shards.set(s.sha256, JSON.parse(data.toString('utf8')));
    }
  };
  const ended = await Promise.allSettled(Array.from({ length: Math.min(SHARDS_AT_ONCE, wanted.length) }, one));
  reading.stop();
  for (const end of ended) if (end.status === 'rejected') throw end.reason;
  catalog = decodeV2(json, (sha) => shards.get(sha) ?? null, goneFrom(json, true));
  last = digest;
  if (cacheRoot()) keep(join(v2Dir(cacheRoot()), 'catalog.json'), bytes);
  return true;
}

/** The v2 catalog this computer kept from the last time: true when there is one. */
function readV2Kept() {
  const root = cacheRoot();
  if (!root) return false;
  try {
    const bytes = readFileSync(join(v2Dir(root), 'catalog.json'));
    const digest = sha256(bytes);
    if (digest !== last) { const json = JSON.parse(bytes.toString('utf8')); catalog = decodeV2(json, (sha) => shardHere(sha), goneFrom(json)); }
    last = digest;
    return true;
  } catch { /* none here, or not whole */ }
  return false;
}

/** The v1 catalog, as an OpenFilm of before reads it. */
async function readV1Live() {
  const stall = stalling(TIMEOUT);
  let bytes;
  try {
    const res = await libraryFetch(`${endpoint()}/catalog.json`, { signal: stall.signal, cache: 'no-store' });
    bytes = await bounded(res, MAX_CATALOG, stall.poke);
  } finally { stall.stop(); }
  const digest = sha256(bytes);
  if (digest !== last) {
    catalog = decode(JSON.parse(bytes.toString('utf8')));
    last = digest;
    /* kept, as v2's is: the next start (or a network that does not answer) has it at once */
    if (cacheRoot()) keep(join(v1Dir(cacheRoot()), 'catalog.json'), bytes);
  }
}

const v1Dir = (/** @type {string} */ root) => join(root, 'community', 'v1');
/** The v1 catalog kept from the last time it was read: true when there was one. */
function readV1Kept() {
  if (!cacheRoot()) return false;
  try {
    const bytes = readFileSync(join(v1Dir(cacheRoot()), 'catalog.json'));
    const digest = sha256(bytes);
    if (digest !== last) catalog = decode(JSON.parse(bytes.toString('utf8')));
    last = digest;
    return true;
  } catch { return false; }
}

/**
 * The catalog read again, at most once a minute (sooner while there is none at all): v2 from the Community; without it there, the v2 this computer has
 * (kept, or come with OpenFilm); without that, v1. A failed refresh leaves the previously verified catalog as it is.
 * @param {boolean} [force] An explicit refresh waits for a live reading, sharing one already in progress.
 * @returns {Promise<boolean>} True when this call waited for a successful live reading, even when nothing changed.
 */
export function refreshCommunity(force = false) {
  if (process.env.NODE_TEST_CONTEXT && !process.env.OPENFILM_COMMUNITY_LIBRARY_URL) return Promise.resolve(false);
  /* read again behind a kept one (the first reading): nobody waits for the network for what is here already */
  if (refreshing) return keptFirst && !force ? Promise.resolve(false) : refreshing;
  if (!force && Date.now() - checked < (communityHere() ? REFRESH : REFRESH_NONE)) return Promise.resolve(false);
  /* nothing read yet: what this computer kept from the last time, at once (the network read behind it); so the packs
     are there from the start and never gone while a slow network answers or does not */
  const first = !catalog.files.size && !checked && (readV2Kept() || readV1Kept());
  keptFirst = first;
  refreshing = (async () => {
    try {
      let live = false;
      try { live = await readV2Live(); } catch { live = false; }
      if (live) return true;
      if (catalog.version === 2 || readV2Kept()) return false;
      await readV1Live();
      return true;
    } catch { return false; /* offline: what was read before stays */ }
    finally { checked = Date.now(); refreshing = null; keptFirst = false; }
  })();
  return first && !force ? Promise.resolve(false) : refreshing;
}

/** The reading under way, if any, done (a kept catalog is read at once and the network behind it: for the tests). */
export const communityRead = () => refreshing ?? Promise.resolve();

/**
 * The catalog for what is asked for now (a picture, a sound, the library as a page opens): what was read before, read
 * again behind it, so a slow or absent network never holds up what is already here (a minute after the last reading
 * every request would wait for the next one); waited for only when nothing was read yet.
 */
export function catalogNow() {
  const reading = refreshCommunity();
  return catalog.files.size || checked ? Promise.resolve() : reading;
}

/** A file's sha256, worked out once for it as it is (its size and time): a picture or a film asked for again is not
    read whole again. @type {Map<string, string>} */
const hashed = new Map();
/** @param {string} path */
function hashOf(path) {
  const stat = statSync(path);
  const key = `${path}\0${stat.size}\0${stat.mtimeMs}`;
  let sum = hashed.get(key);
  if (!sum) {
    sum = sha256(readFileSync(path));
    if (hashed.size > 4000) hashed.clear();
    hashed.set(key, sum);
  }
  return sum;
}

/** Where a place of the catalog's is on this computer: under one folder, or as told. @typedef {string | ((rel: string) => string)} Root */
/** @param {Root} root @param {string} rel */
const placed = (root, rel) => (typeof root === 'string' ? join(root, rel) : root(rel));

/** @param {Root} root @param {string} rel */
function ready(root, rel) {
  const file = catalog.files.get(rel);
  if (!root || !file) return false;
  const path = placed(root, rel);
  return existsSync(path) && statSync(path).isFile() && statSync(path).size === file.bytes;
}

/** @param {Root} root @param {string} rel */
export function communityReady(root, rel) {
  const files = catalog.bundles.get(rel) ?? [rel];
  return files.every((file) => ready(root, file));
}

/**
 * A file being fetched: one fetch for all who want it. `got`: what has come of it so far; `more`: told each further part
 * of it, and null at its end; `begun`: whether it comes at all; `whole`: its place here, kept once checked.
 * @typedef {{ got: Uint8Array[], more: Set<(part: Uint8Array | null) => void>, begun: Promise<boolean>, whole: Promise<string> }} Fetching
 */
/** @type {Map<string, Fetching>} */
const loading = new Map();

/** The catalog's file `key` fetched into `root`: the fetch there is, or one begun now. @param {Root} root @param {string} key @returns {Fetching} */
function fetching(root, key) {
  const target = placed(root, key);
  const now = loading.get(target);
  if (now) return now;
  const file = /** @type {Blob} */ (catalog.files.get(key));
  /** @type {(comes: boolean) => void} */
  let begin = () => {};
  /** @type {Fetching['begun']} */
  const begun = new Promise((resolve) => { begin = resolve; });
  /** @type {Fetching['got']} */
  const got = [];
  /** @type {Fetching['more']} */
  const more = new Set();
  const whole = (async () => {
    const stall = stalling(STALL_MS);
    let bytes;
    try {
      const response = await libraryFetch(`${endpoint()}/blobs/${file.sha256}`, { signal: stall.signal });
      bytes = await bounded(response, file.bytes, (part) => {
        stall.poke();
        got.push(part);
        begin(true);
        for (const tell of more) tell(part);
      });
    } finally { stall.stop(); }
    if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) throw new Error('Community file checksum mismatch');
    /* where it goes now: the person's Assets may have moved while it came */
    const place = placed(root, key);
    await mkdir(dirname(place), { recursive: true });
    const temp = `${place}.part-${randomUUID()}`;
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, place);
    } finally { await rm(temp, { force: true }); }
    return place;
  })().finally(() => { loading.delete(target); begin(false); for (const tell of more) tell(null); });
  whole.catch(() => {});
  const it = { got, more, begun, whole };
  loading.set(target, it);
  return it;
}

/**
 * A sound or a piece of music of the Community that is not here yet, as it comes: how long it is and what has come of
 * it. Null when it is here already, not the catalog's, or not reachable: it is had the usual way.
 * @param {Root} root @param {string} rel @returns {Promise<(Fetching & { bytes: number, type: string }) | null>}
 */
export async function comingCommunity(root, rel) {
  await catalogNow();
  const file = catalog.files.get(rel);
  if (!file || !/\.(m4a|mp3)$/.test(rel) || ready(root, rel)) return null;
  const it = fetching(root, rel);
  return await it.begun ? { ...it, bytes: file.bytes, type: rel.endsWith('.mp3') ? 'audio/mpeg' : 'audio/mp4' } : null;
}

/**
 * A sound or a piece of music of the Community heard before it is here: its bytes passed on to `res` as they arrive, so
 * it plays at once, then kept and checked once whole, as fetchCommunity keeps it. False, with nothing sent, when it is
 * here already, not the catalog's, or not reachable: the caller serves it the usual way.
 * @param {Root} root @param {string} rel @param {import('node:http').ServerResponse} res
 */
export async function streamCommunity(root, rel, res) {
  const it = await comingCommunity(root, rel);
  if (!it) return false;
  res.writeHead(200, { 'content-type': it.type, 'content-length': it.bytes, 'cache-control': 'no-store' });
  /* the listener may go (another sound picked): the file is still kept for the next time */
  let sent = 0;
  const tell = (/** @type {Uint8Array | null} */ part) => {
    if (part) { sent += part.byteLength; if (!res.destroyed) res.write(part); return; }
    it.more.delete(tell);
    if (sent === it.bytes) res.end(); else res.destroy();
  };
  for (const part of it.got) tell(part);
  it.more.add(tell);
  /* all of it had come already */
  if (sent === it.bytes) tell(null);
  return true;
}

/**
 * Only approved paths are served, even if a withdrawn asset is still cached. Its files are kept in `root`, fetched when
 * not there, each checked.
 * @param {Root} root @param {string} rel
 */
export async function fetchCommunity(root, rel) {
  await catalogNow();
  const files = catalog.bundles.get(rel) ?? [rel];
  if (!files.every((key) => catalog.files.has(key))) return null;
  /* a bundle's files side by side, a few at a time: on one connection they come together */
  const queue = [...files];
  const one = async () => {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      const file = /** @type {Blob} */ (catalog.files.get(key));
      if (ready(root, key) && hashOf(placed(root, key)) === file.sha256) continue;
      // eslint-disable-next-line no-await-in-loop
      await fetching(root, key).whole;
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(6, files.length) }, one));
    return placed(root, rel);
  } catch { return null; }
}

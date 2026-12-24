// @ts-check
/**
 * What is behind a link pasted into the Library, and keeping it: the pictures of a page, a file, or a video, of which
 * its cover is kept, with where it is and how long it lasts (../../src/page-finds.mjs says what of a page there is to
 * keep). The page is read from this computer and nothing in it is run; one that only its scripts draw is looked at by
 * the app (host.ts `web`), and what it saw is kept from here too.
 *
 *   POST /api/saved/web/look      { address }  →  Finds, a file (`FoundFile`), or { failed } with a word for why
 *   GET  /api/saved/web/picture   ?at=&page=   a picture of a page, for a site that shows its pictures only on its own pages
 *   POST /api/saved/web/take      { kind, url, or?, name, page, site?, by?, length?, into }  →  { path }
 *   PUT  /api/saved/web/take      the same in the address, the picture itself sent; `kind=shot`: it was taken of the page
 *   POST /api/saved/web/page      { addresses }  →  { liked, loose, folders, had }: the folders it can go to, and which
 *                                 of these are in the library already, for one that shows the page itself
 */
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { basename, extname, join } from 'node:path';
import { findsOf, plainAddress, videoAddress } from '../../src/page-finds.mjs';
import { clipKind } from '../../src/media-kind.mjs';
import { FIRST_FOLDERS } from '../../src/i18n/page-keep.mjs';
import { libraryKnown, noteSource } from './asset-library.mjs';
import { siteAddress, tagsOf } from './brand-site.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { importLibraryFile } from './library-files.mjs';
import { markSource } from './library-liked.mjs';
import { readShelf } from './library-places.mjs';
import { askPublic, publicFile, wholeOf } from './providers/web.mjs';
import { LIBRARY, libraryPath, libraryRel } from './saved.mjs';
import { readable } from './files.mjs';

/** @typedef {import('../../src/page-finds.mjs').PageSeen} PageSeen @typedef {import('../../src/page-finds.mjs').Finds} Finds */
/** @typedef {{ url: string, name: string, size?: number, media: 'picture' | 'video' | 'sound' | 'other' }} FoundFile */

const LOOK_MS = 20_000;
/** A picture is no larger than this, nor are all but films and recordings, which are written as they come. */
const PICTURE_MAX = 80 << 20;
const FILE_MAX = 8 * 2 ** 30;
const PICTURES = 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5';

/* ── a page by its HTML alone ── */

const LAZY = ['data-original', 'data-src', 'data-lazy-src', 'data-actualsrc', 'data-original-src', 'data-lazy', 'data-echo', 'data-full', 'data-large-file', 'data-zoom-image'];
const SAYS = /^(?:og:|twitter:|video:|article:author$|author$|name$|image$|thumbnailurl$|duration$)/;
/** The same of a page as `pageAsSeen` says of one that is open. @param {string} html @param {string} url @returns {PageSeen} */
export function pageAsWritten(html, url) {
  /** @type {PageSeen} */
  const seen = { url, title: '', meta: {}, data: [], pictures: [], videos: [] };
  /** @type {string | undefined} */ let link;
  /** @type {string[]} */ let sources = [];
  /** @type {PageSeen['videos'][number] | undefined} */ let video;
  for (const { name, closing, attrs, inside } of tagsOf(html)) {
    if (name === 'a') link = closing ? undefined : attrs.href;
    else if (name === 'picture') sources = [];
    else if (name === 'video' && closing) video = undefined;
    else if (closing || seen.pictures.length >= 3000) continue;
    else if (name === 'title') seen.title ||= inside.replace(/\s+/g, ' ').trim().slice(0, 300);
    else if (name === 'base' && attrs.href) { try { seen.base ??= new URL(attrs.href, url).href; } catch { /* no address: the page's own is it */ } }
    else if (name === 'meta') { const key = (attrs.property || attrs.name || attrs.itemprop || '').toLowerCase(); if (attrs.content && SAYS.test(key)) seen.meta[key] ??= attrs.content.replace(/\s+/g, ' ').trim().slice(0, 2000); }
    else if (name === 'script') { if (/ld\+json/i.test(attrs.type ?? '') && seen.data.length < 12) seen.data.push(inside.slice(0, 200_000)); }
    else if (name === 'source') { if (video) video.at ??= attrs.src; else if (attrs.srcset || attrs['data-srcset']) sources.push(attrs.srcset || attrs['data-srcset']); }
    else if (name === 'video') { video = { ...(attrs.src ? { at: attrs.src } : {}), ...(attrs.poster ? { poster: attrs.poster } : {}), box: Number(attrs.width) || 640 }; seen.videos.push(video); }
    else if (name === 'img') {
      const later = LAZY.map((key) => attrs[key]).find((at) => at && /^(?:https?:)?\/|\.(?:jpe?g|png|webp|avif|gif)\b/i.test(at));
      const at = later || attrs.src;
      const set = [attrs.srcset || attrs['data-srcset'] || '', ...sources].filter(Boolean).join(', ').slice(0, 8000);
      const [w, h] = [Number(attrs.width) || 0, Number(attrs.height) || 0];
      const named = (attrs.alt || attrs.title || '').replace(/\s+/g, ' ').trim().slice(0, 160);
      /* the size written for it is the one it is shown at: a small one is small, a large one may be larger */
      if (at && !at.startsWith('data:')) seen.pictures.push({ at, ...(set ? { set } : {}), ...(w && h && Math.min(w, h) < 120 ? { w, h } : {}), ...(w ? { box: w } : {}), ...(named ? { name: named } : {}), ...(link ? { link } : {}) });
      sources = [];
    }
  }
  return seen;
}

/* ── looking ── */

/**
 * Sites that say of a video of theirs, to whoever asks, what it is called, whose it is and where its cover is
 * (oembed.com). Their pages often say none of it to one that runs no scripts.
 */
const TELLING = /** @type {readonly (readonly [host: RegExp, at: string])[]} */ ([
  [/(?:^|\.)(?:youtube\.com|youtu\.be)$/, 'https://www.youtube.com/oembed?format=json&url='], [/(?:^|\.)vimeo\.com$/, 'https://vimeo.com/api/oembed.json?url='],
  [/(?:^|\.)tiktok\.com$/, 'https://www.tiktok.com/oembed?url='], [/(?:^|\.)dailymotion\.com$/, 'https://www.dailymotion.com/services/oembed?format=json&url='],
]);
/** @param {string} url @param {AbortSignal} signal @returns {Promise<Partial<import('../../src/page-finds.mjs').FoundVideo> & { site?: string } | null>} */
async function toldOf(url, signal) {
  const at = videoAddress(url) ? TELLING.find(([host]) => host.test(new URL(url).hostname))?.[1] : undefined;
  if (!at) return null;
  const said = await publicFile(at + encodeURIComponent(url), { signal, accept: 'application/json' }).then((file) => JSON.parse(file.text()), () => null);
  const words = (/** @type {unknown} */ v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 160) : '');
  if (!said || !words(said.title)) return null;
  return { title: words(said.title), ...(/^https:/.test(said.thumbnail_url) ? { cover: said.thumbnail_url } : {}), ...(Number(said.duration) > 0 ? { length: Math.round(Number(said.duration) * 1000) } : {}), ...(words(said.author_name) ? { by: words(said.author_name) } : {}),
    ...(words(said.provider_name) ? { site: words(said.provider_name) } : {}) };
}

/** What a file is called: as its site hands it over, else by the end of its address. @param {string} url @param {Response} res */
function calledBy(url, res) {
  const said = /filename\*=(?:utf-8|gbk)?''([^;]+)|filename="?([^";]+)"?/i.exec(res.headers.get('content-disposition') ?? '');
  const last = said?.[1] ?? said?.[2] ?? new URL(url).pathname.split('/').pop() ?? '';
  try { return basename(decodeURIComponent(last).replace(/[\\/]/g, ' ')).trim(); } catch { return basename(last).trim(); }
}
/** The endings of the kinds of file a page may be, for one whose address says none. */
const ENDS = /** @type {Readonly<Record<string, string>>} */ ({
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/avif': '.avif', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/bmp': '.bmp', 'image/heic': '.heic', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm',
  'video/x-m4v': '.m4v', 'video/x-matroska': '.mkv', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/aac': '.aac', 'audio/ogg': '.ogg', 'audio/flac': '.flac', 'application/pdf': '.pdf',
});
const MEDIA = /** @type {const} */ ({ still: 'picture', video: 'video', sound: 'sound', page: 'other' });

/** The file at an address, when it is one and no page. @param {string} url @param {string} type @param {Response} res @returns {FoundFile | null} */
function fileAt(url, type, res) {
  const mime = type.split(';')[0].trim().toLowerCase();
  const handed = /attachment/i.test(res.headers.get('content-disposition') ?? '');
  /* a list of pieces a player puts together is no file to keep */
  if (/mpegurl|dash\+xml/.test(mime) || (!handed && (!mime || /^text\/|json|xml(?!.*svg)/.test(mime)) && mime !== 'image/svg+xml')) return null;
  const called = calledBy(url, res);
  const end = ENDS[mime];
  const name = extname(called) && (clipKind(called) || !end) ? called : `${called.replace(/\.\w{1,5}$/, '') || 'file'}${end ?? extname(called)}`;
  const kind = clipKind(name);
  const size = Number(res.headers.get('content-length'));
  return { url, name, ...(size > 0 ? { size } : {}), media: kind ? MEDIA[kind] : 'other' };
}

/** A reason in a word the page has a sentence for. @param {unknown} error */
const wordFor = (error) => {
  const said = String(/** @type {Error} */ (error)?.message ?? error);
  return /only public|only http/.test(said) ? 'private' : /could not be (?:found|reached)/.test(said) ? 'unreached' : /answered 40[134]|answered 410/.test(said) ? (/404|410/.test(said) ? 'gone' : 'closed') : /answered/.test(said) ? 'closed' : 'unread';
};

/**
 * What is behind an address, as one types or copies it.
 * @param {string} typed @param {AbortSignal} [stop] @returns {Promise<{ finds: Finds } | { file: FoundFile } | { failed: string, address?: string }>}
 */
export async function lookAt(typed, stop) {
  const address = siteAddress(typed);
  if (!address) return { failed: 'unread' };
  const signal = AbortSignal.any([AbortSignal.timeout(LOOK_MS), ...(stop ? [stop] : [])]);
  /** @type {Finds | undefined} */ let finds;
  /** @type {unknown} */ let failed;
  let at = address;
  const telling = toldOf(address, signal);
  try {
    const { url, type, res } = await askPublic(address, { signal, accept: 'text/html,application/xhtml+xml,image/*,video/*,audio/*;q=0.9,*/*;q=0.8' });
    at = url;
    const file = fileAt(url, type, res);
    if (file) { await res.body?.cancel(); return { file }; }
    if (type && !/html|xml/i.test(type)) { await res.body?.cancel(); return { failed: 'unread', address: at }; }
    finds = findsOf(pageAsWritten((await wholeOf(res, type)).text(), url));
  } catch (e) {
    if (stop?.aborted) throw e;
    failed = e;
  }
  /* a short link says where the video is only once it was followed */
  const told = await telling ?? (at !== address ? await toldOf(at, signal) : null);
  if (told?.title) {
    const { site, ...video } = told;
    const page = finds ?? { url: plainAddress(at), title: '', site: site ?? new URL(at).hostname.replace(/^www\./, ''), pictures: [] };
    /* what the site says to whoever asks comes before what its page said to one that runs nothing: often only its own name */
    finds = { ...page, title: told.title, ...(video.by ? { by: video.by } : {}), pictures: [], video: { ...page.video, ...video, title: told.title, ...(page.video?.cover ? { cover: page.video.cover, orCover: page.video.orCover ?? video.cover } : {}) } };
  }
  if (!finds) return { failed: wordFor(failed), address: at };
  return { finds };
}

/* ── keeping ── */

/** What a picture's bytes are, for one whose address and site say something else. @param {Buffer} bytes */
function endOf(bytes) {
  if (bytes.length < 16) return null;
  if (bytes.readUInt32BE(0) === 0x89504e47) return '.png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return '.jpg';
  const [first, brand] = [bytes.toString('latin1', 0, 4), bytes.toString('latin1', 8, 12)];
  if (first === 'RIFF' && brand === 'WEBP') return '.webp';
  if (first === 'GIF8') return '.gif';
  if (bytes.toString('latin1', 4, 8) === 'ftyp') return /avi[fs]/.test(brand) ? '.avif' : /hei[cxfs]|mif1|msf1/.test(brand) ? '.heic' : null;
  return first.startsWith('BM') ? '.bmp' : null;
}

/** A name every disk takes, short. @param {string} said */
export const nameFor = (said) => {
  const name = said.normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  return [...name].slice(0, 70).join('').replace(/[. ]+$/, '');
};

/** The picture at an address, or at the other one given for it. @param {{ url: string, or?: string, page?: string }} at @param {AbortSignal} signal */
async function pictureAt({ url, or, page }, signal) {
  /** @type {unknown} */ let why;
  for (const one of [url, or]) {
    if (!one) continue;
    try {
      const { bytes } = await publicFile(one, { signal, accept: PICTURES, most: PICTURE_MAX, ...(page ? { page } : {}) });
      const end = endOf(bytes);
      if (end) return { bytes, end, at: one };
      why = new Error('it is not a picture.');
    } catch (e) { if (signal.aborted) throw e; why = e; }
  }
  throw why;
}

/**
 * One of them kept in a folder of the library, with where it is from: beside the file, as a browser writes it, and in
 * the library's own record.
 * @param {string} lib @param {string} into @param {{ kind: 'picture' | 'video' | 'file' | 'shot', url: string, or?: string, name: string, page?: string, site?: string, by?: string, length?: number }} one
 * @param {{ signal: AbortSignal, bytes?: Buffer }} o  `bytes`: it was got already, by the app
 */
export async function takeFromWeb(lib, into, { kind, url, or, name, page, site = '', by = '', length }, { signal, bytes }) {
  const called = nameFor(name) || nameFor(site) || 'web';
  /** @type {string} */ let landed;
  let file = url;
  if (kind === 'shot' && !bytes) throw new HttpError(400, 'A picture of a page is sent with it.');
  if (kind === 'file') {
    const { type, res, url: at } = await askPublic(url, { signal, accept: '*/*', ...(page ? { page } : {}) });
    const is = fileAt(at, type, res);
    if (!is || Number(res.headers.get('content-length')) > FILE_MAX) { await res.body?.cancel(); throw new HttpError(502, 'There is no file to keep there.'); }
    const body = Readable.fromWeb(/** @type {any} */ (res.body));
    /* cut before anything reads it: the import fails with it then, and not all of Studio */
    body.on('error', () => {});
    landed = await importLibraryFile(lib, join(into, extname(called) ? called : `${called}${extname(is.name)}`), body);
  } else {
    const got = bytes ? { bytes, end: endOf(bytes), at: url } : await pictureAt({ url, ...(or ? { or } : {}), ...(page ? { page } : {}) }, signal);
    if (!got.end) throw new HttpError(502, 'it is not a picture.');
    file = got.at;
    landed = await importLibraryFile(lib, join(into, `${called}${got.end}`), Readable.from([got.bytes]));
  }
  const path = libraryPath(landed);
  await markSource(readable(lib, landed), { file: kind === 'shot' ? page ?? url : file, page: page ?? '' }).catch(() => {});
  await noteSource(path, { credit: by, ...(page ? { page } : {}), ...(site ? { by: site } : {}), ...(kind === 'shot' ? { shot: true } : { file: url }), ...(kind === 'video' ? { video: Math.max(0, Math.round(length ?? 0)) } : {}) });
  return path;
}

/* ── where it can go, and what is there already ── */

/** What is kept to look at and learn from (studio/ui lib/library-kept LIKED). */
const LIKED = `${LIBRARY}/OpenFilm Inspiration`;
/** How deep the folders are listed, and how many of them. */
const DEEPEST = 4, MOST_FOLDERS = 400;
const sorted = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/**
 * The folders something of the web can be put in, as the Library shows them: what is kept to look at first (`liked`),
 * what lies in no folder yet (`loose`), then the person's own in their order, each with those in it. One whose disk is
 * away is left out. `had`: of these addresses those that are kept already, with where.
 * @param {string} lib @param {string[]} addresses @returns {Promise<{ liked: string, loose: string | null, folders: { path: string, name: string, deep: number }[], had: Record<string, string> }>}
 */
export async function forPage(lib, addresses) {
  const { folders: all, links, items } = await libraryKnown();
  /** @type {Map<string, string[]>} */
  const inside = new Map();
  for (const one of all) if (!/\/(?:\.|OpenFilm (?:Inspiration|Brands|Packs)$)/.test(one) && !links[one]?.missing) { const above = one.slice(0, one.lastIndexOf('/')); inside.set(above, [...(inside.get(above) ?? []), one]); }
  const within = (/** @type {string} */ path) => inside.get(path) ?? [];
  const nameOf = (/** @type {string} */ path) => path.slice(path.lastIndexOf('/') + 1);
  const shelf = readShelf() ?? [];
  const place = (/** @type {string} */ path) => { const at = shelf.indexOf(path); return at < 0 ? shelf.length : at; };
  const top = within(LIBRARY).sort((a, b) => place(a) - place(b) || sorted.compare(nameOf(a), nameOf(b)));
  const loose = top.find((path) => !links[path] && FIRST_FOLDERS.includes(nameOf(path))) ?? null;
  /** @type {{ path: string, name: string, deep: number }[]} */
  const folders = [];
  const walk = (/** @type {string[]} */ paths, /** @type {number} */ deep) => {
    for (const path of paths) {
      if (path === loose || folders.length >= MOST_FOLDERS) continue;
      folders.push({ path, name: nameOf(path), deep });
      if (deep + 1 < DEEPEST) walk(within(path).sort((a, b) => sorted.compare(nameOf(a), nameOf(b))), deep + 1);
    }
  };
  walk([...top, ...(loose ? within(loose).sort((a, b) => sorted.compare(nameOf(a), nameOf(b))) : [])], 0);
  const asked = new Set(addresses);
  /** @type {{ at: string, path: string }[]} */
  const noted = [];
  if (asked.size) for (const { path, from } of Object.values(items)) {
    const at = from && !from.shot ? (from.video === undefined && from.file) || from.page : '';
    if (at && asked.has(at)) noted.push({ at, path });
  }
  /* on record, and there; kept more than once, it is where it was put last */
  const there = await Promise.all(noted.map(async (one) => ({ ...one, since: (await stat(readable(lib, libraryRel(one.path))).catch(() => null))?.birthtimeMs })));
  /** @type {Record<string, string>} */
  const had = {};
  for (const { at, path, since } of there.sort((a, b) => Number(b.since ?? 0) - Number(a.since ?? 0))) if (since !== undefined) had[at] ??= path;
  return { liked: LIKED, loose, folders, had };
}

/* ── its routes ── */

const words = (/** @type {unknown} */ v, most = 300) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');
const address = (/** @type {unknown} */ v) => { try { const url = new URL(String(v)); return /^https?:$/.test(url.protocol) && url.href.length <= 8000 ? url.href : undefined; } catch { return undefined; } };
/** A picture the app got itself comes as the request's body, what is said of it in the address. @param {import('./http.mjs').Req} req */
async function sent(req) {
  const parts = [];
  let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > PICTURE_MAX) throw new HttpError(413, 'The picture is too large.'); parts.push(chunk); }
  return Buffer.concat(parts);
}

/**
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} what after /api/saved/web/ @param {URL} url
 * @param {{ lib: string, landed: (paths: string[]) => Promise<unknown> }} with_
 */
export async function webRoute(req, res, what, url, { lib, landed }) {
  /* the page gone, or it was let go of: what is being got stops */
  const stop = new AbortController();
  res.once('close', () => { if (!res.writableEnded) stop.abort(); });
  try {
    if (what === 'look' && req.method === 'POST') return json(res, 200, await lookAt(words((/** @type {{ address?: unknown }} */ (await readJson(req) ?? {})).address, 4000), stop.signal));
    if (what === 'picture' && req.method === 'GET') {
      const [at, page] = [address(url.searchParams.get('at')), address(url.searchParams.get('page'))];
      if (!at) throw new HttpError(400, 'Which picture, please.');
      const { bytes, end } = await pictureAt({ url: at, ...(page ? { page } : {}) }, AbortSignal.any([stop.signal, AbortSignal.timeout(LOOK_MS)])).catch((e) => { throw stop.signal.aborted ? e : new HttpError(502, String(e?.message ?? e)); });
      res.writeHead(200, { 'content-type': Object.keys(ENDS).find((type) => ENDS[type] === end) ?? 'application/octet-stream', 'content-length': bytes.length, 'cache-control': 'private, max-age=3600' });
      return res.end(bytes);
    }
    if (what === 'page' && req.method === 'POST') {
      const { addresses } = /** @type {{ addresses?: unknown }} */ (await readJson(req, 8 << 20) ?? {});
      return json(res, 200, await forPage(lib, (Array.isArray(addresses) ? addresses : []).slice(0, 1000).flatMap((one) => address(one) ?? [])));
    }
    if (what === 'take' && (req.method === 'POST' || req.method === 'PUT')) {
      const held = req.method === 'PUT' ? await sent(req) : undefined;
      const asked = /** @type {Record<string, unknown>} */ (held ? Object.fromEntries(url.searchParams) : await readJson(req) ?? {});
      const at = address(asked.url);
      if (!at) throw new HttpError(400, 'Which one, please.');
      const [or, page] = [address(asked.or), address(asked.page)];
      let into;
      try { into = libraryRel(asked.into ?? 'saved'); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
      const path = await takeFromWeb(lib, into, {
        kind: asked.kind === 'video' || asked.kind === 'file' || asked.kind === 'shot' ? asked.kind : 'picture', url: at, ...(or ? { or } : {}), name: words(asked.name, 200), ...(page ? { page } : {}), site: words(asked.site, 80), by: words(asked.by, 120), length: Number(asked.length) || 0,
      }, { signal: stop.signal, ...(held ? { bytes: held } : {}) }).catch((e) => { throw e instanceof HttpError || stop.signal.aborted || !(e instanceof Error) || 'status' in e ? e : new HttpError(502, e.message); });
      await landed([path]);
      return json(res, 200, { path });
    }
  } catch (e) { if (stop.signal.aborted) return undefined; throw e; }
  throw new HttpError(404, 'no such API');
}

// @ts-check
/**
 * Pictures of web pages: a page's frame at a moment, small (the timeline's thumbnails of a page clip, and a page's
 * poster in the media pane), or as wide as a 1080p film (the Export window's picture, sharp at its size). A video's frames come from ffmpeg (derived.mjs); a page has no file to cut from, so it is
 * drawn the way an export draws it: in the headless browser, one frame. One browser for Studio, started on the first
 * request and closed after a minute without any; a few pages kept open (opening one is the slow part); a few pages
 * drawn at a time (PICTURE_LANES), one frame of each, so thumbnails never compete with the person's own preview for
 * long. Cached in .openfilm/cache by the page file's
 * version, the moment and the width. Drawn on black, as the film shows a page with nothing below it; a page's poster
 * in the media pane may be drawn clear instead (a WebP with what the page leaves unpainted transparent).
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { availableParallelism, totalmem } from 'node:os';
import { join, posix } from 'node:path';
import { FilmPage, FrameError, launch } from '../lib/host.mjs';
import { BrowserMemoryError, memoryError } from 'openfilm/kernel/browser-memory';
import { FILM_FILE } from '../lib/film-doc.mjs';
import { clipKind } from 'openfilm/kernel/media-kind';
import { browserCopies, madeCopy } from 'openfilm/kernel/seekable';
import { PreviewCopies } from './preview-copies.mjs';
import { filmVideos } from '../lib/film-videos.mjs';
import { TOOL_DIR } from 'openfilm/kernel/server/projects';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { inProject } from 'openfilm/kernel/server/files';
import { writeProjectFacts } from 'openfilm/kernel/server/project-facts';

/**
 * How many pages are kept open, the least recently used closed past it: a film's pages are asked for their posters,
 * then for their frames, and one closed in between is opened again for them (the slow part). Four on a machine of
 * 8 GB, up to eight where there is memory for them; all are closed with the browser, a minute after the last picture.
 */
// A headless checker draws pages serially within one job's CPU and memory limits.
const isolated = process.env.OPENFILM_INSPECTOR === '1';
const KEEP_PAGES = isolated ? 1 : Math.max(4, Math.min(8, Math.floor(totalmem() / 2 ** 31)));
/** Where a poster is looked for, as shares of the page's length. */
const POSTER_AT = [0.5, 0.4, 0.62, 0.3];
/** `ms` for a film's first frame with something in it (a project's card, filmFirstFrame): see FIRST_AT. */
export const FIRST_FRAME = -2;
/** Where that frame is looked for, in seconds: its first, else past a fade in from black. */
const FIRST_AT = [0, 0.5, 1, 2];
/** A JPEG at POSTER_W smaller than this is black, or as good as: a frame of a film is many times larger. At POSTER_W
 * only: black drawn 1920 wide is 13 KB of nothing, so a first frame asked for at another width is judged at POSTER_W
 * (films were published with a black cover while their page showed the right one, 2026-12-13 and 2026-12-27). */
const BLACK_BYTES = 5_000;
/** A page without a duration has no end: its poster is looked for in its first seconds, as long as a dropped still. */
const NO_END_SPAN = 4;
/** The widest a frame is drawn: a 1080p film's own width (the Export window's picture; thumbnails ask far less). */
const MAX_W = 1920;
/** The width a poster is drawn at: a page asked about is opened at it too, so the two share one open page. */
const POSTER_W = 480;
const IDLE_MS = 60_000;
/* a thumbnail's frame that goes this long without getting further is given up (the queue of frames must not wait on
   one page for ever; JOB_MS ends one that keeps getting further) */
const FRAME_MS = isolated ? 35_000 : 15_000;
/* a whole job (the page opened, its frames drawn) that takes longer closes the browser: whatever it waits on, the
   queue goes on (the editor's requests wait on these pictures, and a browser has few connections to Studio) */
const JOB_MS = isolated ? 110_000 : 45_000;
const FAILED_KEPT_MS = 30_000;
/** @type {Map<string, { error: unknown, at: number }>} frames that could not be drawn, by project and cache key */
const failures = new Map();
/** @type {Map<string, { error: unknown, at: number }>} pages that could not be opened, by pageFor's key: every frame of
 * one fails at once for a while, rather than each waiting out the same page again */
const unopened = new Map();
/** @type {Map<string, { result: Promise<Buffer>, stop: AbortController, readers: number }>} frames being drawn, by project and cache key: asked again meanwhile, drawn once */
const drawing = new Map();
/** @type {Map<string, { version: string, error: BrowserMemoryError }>} pages whose drawing took more memory than the
 * browser may have, by project and page, at the version of the page's file then: not drawn again until it changes */
const heavy = new Map();

/** @type {Promise<import('playwright-core').Browser> | null} */
let browser = null;
/** @type {Map<string, Promise<FilmPage>>} url → open page, most recently used last */
const open = new Map();
/**
 * How many pages are drawn at once. One at a time, a film of page clips opened for the first time had its pictures
 * one after another, each page opened (the slow part: its fonts, its pictures, its code) while the others waited and
 * most of the machine stood idle. A few at once, each in its own tab of the one browser; no more, so the person's
 * own preview keeps its share of the machine (one on a small one).
 */
const PICTURE_LANES = Math.max(1, Math.min(3, Math.floor(availableParallelism() / 2) - 1));
/**
 * What is asked of the browser goes in two lines: the pictures (a frame, a poster), which a person is waiting to see,
 * PICTURE_LANES at a time, and the facts (a page's length and size, a compound's sounds), which nothing on screen
 * waits for, one at a time. In one line, a page that could not say its facts (a draft in the project's folder whose
 * file is missing: it is waited for until it is given up, a quarter of a minute) held every thumbnail of the film
 * behind it, each time the project was opened. One open page (by keyOf) is used by one of them at a time: the next
 * for it waits its turn, whatever its line, while what is asked of other pages goes on.
 * @type {Record<'pictures' | 'facts', number>}
 */
const MOST = { pictures: PICTURE_LANES, facts: 1 };
/** how many of each line are at work now */
const atWork = { pictures: 0, facts: 0 };
/** @type {{ line: 'pictures' | 'facts', key: string, alone: boolean, go: () => void }[]} what waits its turn, in the order asked */
const waiting = [];
/** how many wait or are at work that must be drawn alone (see withPage): nothing else begins meanwhile */
let solo = 0;
/** how many uses of a page have begun: one that began alone and ended with this unchanged had the browser to itself */
let begun = 0;
/** @type {WeakMap<FilmPage, number>} when each open page was opened (ms): what it shows is of its files as they were then */
const openedAt = new WeakMap();
/** @type {Set<string>} the pages in use now (by keyOf): not used by another, and not closed to make room */
const inUse = new Set();
/** how many times the browser was closed for a page that took too long: what was at work beside it is drawn again */
let givenUp = 0;
/** @type {NodeJS.Timeout | null} */
let idle = null;

export class PageFrameError extends Error {}

/** What a kept file of JSON says; null when it is not there or cannot be read as one (cut short, written by hand). */
const readJson = (/** @type {string} */ path) => readFile(path, 'utf8').then((t) => JSON.parse(t)).catch(() => null);

/**
 * Whether each of `files` (project relative) is as it was at `since` (ms): none written or put there after it, none
 * gone. A page kept open is found again by its own version, or by the files it was known to load: one it loads that
 * changed since it was opened is not in that, and what the page shows and says is then of the file as it was.
 */
async function unchangedSince(/** @type {string} */ root, /** @type {string[]} */ files, /** @type {number} */ since) {
  const infos = await Promise.all(files.map((f) => stat(join(root, f)).catch(() => null)));
  /* by the whole millisecond: `since` is one (the clock's), a file's time has a fraction, and a file written in the
     millisecond the page was opened in is the one the page read */
  return infos.every((info) => info != null && Math.floor(Math.max(info.mtimeMs, info.ctimeMs)) <= since);
}

/** The whole film, as the timeline page plays it (served on the projects' origin beside the project's files). */
export const FILM_PAGE = FILM_FILE;

/** A manual retry after restoring a file: forget the film's short-lived failures for both the
 * large picture and the strip. Keep successful frames and the memory limit for heavy pages.
 * @param {string} root @param {string} base */
export function retryFilmFrames(root, base) {
  const prefix = `${root}\0${FILM_PAGE}\0`;
  for (const id of failures.keys()) if (id.startsWith(prefix)) failures.delete(id);
  const film = pageUrl(base, FILM_PAGE) + '@';
  for (const key of unopened.keys()) if (key.startsWith(film) && key.includes('#picture:')) unopened.delete(key);
}

/**
 * The page `rel` of the folder served at `base` (its film-origin URL), drawn at `ms`, `width` px wide, as JPEG (with
 * `clear`, as a WebP whose unpainted parts are transparent; never the whole film's, which a card shows as it plays).
 * `ms` past the page's end draws its last frame; `ms` < 0 draws the middle (its poster); FIRST_FRAME its first frame
 * with something in it (a fade in from black passed). `overrides`: a page clip's
 * (SPEC §1), drawn with it, so its pictures on the timeline show what was changed in it. `size`: a page clip's, the
 * CSS pixels a page without a size of its own is laid out at (SPEC §1), as the film lays it out; without one it is
 * 1920 × 1080, as a page opened on its own.
 * @param {string} root @param {string} base @param {string} rel @param {number} ms @param {number} width
 * `keptOnly`: the one drawn already and still good, or an error: nothing is drawn (asked while the film plays).
 * @param {object[] | null} [overrides] @param {{ w: number, h: number } | null} [size] @param {boolean} [clear] @param {boolean} [keptOnly] @param {AbortSignal} [signal]
 */
export async function pageFrame(root, base, rel, ms, width, overrides = null, size = null, clear = false, keptOnly = false, signal = undefined) {
  const queue = previews;
  clear &&= rel !== FILM_PAGE;
  const w = Math.max(32, Math.min(MAX_W, Math.round(width / 2) * 2 || 160));
  /* `rel` is the request's: a page of the project only, never one reached by `../` or a link out of the folder */
  const page = inProject(root, rel);
  const info = page ? await stat(page).catch(() => null) : null;
  if (!info?.isFile()) throw new PageFrameError(`${rel} is not there`);
  /* `black`: how frames are drawn (frames drawn on white before are not reused); `clear`, on nothing */
  const tweaks = overrides?.some((o) => o && typeof o === 'object' && 'at' in o) ? JSON.stringify(overrides) : '';
  const laid = size ? `${Math.round(size.w)}x${Math.round(size.h)}` : '';
  /* `judged`: a first frame wider than a card's, chosen by its size there (those kept before could be black) */
  const at = ms >= 0 ? `ms:${ms}` : ms === FIRST_FRAME && w !== POSTER_W ? `${ms}:judged` : ms;
  const key = createHash('sha256').update(`${clear ? 'clear' : 'black'}\0${rel}\0${at}\0${w}${tweaks ? `\0${tweaks}` : ''}${laid ? `\0${laid}` : ''}`).digest('hex').slice(0, 24);
  const dir = join(root, TOOL_DIR, 'cache', 'pageframes');
  const file = join(dir, `${key}.${clear ? 'webp' : 'jpg'}`);
  /* a frame is good while every file the page loaded to draw it is as it was then: the page, and its styles, code,
     fonts, pictures (a page's look changes with a stylesheet it shares as much as with itself) */
  const listed = (await readJson(join(dir, `${key}.json`)))?.files;
  const known = Array.isArray(listed) ? /** @type {string[]} */ (listed) : null;
  const files = known?.includes(rel) ? known : [rel];
  const version = await stampOf(root, files);
  if (known && version === await readFile(join(dir, `${key}.stamp`), 'utf8').catch(() => '')) {
    const cached = await readFile(file).catch(() => null);
    if (cached) return cached;
  }
  if (keptOnly) throw new PageFrameError(`${rel} is not drawn yet`);
  /* two projects can hold the same file at the same version (a copied folder): what failed in one is not the other's */
  const id = `${root}\0${rel}\0${key}\0${version}`;
  /* a page that failed is not tried again for a while (the same files, the same frame): one broken page must not
     hold every thumbnail behind it again on each request */
  const failed = failures.get(id);
  if (failed && Date.now() - failed.at < FAILED_KEPT_MS) throw failed.error;
  /* a page too heavy to draw is not drawn again, at any moment or width, until its file changes */
  const pageVersion = `${info.mtimeMs}:${info.size}`;
  const tooHeavy = heavy.get(`${root}\0${rel}`);
  if (tooHeavy?.version === pageVersion) throw tooHeavy.error;
  signal?.throwIfAborted();
  // A closed export dialog no longer needs its strip. Keep the draw for other readers,
  // including callers without a signal. A later request may start afresh immediately.
  let job = drawing.get(id);
  if (!job) {
    const stop = new AbortController();
    job = { stop, readers: 0, result: make(stop.signal, info) };
    drawing.set(id, job);
    const clear = () => { if (drawing.get(id) === job) drawing.delete(id); };
    job.result.then(clear, clear);
  }
  const shared = job;
  shared.readers++;
  const leave = () => {
    if (--shared.readers || drawing.get(id) !== shared) return;
    drawing.delete(id);
    shared.stop.abort();
  };
  signal?.addEventListener('abort', leave, { once: true });
  try { return await shared.result; }
  finally { signal?.removeEventListener('abort', leave); }
  async function make(/** @type {AbortSignal} */ demand, /** @type {import("node:fs").Stats} */ info) {
    /* the film's footage this browser does not decode (ProRes; HEVC without a chip for it) gets a copy it plays first,
       served in its place (pages.mjs): drawn without one, the film shows nothing where it is */
    if (rel === FILM_PAGE) {
      queue.signal.throwIfAborted();
      await filmCopies(queue, root, base, info, ms === FIRST_FRAME, w);
      queue.signal.throwIfAborted();
    }
    /* a page drawn with tweaks is one of its own: the page kept open for another clip of the same file has none */
    const drawn = tweaks ? `${version}:${createHash('sha256').update(tweaks).digest('hex').slice(0, 12)}` : version;
    const drawOnce = (/** @type {boolean} */ anew) => draw(pageUrl(base, rel), ms, w, drawn, base, tweaks ? overrides : null, laid ? size : null, clear, anew, demand).catch((e) => {
      demand.throwIfAborted();
      if (e instanceof BrowserMemoryError) heavy.set(`${root}\0${rel}`, { version: pageVersion, error: e });
      failures.set(id, { error: e, at: Date.now() });
      if (failures.size > 500) failures.delete(failures.keys().next().value ?? '');
      throw e;
    });
    const depsOf = (/** @type {string[]} */ loaded) => [...new Set([rel, ...loaded])].filter((f) => existsSync(join(root, f)));
    let out = await drawOnce(false);
    /* drawn on a page opened before a file it loads was changed (see unchangedSince): opened again, once */
    let current = await unchangedSince(root, depsOf(out.loaded), out.since);
    if (!current && existsSync(root)) {
      out = await drawOnce(true);
      current = await unchangedSince(root, depsOf(out.loaded), out.since);
    }
    const { jpeg, duration, loaded, facts } = out;
    /* the project's folder went while the frame was drawn (deleted, moved): nothing is written where it was */
    if (!existsSync(root)) return jpeg;
    const deps = depsOf(loaded);
    await mkdir(dir, { recursive: true });
    await writeAtomic(file, jpeg);
    await writeAtomic(join(dir, `${key}.json`), JSON.stringify({ files: deps }));
    /* its facts, learnt on the way: the editor asks them of every page, and need not have it opened again for them */
    if (facts && current && rel !== FILM_PAGE && !tweaks) await keepFacts(root, rel, { facts }, deps).catch(() => {});
    if (rel === FILM_PAGE) {
      /* the whole film's length, learnt on the way: the projects list shows it while film.html is as it was then
         (project-facts.mjs) */
      if (Number.isFinite(duration)) await writeProjectFacts(root, { duration }, { [FILM_FILE]: info });
      /* the film's poster, kept as its last whatever film.html becomes (filmPoster) */
      if (ms < 0 && w === POSTER_W) await writeAtomic(join(root, TOOL_DIR, 'cache', ms === FIRST_FRAME ? FILM_FIRST : FILM_POSTER), jpeg);
    }
    /* the stamp last: a request that finds it takes the frame as made, the film's length and poster written too */
    await writeAtomic(join(dir, `${key}.stamp`), await stampOf(root, deps));
    return jpeg;
  }
}

/**
 * What `files` (project relative) are now: each one's change time and size, as one text (a file gone reads so); a
 * video with a copy played in its place (seekable.mjs) says so, so a frame drawn before the copy was made is not kept.
 */
async function stampOf(/** @type {string} */ root, /** @type {string[]} */ files) {
  const parts = await Promise.all(files.map((f) => stat(join(root, f)).then(
    (s) => `${f}:${s.mtimeMs}:${s.size}${clipKind(f) === 'video' && madeCopy(join(root, f), root) ? ':copy' : ''}`, () => `${f}:-`)));
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 24);
}

let previews = new PreviewCopies();
/** @type {Map<string, {version: string, ready: Promise<void>}>} */
const copied = new Map();
/**
 * A card samples only the opening seconds. Its copies must not mark the rest of
 * the film ready when a frame from later in the edit is requested.
 * @param {PreviewCopies} queue @param {string} root @param {string} base
 * @param {import('node:fs').Stats} info @param {boolean} first @param {number} width
 */
async function filmCopies(queue, root, base, info, first, width) {
  const version = `${info.mtimeMs}:${info.size}`;
  const key = first ? root + '\0first' : root;
  const known = copied.get(key);
  if (known?.version === version) return known.ready;
  const ready = (async () => {
    const files = filmVideos(root, FILM_FILE, first ? { renderRanges: [[0, Math.max(...FIRST_AT) + 0.001]] } : {});
    for (const file of files) {
      // One file per turn. The general batch copier can otherwise launch two
      // FFmpeg workers per project before the browser's picture limit applies.
      await queue.run(first && width <= POSTER_W, async signal => {
        const b = await started();
        signal.throwIfAborted();
        await browserCopies(b, base, root, [file], { signal });
      });
    }
  })();
  copied.set(key, { version, ready });
  try { await ready; }
  catch (error) {
    if (copied.get(key)?.ready === ready) copied.delete(key);
    throw error;
  }
}

/** The film's last poster, in `.openfilm/cache/`: what its card shows at once while the poster of a changed film is drawn. */
const FILM_POSTER = 'film-poster.jpg';
/** The film's first frame as last drawn (filmFirstFrame), kept beside its poster. */
const FILM_FIRST = 'film-first.jpg';
/** How long a card waits for the film's current poster before it is given the last one: one drawn already is read
 * from the cache in far less, and drawing one takes seconds. */
const STALE_AFTER_MS = 300;
/** How long a card waits for a film's first poster (none drawn before) before it is told to ask again: the card's
 * request holds one of the few connections a browser opens to Studio, and the editor's own requests wait behind it. */
const FIRST_WAIT_MS = 2_000;
/** How long after a project opens its first poster is drawn: after the editor's own first thumbnails. */
const WARM_MS = 10_000;
/** @type {Map<string, NodeJS.Timeout>} projects whose first poster is about to be drawn */
const warming = new Map();

/**
 * A designed cover at card size, or at `width` (the cover opened large, as the publish page does), or null while the
 * first draw is pending.
 * @param {string} root @param {string} base @param {string} path @param {number} [width]
 */
export function designedCoverFrame(root, base, path, width = POSTER_W) {
  return within(pageFrame(root, base, path, 0, width), FIRST_WAIT_MS);
}

/**
 * The film's poster (pageFrame of the whole film at -1: its fullest moment around the middle), for the project's card
 * in the projects list. Drawing it takes seconds (the whole film opens, every page in it, one frame at a time behind
 * the open project's own thumbnails), and any change to film.html makes a new one, so a card waiting for it showed
 * nothing. The current poster comes when it is drawn already; else the last one comes at once while the current one
 * is drawn for next time; a film never drawn is waited for a moment (FIRST_WAIT_MS), then null: it is still being
 * drawn, ask again.
 * @param {string} root @param {string} base @returns {Promise<Buffer | null>}
 */
export async function filmPoster(root, base) {
  const fresh = pageFrame(root, base, FILM_PAGE, -1, POSTER_W);
  /* drawn for next time, whoever waits for it: a film that can't be drawn now (a page's library offline) still shows
     its last picture */
  fresh.catch(() => {});
  const soon = await within(fresh.catch(() => null), STALE_AFTER_MS);
  if (soon) return soon;
  const last = await readFile(join(root, TOOL_DIR, 'cache', FILM_POSTER)).catch(() => null);
  if (last) return last;
  return within(fresh, FIRST_WAIT_MS - STALE_AFTER_MS);
}

/**
 * The film's first frame with something in it (a fade in from black passed), for the project's card when the person
 * chose no cover (River, 2026-12-02: the first frame by default, until the person picks a cover).
 * Given as filmPoster gives the poster: the current one when drawn, else the last at once while it is drawn, else a
 * moment's wait, then null (ask again). At a `width` of its own (the cover opened large) it is that one, or null while
 * it is drawn: the last one kept is the card's.
 * @param {string} root @param {string} base @param {number} [width] @returns {Promise<Buffer | null>}
 */
export async function filmFirstFrame(root, base, width) {
  if (width) return within(pageFrame(root, base, FILM_PAGE, FIRST_FRAME, width), FIRST_WAIT_MS);
  const fresh = pageFrame(root, base, FILM_PAGE, FIRST_FRAME, POSTER_W);
  fresh.catch(() => {});
  const soon = await within(fresh.catch(() => null), STALE_AFTER_MS);
  if (soon) return soon;
  const last = await readFile(join(root, TOOL_DIR, 'cache', FILM_FIRST)).catch(() => null);
  if (last) return last;
  return within(fresh, FIRST_WAIT_MS - STALE_AFTER_MS);
}

/** What `promise` gives within `ms`, else null (it goes on). @template T @param {Promise<T>} promise @param {number} ms */
async function within(promise, ms) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  try {
    return await Promise.race([promise, new Promise((/** @type {(value: null) => void} */ done) => { timer = setTimeout(() => done(null), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A project just opened: the picture on its card (its film's first frame, filmFirstFrame) drawn a little later, so the
 * projects list has it the first time it shows the project (after that, the last one comes at once). Nothing when it
 * has one.
 * @param {string} root @param {string} base
 */
export function warmFilmPoster(root, base) {
  if (warming.has(root) || existsSync(join(root, TOOL_DIR, 'cache', FILM_FIRST))) return;
  warming.set(root, setTimeout(() => {
    warming.delete(root);
    if (!existsSync(join(root, TOOL_DIR, 'cache', FILM_FIRST))) pageFrame(root, base, FILM_PAGE, FIRST_FRAME, POSTER_W).catch(() => {});
  }, WARM_MS).unref());
}

/** Where the whole film's length is kept, in `.openfilm/cache/`: `{ film: '<film.html mtime>:<size>', duration }`. */

/** The page `rel` of the folder served at `base`, on the film's origin. */
const pageUrl = (/** @type {string} */ base, /** @type {string} */ rel) => `${base.replace(/\/$/, '')}/${rel.split('/').map(encodeURIComponent).join('/')}`;

/** Close the browser, and draw no first posters (Studio is stopping). */
export async function closePageFrames() {
  for (const timer of warming.values()) clearTimeout(timer);
  warming.clear();
  const queue = previews;
  copied.clear();
  await Promise.all([queue.close(), closeBrowser()]);
  if (previews === queue) previews = new PreviewCopies();
}

/** Close the browser (Studio is stopping, or nothing was drawn for a while). */
/**
 * The browser, started when there is none. One that disconnects (it crashed, or was ended for its memory) is let go
 * with its pages, and the next request starts another; one that could not start (not downloaded yet on a first run)
 * is tried again next time.
 */
function started() {
  if (browser) return browser;
  // With no GPU, use Skia on the CPU for 2D instead of sending every stroke to SwiftShader.
  // WebGL stays enabled so the checker executes the WebGL code paths as well.
  const starting = launch(isolated ? { args: ['--disable-accelerated-2d-canvas', '--disable-gpu-rasterization'] } : {}).then((b) => {
    b.on('disconnected', () => {
      if (browser !== starting) return;
      browser = null;
      open.clear();
    });
    return b;
  }, (e) => {
    if (browser === starting) browser = null;
    throw e;
  });
  browser = starting;
  return starting;
}

async function closeBrowser() {
  if (idle) clearTimeout(idle);
  const b = browser;
  browser = null;
  open.clear();
  if (b) await b.then(opened => opened.close()).catch(() => {});
}

/**
 * Draw `url` at `ms`, `w` px wide. `loaded`: the project's files the page (and every page inside it) loaded, project
 * relative (`base`: where the project is served), so the frame is known stale when one of them changes. `clear`: on
 * nothing rather than black, as a WebP.
 */
function draw(/** @type {string} */ url, /** @type {number} */ ms, /** @type {number} */ w, /** @type {string} */ version, /** @type {string} */ base, /** @type {object[] | null} */ overrides = null, /** @type {{ w: number, h: number } | null} */ size = null, clear = false, anew = false, /** @type {AbortSignal} */ demand) {
  /* a page is opened once for its poster and its thumbnails, at the poster's width, and a smaller picture is taken of
     it there: opened again at each width asked, every page of a film was loaded twice before its first thumbnail */
  const open = Math.max(w, POSTER_W);
  const shot = (/** @type {FilmPage} */ page, /** @type {{ format: 'jpeg' | 'webp', quality: number }} */ how) => page.capture({
    ...how, ...(open === w ? {} : { width: w * (page.meta.width / (size?.w ?? 1920)) }),
  });
  return withPage(url, open, version, size, async (page, since) => {
    const duration = lengthOf(page);
    const end = duration != null ? Math.max(0, duration - 1e-3) : Infinity;
    /* a poster: the fullest of a few moments around the middle (a page's middle is often a scene's first, faded-in
       frame); the larger JPEG is the one with more in it */
    const first = ms === FIRST_FRAME;
    const middle = () => POSTER_AT.map((f) => Math.min(end, (duration ?? NO_END_SPAN) * f));
    /* a film black for longer than a fade in: its poster's moments after */
    const moments = first ? [...FIRST_AT.map((t) => Math.min(end, t)), ...middle()] : ms < 0 ? middle() : [Math.min(ms / 1000, end)];
    let jpeg = null;
    /* how much there is in it: its own size, at POSTER_W for a first frame (BLACK_BYTES) */
    let full = 0;
    for (const t of moments) {
      /* the first frame: the first moment with something in it, else the fullest of them */
      if (first && full >= BLACK_BYTES) break;
      const apply = (/** @type {boolean} */ before) => page.page.evaluate(async ({ list, before }) => {
        if (Boolean(Reflect.get(window, 'film')?.frameReadsOverrides) !== before) return false;
        const { override, restore } = await import(new URL('__film/overrides.mjs', location.href).href);
        const clip = { win: window, touched: new Map(), found: [] };
        override(clip, list);
        if (before) Reflect.set(window, '__filmRestoreFrameOverrides', () => restore(clip));
        return true;
      }, { list: overrides, before });
      const before = overrides ? await apply(true) : false;
      try {
        /* a thumbnail is a preview (SPEC §2): a page that takes many samples of its own takes few for it */
        await page.seek(Math.max(0, t), { timeoutMs: FRAME_MS, preview: true });
        if (overrides && !before) await apply(false);
        const taken = clear ? await clearShot(page, shot) : await shot(page, { format: 'jpeg', quality: 70 });
        const much = first && w !== POSTER_W && !clear ? (await page.capture({ format: 'jpeg', quality: 70, width: POSTER_W * (page.meta.width / 1920) })).length : taken.length;
        if (!jpeg || much > full) { jpeg = taken; full = much; }
      } finally {
        /* the same page can next draw another clip, whose controls can be different */
        if (before) await page.page.evaluate(() => {
          Reflect.get(window, '__filmRestoreFrameOverrides')?.();
          Reflect.deleteProperty(window, '__filmRestoreFrameOverrides');
        }).catch(() => {});
      }
    }
    return { jpeg: /** @type {Buffer} */ (jpeg), duration, loaded: await loadedFiles(page, base), since,
      /* what the page says of itself, when it is open as it is on its own (no clip's size): kept for whoever asks */
      facts: size ? null : factsOf(page) };
  }, 'pictures', undefined, anew, demand);
}

/** What a page says of itself (see pageFacts). */
const factsOf = (/** @type {FilmPage} */ page) => {
  const duration = lengthOf(page);
  return { ...(duration != null ? { duration } : {}), width: page.meta.width, height: page.meta.height, ...(page.meta.sized ? {} : { reflows: true }) };
};

/** The page as it is now on nothing: the open page (kept for other frames) is drawn on black again after. */
async function clearShot(/** @type {FilmPage} */ page, /** @type {(page: FilmPage, how: { format: 'jpeg' | 'webp', quality: number }) => Promise<Buffer>} */ shot) {
  await page.ground(true);
  try { return await shot(page, { format: 'webp', quality: 80 }); } finally { await page.ground(false); }
}

/** Every address a page and the pages in it loaded (as resource timing lists them), the pages' own too. */
async function loadedAddresses(/** @type {FilmPage} */ page) {
  /** @type {Set<string>} */
  const urls = new Set();
  for (const frame of page.page.frames()) {
    urls.add(frame.url());
    const listed = await frame.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name)).catch(() => []);
    for (const u of listed) urls.add(u);
  }
  return urls;
}

/**
 * An address on the pages' server that is out of the film's folder (`base`), as a path from it (`../../assets/a.png`,
 * from a timeline of the project around it): what one who made the film their own would not have. Null for one in
 * the folder, another site's, or Studio's own (`__film/…`).
 * @param {string} address @param {URL} prefix the folder's address, ending in `/`
 */
export function outOfFolder(address, prefix) {
  let at;
  try { at = new URL(address); } catch { return null; }
  if (at.origin !== prefix.origin || at.pathname.startsWith(prefix.pathname)) return null;
  let path;
  try { path = decodeURIComponent(at.pathname); } catch { path = at.pathname; }
  if (/(^|\/)__film\//.test(path)) return null;
  let from = prefix.pathname;
  try { from = decodeURIComponent(from); } catch { /* as it is */ }
  return posix.relative(from, path) || null;
}

/** The project's files a page and the pages in it loaded (as resource timing lists them), project relative. */
async function loadedFiles(/** @type {FilmPage} */ page, /** @type {string} */ base) {
  return filesIn(await loadedAddresses(page), new URL(base.endsWith('/') ? base : `${base}/`));
}

/** Of `urls`, the files of the folder at `prefix` (its address, ending in `/`), folder relative. @param {Set<string>} urls @param {URL} prefix */
function filesIn(urls, prefix) {
  const out = [];
  for (const u of urls) {
    let at;
    try { at = new URL(u); } catch { continue; }
    if (at.origin !== prefix.origin || !at.pathname.startsWith(prefix.pathname)) continue;
    const rel = decodeURIComponent(at.pathname.slice(prefix.pathname.length));
    if (rel && !rel.startsWith('__film/') && !rel.startsWith('.')) out.push(rel);
  }
  return out;
}

/**
 * What a page says of itself, for the media pane: `{ duration (s), width, height }`, no duration when it has no end;
 * `reflows` when it sets no size of its own (then laid out at what it is given: its size here is 1920 × 1080).
 * Asked of the page kept open for its poster.
 * @param {string} root @param {string} base @param {string} rel
 */
export async function pageFacts(root, base, rel) {
  /* `rel` is the request's: a page of the project only, never one reached by `../` or a link out of the folder */
  const file = inProject(root, rel);
  const info = file ? await stat(file).catch(() => null) : null;
  if (!info?.isFile()) throw new PageFrameError(`${rel} is not there`);
  /* kept, as its frames are: good while every file the page loaded is as it was. The editor asks every page of the
     project for its facts each time the project opens, and each answer opened the page in the browser again */
  const kept = await readFacts(root, rel);
  if (kept) { if ('failed' in kept) throw new PageFactsError(kept.failed, kept.missing); return kept.facts; }
  const stamp = await factsStamp(root, rel);
  const id = `${root}\0${rel}\0${stamp}`;
  const pending = factsAsked.get(id);
  if (pending) return pending;
  /* asked of a page opened for these files as they are now: one kept open from before a file it loads changed
     would say what it said then. The page its pictures are drawn on, when one is open (the same files, the same
     width): not opened a second time for this. At its turn it may have been learnt meanwhile (a picture of the page
     was drawn): then the page is not asked at all */
  const ask = (/** @type {boolean} */ anew) => withPage(pageUrl(base, rel), POSTER_W, stamp, null,
    async (page, since) => ({ facts: /** @type {object} */ (factsOf(page)), loaded: /** @type {string[] | null} */ (await loadedFiles(page, base)), since }), 'facts',
    async () => { const now = await readFacts(root, rel); return now && 'facts' in now ? { facts: now.facts, loaded: /** @type {string[] | null} */ (null), since: 0 } : undefined; }, anew);
  const asked = (async () => {
    const present = (/** @type {string[]} */ loaded) => [...new Set([rel, ...loaded])].filter((f) => existsSync(join(root, f)));
    let said = await ask(false);
    /* said by a page opened before a file it loads was changed (see unchangedSince): asked of it opened again, once */
    let current = !said.loaded || await unchangedSince(root, present(said.loaded), said.since);
    if (!current) {
      said = await ask(true);
      current = !said.loaded || await unchangedSince(root, present(said.loaded), said.since);
    }
    if (said.loaded && current) await keepFacts(root, rel, { facts: said.facts }, said.loaded).catch(() => {});
    return said.facts;
  })().catch(async (e) => {
    /* the page's own doing (FrameError: no film in it, a file it asks for not there), not the browser's (it could not
       start, it ran out of memory, it was closed under it): those are tried again */
    if (!(e instanceof FrameError)) throw e;
    const failure = factsFailure(e, base);
    /* kept with the files it missed: one of them put in the project, the page is asked again at once */
    await keepFacts(root, rel, { failed: failure.message, missing: failure.missing, at: Date.now() }, [], failure.missing).catch(() => {});
    throw failure;
  });
  factsAsked.set(id, asked);
  asked.then(() => factsAsked.delete(id), () => factsAsked.delete(id));
  return asked;
}

/** Where a page's facts are kept. */
const factsFile = (/** @type {string} */ root, /** @type {string} */ rel) => join(root, TOOL_DIR, 'cache', 'pagefacts', `${createHash('sha256').update(rel).digest('hex').slice(0, 24)}.json`);
/** What the files a page's kept facts were read with are now (the page alone when none are kept), as one text. */
async function factsStamp(/** @type {string} */ root, /** @type {string} */ rel) {
  const kept = await readJson(factsFile(root, rel));
  return stampOf(root, Array.isArray(kept?.files) && kept.files.includes(rel) ? kept.files : [rel]);
}
/**
 * A page's facts as kept, good while every file the page loaded is as it was: `{ facts }`, or `{ failed, missing }`
 * for a page that could not say them (it is not a film, a file it needs is missing), not opened again for
 * FACTS_FAILED_MS: it is waited for until it is given up, each time, and it is the same page. Null when nothing good
 * is kept.
 * @param {string} root @param {string} rel @returns {Promise<{ facts: object } | { failed: string, missing: string[] } | null>}
 */
async function readFacts(root, rel) {
  const kept = await readJson(factsFile(root, rel));
  if (!kept || !Array.isArray(kept.files) || !kept.files.includes(rel) || kept.stamp !== await stampOf(root, kept.files)) return null;
  if (kept.facts) return { facts: kept.facts };
  const missing = Array.isArray(kept.missing) ? kept.missing.filter((/** @type {unknown} */ f) => typeof f === 'string') : [];
  return typeof kept.failed === 'string' && Date.now() - Number(kept.at) < FACTS_FAILED_MS ? { failed: kept.failed, missing } : null;
}
/**
 * Keep what a page said of itself (or that it could not), with the project's files it loaded. `absent`: files it asked
 * for that are not there, kept as not there, so the kept answer is good only until one of them is.
 */
async function keepFacts(/** @type {string} */ root, /** @type {string} */ rel, /** @type {object} */ what, /** @type {string[]} */ files, /** @type {string[]} */ absent = []) {
  if (!existsSync(root)) return;
  const deps = [...new Set([...[rel, ...files].filter((f) => existsSync(join(root, f))), ...absent.filter((f) => inProject(root, f))])];
  const name = factsFile(root, rel);
  await mkdir(join(name, '..'), { recursive: true });
  await writeAtomic(name, JSON.stringify({ ...what, files: deps, stamp: await stampOf(root, deps) }));
}
/** How long a page that could not say its facts is not asked again, its file as it was: a minute. Not longer: what it
    waits for is often a file about to be written beside it (a script, its data), which the page's own file does not
    say, and nothing on screen waits for a page's facts. */
const FACTS_FAILED_MS = 60_000;
/** @type {Map<string, Promise<object>>} the facts being read now, by project, page and version: asked again meanwhile, read once */
const factsAsked = new Map();

/**
 * A page that could not say its facts (pageFacts): why, as it said it, and the project's files it asked for that were
 * not there (`missing`, relative to the project), for the editor to name on the page's clips.
 */
export class PageFactsError extends Error {
  /** @param {string} message @param {string[]} [missing] */
  constructor(message, missing = []) {
    super(message);
    this.missing = missing;
  }
}

/**
 * A page's failure (a FrameError of the host) in the project's terms: the files it missed, and its words, by their
 * paths in the project rather than on the pages' server (`base`, where the project's files are served).
 * @param {FrameError} e @param {string} base
 */
function factsFailure(e, base) {
  const served = new URL(base.endsWith('/') ? base : `${base}/`).pathname.slice(1);
  const own = (/** @type {string} */ path) => (!served ? path : path.startsWith(served) ? path.slice(served.length) : null);
  const missing = [...new Set((e.missingFiles ?? []).map(own).filter((f) => f != null && f !== '' && !f.startsWith('__film/')))];
  const message = String(e.message ?? e);
  return new PageFactsError(served ? message.split(served).join('') : message, /** @type {string[]} */ (missing));
}

/** How far apart, at most, the moments are that a page is drawn at to learn what it loads (pageLoads), in seconds. */
const LOADS_STEP = 2;
/** The most moments one page is drawn at for that, spread over all it plays. */
const LOADS_MOST = 40;
/** How long one page is drawn for that: what it loaded by then is what is said (JOB_MS ends a job that takes longer). */
const LOADS_MS = isolated ? 85_000 : 30_000;

/**
 * The moments (s, the page's own) a page is drawn at to learn what it loads: through each span it plays (from, to; to
 * null, to its end, or NO_END_SPAN on when it has none), its first, every LOADS_STEP, its last; LOADS_MOST of them at
 * most, spread evenly over them all.
 * @param {[number, number | null][]} spans @param {number | null} end the page's length (null: it has no end)
 */
export function loadMoments(spans, end) {
  const last = end != null ? Math.max(0, end - 1e-3) : Infinity;
  /** @type {number[]} */
  const all = [];
  for (const [from, to] of spans.length ? spans : /** @type {[number, number | null][]} */ ([[0, null]])) {
    const a = Math.min(Math.max(0, from), last);
    const b = Math.min(Math.max(a, to ?? (end ?? a + NO_END_SPAN)), last);
    for (let t = a; t < b; t += LOADS_STEP) all.push(t);
    all.push(b);
  }
  const moments = [...new Set(all.map((t) => Math.round(t * 1000) / 1000))].sort((x, y) => x - y);
  if (moments.length <= LOADS_MOST) return moments;
  return [...new Set(Array.from({ length: LOADS_MOST }, (_, i) => /** @type {number} */ (moments[Math.round((i * (moments.length - 1)) / (LOADS_MOST - 1))])))];
}

/**
 * What a page loads as the film plays it (remix-check.mjs): opened anew, at `size` (its clip's) as its pictures are, and
 * drawn at loadMoments through the `spans` the film plays of it. `loaded`: the project's files it asked for and was
 * given; `missing`: those it asked for that are not there; `outside`: what it asked of the pages' server out of the
 * film's folder (outOfFolder: a file of the project around a timeline, `../../assets/a.png`), there or not; `external`:
 * the addresses it asked of other sites, without their query (a signed one says nothing more of what it is);
 * `partial`: drawn at fewer moments than asked, for the time it took. A page that cannot be opened, or drawn at one of
 * them, throws a PageFactsError with the files it missed.
 * @param {string} root @param {string} base @param {string} rel @param {[number, number | null][]} spans
 * @param {{ w: number, h: number } | null} [size]
 * @returns {Promise<{ loaded: string[], missing: string[], outside: string[], external: string[], partial: boolean }>}
 */
export async function pageLoads(root, base, rel, spans, size = null) {
  const file = inProject(root, rel);
  const info = file ? await stat(file).catch(() => null) : null;
  if (!info?.isFile()) throw new PageFactsError(`${rel} is not there`, [rel]);
  const prefix = new URL(base.endsWith('/') ? base : `${base}/`);
  /* an address on the pages' server as the project's path; null for another's, or Studio's own (`__film/…`) */
  const own = (/** @type {string} */ address) => {
    let at;
    try { at = new URL(address); } catch { return null; }
    if (at.origin !== prefix.origin || !at.pathname.startsWith(prefix.pathname)) return null;
    let path;
    try { path = decodeURIComponent(at.pathname.slice(prefix.pathname.length)); } catch { return null; }
    return path && !path.startsWith('__film/') ? path : null;
  };
  const plain = (/** @type {string} */ address) => { try { const u = new URL(address); return u.origin + u.pathname; } catch { return ''; } };
  try {
    return await withPage(pageUrl(base, rel), POSTER_W, `loads:${info.mtimeMs}:${info.size}`, size, async (page) => {
      /** @type {Set<string>} */ const loaded = new Set();
      /** @type {Set<string>} */ const missing = new Set();
      /** @type {Set<string>} */ const outside = new Set();
      /* what its frames say they loaded: the folder's files, and what was out of it */
      const note = async () => {
        const urls = await loadedAddresses(page);
        for (const path of filesIn(urls, prefix)) loaded.add(path);
        for (const u of urls) { const out = outOfFolder(u, prefix); if (out) outside.add(out); }
      };
      const answered = (/** @type {import('playwright-core').Response} */ res) => {
        const out = outOfFolder(res.url(), prefix);
        if (out) { outside.add(out); return; }
        const path = own(res.url());
        if (path == null) return;
        if (res.status() === 404) missing.add(path);
        else if (res.status() < 400) loaded.add(path);
      };
      page.page.on('response', answered);
      const began = Date.now();
      let partial = false;
      try {
        /* what it loaded as it was opened, before anything here was listening: its frames say what they loaded, and
           the host what was not there */
        await note();
        const served = prefix.pathname.slice(1);
        for (const problem of /** @type {{ missingPath?: string }[]} */ (page.problems)) {
          if (!problem.missingPath) continue;
          const path = problem.missingPath.startsWith(served) ? problem.missingPath.slice(served.length) : null;
          if (path && !path.startsWith('__film/')) missing.add(path);
          const out = path == null ? outOfFolder(new URL(`/${problem.missingPath}`, prefix).href, prefix) : null;
          if (out) outside.add(out);
        }
        for (const t of loadMoments(spans, lengthOf(page))) {
          if (Date.now() - began > LOADS_MS) { partial = true; break; }
          await page.seek(t, { timeoutMs: FRAME_MS, preview: true });
          /* a page's frame let go as it goes on (a nested page past its clip) takes what it said with it: noted at each */
          await note();
        }
      } finally {
        page.page.off('response', answered);
      }
      for (const path of missing) loaded.delete(path);
      return {
        loaded: [...loaded].filter((path) => !path.startsWith('.')).sort(), missing: [...missing].sort(), outside: [...outside].sort(),
        external: [...new Set([.../** @type {Set<string>} */ (page.externalRequests)].map(plain).filter(Boolean))].sort(), partial,
      };
    }, 'pictures', undefined, true);
  } catch (e) {
    if (e instanceof FrameError) throw factsFailure(e, base);
    throw e;
  }
}

/**
 * A compound's source timeline and the audio the preview reports for it. The version changes when files in the
 * project change, since the source film may itself contain compound clips or use a file replaced in place.
 * @param {string} root @param {string} base @param {string} rel @param {string} revision
 */
export async function compoundSound(root, base, rel, revision) {
  const file = inProject(root, rel);
  const info = file ? await stat(file).catch(() => null) : null;
  if (!info?.isFile()) throw new PageFrameError(`${rel} is not there`);
  return withPage(pageUrl(base, rel), POSTER_W, `sound:${info.mtimeMs}:${info.size}:${revision}`, null, async (page) => ({
    duration: lengthOf(page),
    sounds: page.meta.sounds,
  }), 'facts');
}

/** A page's own length in seconds; null when it has no end (no duration, or not a length). */
const lengthOf = (/** @type {FilmPage} */ page) => {
  const d = page.meta.duration;
  return d != null && Number.isFinite(d) && d > 0 ? d : null;
};

/**
 * `use` the page kept for `url` at `w` px and `version` (laid out at `size`, see pageFrame), in its turn in its `line`
 * (see MOST), one use of a page at a time. A page that failed, or never finished a frame, is not kept: the next
 * request opens it fresh.
 * @template T @param {string} url @param {number} w @param {string} version @param {{ w: number, h: number } | null} size
 * @param {(page: FilmPage, since: number) => Promise<T>} use `since`: when the page was opened (ms)
 * @param {'pictures' | 'facts'} [line]
 * @param {() => Promise<T | undefined>} [had] asked when its turn comes: what it gives is the answer, the page not opened
 * @param {AbortSignal} [demand]
 * @param {boolean} [anew] the page kept is let go first, and opened again
 * @returns {Promise<T>}
 */
function withPage(url, w, version, size, use, line = 'pictures', had, anew = false, demand = undefined) {
  // A still of a timeline needs no mix. Keep its page separate from probes that read the sounds.
  const signal = previews.signal;
  const pictureOnly = line === 'pictures' && new URL(url).pathname.endsWith('/' + FILM_PAGE);
  if (pictureOnly) version = 'picture:' + version;
  const key = keyOf(url, w, version, size);
  const once = async () => {
    const already = await had?.().catch(() => undefined);
    signal.throwIfAborted();
    demand?.throwIfAborted();
    if (already !== undefined) return already;
    /* at its turn, so the page is in no one's use: let go, and opened again as its files are now */
    if (anew) forget(url, w, version, size);
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const late = new Promise((_, fail) => {
      timer = setTimeout(() => {
        givenUp += 1;
        void closeBrowser();
        fail(Object.assign(new Error(`drawing ${url.split('/').pop()} took over ${JOB_MS / 1000} s`), { late: true }));
      }, JOB_MS);
    });
    const using = started();
    const work = pageFor(url, w, version, size, pictureOnly).then((page) => use(page, openedAt.get(page) ?? Date.now()));
    /* given up on, it fails later (its browser closed): heard, so it cannot end the process */
    work.catch(() => {});
    // Only this job owns the page until the lane is released. Leave sibling tabs alone.
    const cancel = () => forget(url, w, version, size);
    demand?.addEventListener('abort', cancel, { once: true });
    try {
      return await Promise.race([work, late]);
    } catch (e) {
      forget(url, w, version, size);
      /* its browser ended for the memory the page took: said so, not as the browser closing */
      throw memoryError(await using.catch(() => ({}))) ?? e;
    } finally {
      demand?.removeEventListener('abort', cancel);
      clearTimeout(timer);
    }
  };
  /** Its turn in the line; `alone`: with nothing else at work, and nothing else begun until it has ended (turn). */
  const inTurn = (/** @type {boolean} */ alone) => new Promise((done, fail) => {
    const job = { line, key, alone, go: () => {
      if (idle) clearTimeout(idle);
      idle = null;
      const gave = givenUp;
      const mark = (begun += 1);
      const single = atWork.pictures + atWork.facts === 1;
      once().catch((e) => {
        /* the browser was closed under it for another page's sake (one drawn beside it took too long): its own page
           did nothing wrong, and is drawn again, once */
        if (givenUp === gave || e?.late || e instanceof BrowserMemoryError) throw e;
        unopened.delete(key);
        return once();
      }).then((value) => ({ value }), (error) => ({ error })).then((out) => {
        /* the browser was ended for its memory while other pages were drawn beside this one: which of them took it
           is not known (the browser's memory is one), and each would be held too heavy to draw. Each is drawn again
           alone: the one that takes it fails by itself, and the others are drawn */
        const beside = 'error' in out && out.error instanceof BrowserMemoryError && !alone && !(single && begun === mark);
        atWork[line] -= 1;
        inUse.delete(key);
        if (alone) solo -= 1;
        if (beside) {
          unopened.delete(key);
          inTurn(true).then(done, fail);
        } else if ('error' in out) fail(out.error);
        else done(out.value);
        /* closed once nothing has been asked of it for a while */
        if (!atWork.pictures && !atWork.facts && !waiting.length) {
          idle = setTimeout(() => void closeBrowser(), IDLE_MS);
          idle.unref();
        }
        turn();
      });
    } };
    if (alone) {
      solo += 1;
      waiting.unshift(job);
    } else waiting.push(job);
    turn();
  });
  return inTurn(false);
}

/**
 * Start what waits and can go now: its line has room, and the page it is for is not in use. While one waits to be
 * drawn alone (withPage), only such a one begins, and only when nothing is at work.
 */
function turn() {
  for (let i = 0; i < waiting.length; i += 1) {
    const job = waiting[i];
    if (solo ? !(job.alone && atWork.pictures + atWork.facts === 0) : (atWork[job.line] >= MOST[job.line] || inUse.has(job.key))) continue;
    waiting.splice(i, 1);
    i -= 1;
    atWork[job.line] += 1;
    inUse.add(job.key);
    job.go();
  }
}

/** The key a page is kept by. @param {string} url @param {number} w @param {string} version @param {{ w: number, h: number } | null} size */
const keyOf = (url, w, version, size) => `${url}@${w}${size ? `:${size.w}x${size.h}` : ''}#${version}`;

/** Close the page kept for `url` at `w` px and `version`, if one is. */
function forget(/** @type {string} */ url, /** @type {number} */ w, /** @type {string} */ version, /** @type {{ w: number, h: number } | null} */ size) {
  const key = keyOf(url, w, version, size);
  const page = open.get(key);
  open.delete(key);
  // The browser may already have closed this context while a frame was timing out.
  void page?.then((p) => p.close()).catch(() => {});
}

/**
 * An open page for `url` at about `w` px wide (laid out at `size` when it has no size of its own): kept open while its
 * file is the same `version`, the least recently used one closed past KEEP_PAGES.
 */
async function pageFor(/** @type {string} */ url, /** @type {number} */ w, /** @type {string} */ version, /** @type {{ w: number, h: number } | null} */ size, /** @type {boolean} */ pictureOnly) {
  const key = keyOf(url, w, version, size);
  const known = open.get(key);
  if (known) {
    open.delete(key);
    open.set(key, known);
    return known;
  }
  const refused = unopened.get(key);
  if (refused && Date.now() - refused.at < FAILED_KEPT_MS) throw refused.error;
  const starting = started();
  const origin = new URL(url).origin;
  /* a page is 1920 wide (or its clip's size) unless it says otherwise; the device scale makes the capture `w` px
     without a resize */
  /* on black, as the film shows a page with nothing below it (white, the browser's default, hid a white title) */
  const since = Date.now();
  const opening = (async () => {
    const page = await FilmPage.open(await starting, origin, url, { scale: w / (size?.w ?? 1920), ...(size ? { size } : {}), black: true, pictureOnly, waitMs: FRAME_MS, readyMs: FRAME_MS });
    // A card has no use for the decoders of neighbouring shots.
    if ((pictureOnly || process.platform === 'win32') && url.endsWith(`/${FILM_PAGE}`)) {
      await page.page.evaluate(() => {
        const host = Reflect.get(window, 'filmHost');
        if (host) host.stillFrames = true;
      });
    }
    return page;
  })();
  open.set(key, opening);
  opening.then((page) => openedAt.set(page, since), () => {});
  opening.catch((e) => {
    open.delete(key);
    unopened.set(key, { error: e, at: Date.now() });
    if (unopened.size > 100) unopened.delete(unopened.keys().next().value ?? '');
  });
  while (open.size > KEEP_PAGES) {
    /* the one least recently used that neither line is using now (the other line's page may be the oldest) */
    const oldest = [...open.keys()].find((k) => k !== key && !inUse.has(k));
    if (!oldest) break;
    const page = open.get(oldest);
    open.delete(oldest);
    void page?.then((p) => p.close()).catch(() => {});
  }
  return opening;
}

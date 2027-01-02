// @ts-check
/**
 * The app's browser: tabs of the web, each a page of its own in a window of the app's, shown where a project's page
 * leaves room for it (the Browser workbench, which draws the address field and the tabs and says where the page goes).
 * Each window says where it shows a project's tabs (the main window for its page in front, an editor's own window for
 * its one page), and a project's tabs go to the window that last began to show them.
 *
 * A web page is never trusted (the rules are browser-policy.mjs), and is kept apart from everything else the app has:
 *
 *   · its own session (`PARTITION`): cookies, storage and cache of its own, on disk under the app's data, shared with
 *     neither Studio's page nor the person's own browser;
 *   · its own sandboxed process with no preload: no `openfilmNative`, no IPC, no Node. What the app's own pages may
 *     ask (main.mjs `fromPage`) a web page cannot, as it is none of the window's tabs;
 *   · no way to the app's own servers (Studio, the agents' doors), nor from a page of the web to this computer or its
 *     network;
 *   · permissions refused unless the person says so, in a dialog of the system's, site by site;
 *   · a certificate that does not check is an error, with no way round it; no client certificate is ever offered;
 *   · windows a page opens become tabs, a few at a time; links for other apps are the person's to open; a page
 *     cannot keep its tab from leaving or closing;
 *   · a download goes where the person picks, a file that can run is said to be one first, and every file kept is
 *     marked as come from the web, so the system checks it before it is first opened.
 *
 * Tabs belong to a project: each project's page shows its own, and an agent working in a project drives only those
 * (browser-door.mjs). A tab an agent drives says so (`drivenBy`), and the person can take it over (`takeOver`).
 * What a tab shows of itself (its address, its title, whether it loads) is read here from the tab, never taken
 * from its page.
 *
 * Something of a page is kept in the Library from the page itself (`keep`, browser-keep.mjs): by the workbench's button,
 * the page's right click, or the button on a picture, which is there only while no agent drives the tab.
 */
import { BaseWindow, Menu, WebContentsView, app, clipboard, dialog, nativeImage, nativeTheme, session, shell, systemPreferences } from 'electron';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { previewScheme, previewResponse } from './chat-file.mjs';
import { createWriteStream, mkdirSync, readFileSync, writeFile, writeFileSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { TILE_ICON, bookmarkIcon, bookmarkable, downloadName, googleSignIn, iconSize, manifestIcons, pageIcons, withBookmarkIcon, isLocalHost, navigation, permission, permissionKeys, popupGate, readAnswers, readBookmarks, request, riskyDownload, shownAddress, siteNameIn, siteOf, typedAddress, withBookmark } from './browser-policy.mjs';
import { browserIdentity, signingIn } from './browser-signin.mjs';
import { keepWords } from 'openfilm/kernel/i18n/page-keep';
import { videoAddress } from 'openfilm/kernel/page-finds';
import { BROWSER_WORDS } from './i18n/browser.mjs';
import { keepSettings, keepingOf } from './browser-keep.mjs';
import { installedBrowsers, launchProfile, profileAddress } from './profile-browser.mjs';
import { lookThrough } from './web-look.mjs';
import { recorderOf } from './web-recorder.mjs';
import { FOOT, SIDE, watchThrough } from './web-watch.mjs';

export const PARTITION = 'persist:openfilm-browser';
/** the most tabs a project has */
const MOST_TABS = 12;
/** the downloads a project's page is told of, the newest last */
const DOWNLOADS_KEPT = 6;
/** how long after an agent's last action its tab still says it drives it */
const DRIVEN_MS = 12_000;
/** the size a tab's page has until a workbench shows it somewhere (an agent may read and draw it before that) */
const FIRST_BOUNDS = { x: 0, y: 0, width: 1280, height: 800 };
const mac = process.platform === 'darwin';
/** the most a site's icon may weigh, for its tab; and one looked at for its bookmark's tile (a touch icon, larger) */
const ICON_MAX = 64 * 1024;
const SITE_ICON_MAX = 512 * 1024;
/** the most of a page read for the icons its head names, and of the manifest it names */
const PAGE_HEAD_MAX = 256 * 1024;
const MANIFEST_MAX = 64 * 1024;
/** the most icons fetched for one bookmark's tile */
const ICONS_TRIED = 8;
/** the most a picture kept from a page may weigh, and how long it may take */
const PICTURE_MAX = 80 * 1024 * 1024;
const PICTURE_MS = 60_000;
/** the most a video played for an agent may weigh, where it is a plain file; and how long nothing more of it may come */
const FILM_MAX = 600 * 1024 * 1024;
const FILM_MS = 20_000;
/** how long a right click waits to hear what is there to be kept; and how soon after what was asked over a page went the
    button pressed is the press that put it away (ms) */
const KEEP_MENU_MS = 250;
const PUT_AWAY_MS = 300;

/**
 * What a page tells the site it asks for a file: itself, or to another site only where it is (a request that says more
 * is given up before it is sent). @param {string} page @param {string} url
 */
const refererOf = (page, url) => { const at = new URL(page), to = new URL(url); return at.origin === to.origin ? `${at.origin}${at.pathname}${at.search}` : `${at.origin}/`; };
/**
 * An image of the web, fetched in the browser's own session as a page would fetch it: its type and bytes, if it is an
 * image of at most `max` bytes; else null. `page`: the page it is on, for a site that gives it to its own only.
 * @param {import('electron').Session} ses @param {string} url @param {number} max
 * @param {{ page?: string, ms?: number }} [o]
 * @returns {Promise<{ type: string, buf: Buffer } | null>}
 */
async function fetchImage(ses, url, max, { page, ms = 8000 } = {}) {
  try {
    const res = await ses.fetch(url, { signal: AbortSignal.timeout(ms), ...(page ? { headers: { referer: refererOf(page, url) } } : {}) });
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!res.ok || !type.startsWith('image/') || Number(res.headers.get('content-length') ?? 0) > max || !res.body) return null;
    const reader = res.body.getReader();
    /** @type {Uint8Array[]} */
    const parts = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) { void reader.cancel(); return null; }
      parts.push(value);
    }
    return size ? { type, buf: Buffer.concat(parts) } : null;
  } catch { return null; }
}

/** What a film's first bytes say it is: its ending, or '' for what is none (a list of parts to play, words). @param {Uint8Array} head */
const filmEnd = (head) => {
  if (head.length > 11 && String.fromCharCode(...head.subarray(4, 8)) === 'ftyp') return '.mp4';
  return head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3 ? '.webm' : '';
};
/**
 * A video that is a plain file of the web, got in the browser's own session the way the page `of` that plays it gets
 * it: where it is kept, beside `file` with its own ending, or null when it is not to be had like that.
 * @param {import('electron').Session} ses @param {string} url @param {string} of @param {string} file
 * @param {{ signal: AbortSignal, told: (share: number) => void }} o
 * @returns {Promise<string | null>}
 */
async function fetchFilm(ses, url, of, file, { signal, told }) {
  const late = new AbortController();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const comes = () => { clearTimeout(timer); timer = setTimeout(() => late.abort(), FILM_MS); };
  /** @type {import('node:fs').WriteStream | null} */
  let out = null;
  let at = '', whole = false;
  try {
    comes();
    const res = await ses.fetch(url, { signal: AbortSignal.any([signal, late.signal]), headers: { referer: refererOf(of, url), range: 'bytes=0-' } });
    const all = Number(res.headers.get('content-length') ?? 0);
    if (!res.ok || !res.body || all > FILM_MAX) { void res.body?.cancel(); return null; }
    const reader = res.body.getReader();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      comes();
      if (!out) {
        const end = filmEnd(value);
        if (!end) { void reader.cancel(); return null; }
        at = `${file}${end}`;
        out = createWriteStream(at);
        out.on('error', () => late.abort());
      }
      size += value.length;
      if (size > FILM_MAX) { void reader.cancel(); return null; }
      if (!out.write(value)) await new Promise((on) => { const go = () => on(undefined); out?.once('drain', go); late.signal.addEventListener('abort', go, { once: true }); });
      if (all) told(Math.min(1, size / all));
    }
    whole = size > 0 && (!all || size >= all);
    return whole ? at : null;
  } catch { return null; } finally {
    clearTimeout(timer);
    if (out) await new Promise((closed) => { if (out?.destroyed) closed(undefined); else out?.end(() => closed(undefined)); });
    if (at && !whole) await rm(at, { force: true }).catch(() => {});
  }
}

/**
 * Text of the web (a page's head, a manifest), fetched in the browser's session with no cookies sent: its type, the
 * address it came from after any redirect, and at most `max` bytes of it (what came before that, if it is longer).
 * @param {import('electron').Session} ses @param {string} url @param {number} max @param {string} accept
 * @returns {Promise<{ type: string, url: string, text: string } | null>}
 */
async function fetchText(ses, url, max, accept) {
  try {
    const res = await ses.fetch(url, { signal: AbortSignal.timeout(8000), credentials: 'omit', headers: { accept } });
    if (!res.ok || !res.body) return null;
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const reader = res.body.getReader();
    /** @type {Uint8Array[]} */
    const parts = [];
    let size = 0;
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
    }
    if (size >= max) void reader.cancel();
    return { type, url: res.url || url, text: new TextDecoder().decode(Buffer.concat(parts).subarray(0, max)) };
  } catch { return null; }
}

/** The size in px of an icon kept as a data: address (iconSize), 0 if none. @param {string | null | undefined} icon */
function iconSizeOf(icon) {
  const data = icon && /^data:([^;,]*);base64,(.*)$/s.exec(icon);
  return data ? iconSize(Buffer.from(data[2], 'base64'), data[1]) : 0;
}

/**
 * A site's icon as a data: address, for its tab: the app's page shows it, and loads nothing of the web itself. Fetched
 * in the tab's own session, as the page would; an image of at most ICON_MAX, else null.
 * @param {Electron.WebContents} page @param {string} url @returns {Promise<string | null>}
 */
async function iconOf(page, url) {
  if (url.startsWith('data:')) return /^data:image\//i.test(url) && url.length <= ICON_MAX * 1.4 ? url : null;
  const got = await fetchImage(page.session, url, ICON_MAX);
  return got ? `data:${got.type};base64,${got.buf.toString('base64')}` : null;
}

/**
 * The best icon a site has, for its bookmark's tile, as a browser finds it: those its page's head names (its icons and
 * touch icons, with the sizes they say; browser-policy pageIcons), its manifest's when they say nothing large enough,
 * those the open tab was told of (`named`), its touch icon (the one a phone's home screen shows, usually 180 px) and
 * favicon.ico at the site's root, and last, on a home page, the square picture it names as its image (Google's logo).
 * The largest is kept, one larger than the tile made the tile's size; the looking stops at one as large as the tile.
 * A data: address a bookmark may keep (browser-policy bookmarkIcon) and its size in px, or null.
 * @param {import('electron').Session} ses @param {string} address @param {string[]} [named]
 * @returns {Promise<{ icon: string, size: number } | null>}
 */
async function siteIcon(ses, address, named = []) {
  let origin;
  try { origin = new URL(address).origin; } catch { return null; }
  const page = await fetchText(ses, address, PAGE_HEAD_MAX, 'text/html');
  const said = page && /html/.test(page.type) ? pageIcons(page.text, page.url) : { icons: [], manifest: null };
  let icons = said.icons.filter((i) => !i.square);
  if (said.manifest && !icons.some((i) => i.size >= TILE_ICON)) {
    const manifest = await fetchText(ses, said.manifest, MANIFEST_MAX, 'application/manifest+json, application/json');
    try { if (manifest) icons = [...manifestIcons(JSON.parse(manifest.text), manifest.url), ...icons]; } catch { /* not JSON */ }
  }
  /** @type {Map<string, boolean>} each address, and whether it is taken only if square */
  const asked = new Map();
  for (const url of [...icons.map((i) => i.url), ...named.filter((u) => /^https?:\/\//i.test(u)), `${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`]) if (!asked.has(url)) asked.set(url, false);
  for (const icon of said.icons) if (icon.square && !asked.has(icon.url)) asked.set(icon.url, true);
  /** @type {{ icon: string, size: number } | null} */
  let best = null;
  for (const [url, square] of [...asked].slice(0, ICONS_TRIED)) {
    const got = await fetchImage(ses, url, SITE_ICON_MAX);
    const size = got ? iconSize(got.buf, got.type) : 0;
    if (!got || size <= (best?.size ?? 0)) continue;
    const image = Number.isFinite(size) ? nativeImage.createFromBuffer(got.buf) : null;
    const { width, height } = image && !image.isEmpty() ? image.getSize() : { width: 0, height: 0 };
    /* a page's picture is its icon only when it is square, as a logo is */
    if (square && (!width || width !== height)) continue;
    let icon = `data:${got.type};base64,${got.buf.toString('base64')}`;
    /* a picture larger than the tile is drawn at the tile's size */
    if (image && width && size > TILE_ICON) {
      icon = `data:image/png;base64,${image.resize(width >= height ? { width: TILE_ICON, quality: 'best' } : { height: TILE_ICON, quality: 'best' }).toPNG().toString('base64')}`;
    }
    if (bookmarkIcon(icon)) best = { icon, size: Math.min(size, TILE_ICON) };
    if (best && best.size >= TILE_ICON) break;
  }
  return best;
}

/**
 * @typedef {import('electron').BaseWindow} Win
 * @typedef {{ id: string, view: WebContentsView, host: Win | null, title: string, icon: string | null, named: string[], loading: boolean, typed: string | null,
 *   failed: { code: number | 'refused', text: string, address: string } | null, crashed: boolean, shown: boolean,
 *   refusedHere: Set<string>, driver: { name: string, timer: ReturnType<typeof setTimeout> } | null, held: boolean,
 *   control: AbortController, input: { until: number, signal: AbortSignal } | null,
 *   keep: ReturnType<typeof keepingOf>, keeping: 'reading' | 'asking' | 'taking' | null, asked: number, ready: boolean }} Tab
 * @typedef {{ tabs: Tab[], active: string | null, may: (tabsNow: number) => boolean,
 *   downloads: Array<{ id: string, name: string, state: string, received: number, total: number, path: string | null }> }} Project
 * @typedef {{ x: number, y: number, width: number, height: number }} Bounds
 */

/**
 * @param {{
 *   window: () => Win | null,
 *   dataDir: string,
 *   ownOrigins: () => string[],
 *   language: () => string,
 *   productName: string,
 *   tell: (projectId: string) => void,
 *   focusAddress?: (projectId: string, window: Win | null) => void,
 *   library?: { ask: (path: string, how?: { method?: string, body?: unknown, bytes?: Uint8Array }) => Promise<any>, changed: () => void, open: (projectId: string, paths: string[]) => void, follow: (projectId: string, address: string) => void },
 *   log?: (line: string) => void,
 * }} o
 *   `library`: Studio's service, asked as its own pages ask it; that there is something new in the Library; the Library
 *   with these files of it shown
 */
export function createBrowser(o) {
  const log = o.log ?? (() => {});
  const dir = join(o.dataDir, 'browser');
  const answersFile = join(dir, 'permissions.json');
  /** what the person answered, site by site */
  let answers = readAnswers((() => { try { return JSON.parse(readFileSync(answersFile, 'utf8')); } catch { return null; } })());
  const keepAnswers = () => {
    try { mkdirSync(dir, { recursive: true }); writeFileSync(answersFile, `${JSON.stringify(answers, null, 1)}\n`); } catch (error) { log(`browser: answers not kept (${error instanceof Error ? error.message : error})\n`); }
  };
  const bookmarksFile = join(dir, 'bookmarks.json');
  /** the pages the person bookmarked, newest first: each project's new tab shows them, as a browser's does */
  let bookmarks = readBookmarks((() => { try { return JSON.parse(readFileSync(bookmarksFile, 'utf8')); } catch { return null; } })());
  const keepBookmarks = () => {
    try { mkdirSync(dir, { recursive: true }); writeFileSync(bookmarksFile, `${JSON.stringify(bookmarks, null, 1)}\n`); } catch (error) { log(`browser: bookmarks not kept (${error instanceof Error ? error.message : error})\n`); }
  };
  /** how something of a page is kept, the same for every tab */
  const kept = keepSettings(join(dir, 'keep.json'), log);
  const words = () => BROWSER_WORDS[/** @type {keyof typeof BROWSER_WORDS} */ (o.language())] ?? BROWSER_WORDS.en;
  const browsers = installedBrowsers();

  /** @type {Map<string, Project>} */
  const projects = new Map();
  /** a tab and its project, by its page's id */
  /** @type {Map<number, { projectId: string, tab: Tab }>} */
  const byContents = new Map();
  /** One file per preview tab. No project URL, disk path or Studio key in the address.
   * @type {Map<string, { owner: number, root: string, path: string }>} */
  const previews = new Map();
  /** the pages looked at out of sight (`look`), which are nobody's tab: whatever one asks for, it is refused; each with
      what follows when it was sent to something that is no page */
  /** @type {Map<number, () => void>} */
  const aside = new Map();
  /** where each window shows a project's tab, as its page in front last said (no bounds: nowhere); `at` orders them
      by when each began to show it: where two windows say so of one project, the later has its tabs */
  /** @type {Map<Win, { projectId: string | null, bounds: Bounds | null, at: number }>} */
  const placed = new Map();
  let placedAt = 0;
  /** the size a tab was last shown at: a new tab's page is laid out at it before it is first shown */
  let lastBounds = FIRST_BOUNDS;
  /** dialogs open now, by what they ask: a page asking again while one is up gets that one's answer */
  /** @type {Map<string, Promise<{ allow: boolean, remember: boolean }>>} */
  const asking = new Map();

  const projectOf = (/** @type {string} */ projectId) => {
    let p = projects.get(projectId);
    if (!p) projects.set(projectId, p = { tabs: [], active: null, may: popupGate({ most: MOST_TABS }), downloads: [] });
    return p;
  };
  const tabOf = (/** @type {string} */ projectId, /** @type {string | null | undefined} */ tabId) => {
    const p = projects.get(projectId);
    return p?.tabs.find((t) => t.id === (tabId ?? p.active)) ?? null;
  };
  /** the window that shows a project's tabs now (none: the main window), the one its dialogs are on */
  const windowOf = (/** @type {string} */ projectId) => {
    /** @type {{ w: Win, at: number } | null} */
    let latest = null;
    for (const [w, p] of placed) if (p.projectId === projectId && p.bounds && !w.isDestroyed() && (!latest || p.at > latest.at)) latest = { w, at: p.at };
    return latest?.w ?? o.window();
  };
  const shownSomewhere = (/** @type {string} */ projectId) => [...placed].some(([w, p]) => p.projectId === projectId && p.bounds !== null && !w.isDestroyed());
  /** a tab's page into a window, out of the one it was in */
  function attach(/** @type {Tab} */ tab, /** @type {Win | null} */ w) {
    if (!w || w.isDestroyed() || tab.host === w) return;
    try { if (tab.host && !tab.host.isDestroyed()) tab.host.contentView.removeChildView(tab.view); } catch { /* that window is gone */ }
    tab.host = null;
    try { w.contentView.addChildView(tab.view); tab.host = w; } catch { /* no window */ }
  }
  /** a tab that has been nowhere yet: a new tab's page, which a page asked for next is opened in */
  const blank = (/** @type {Tab} */ tab) => !tab.typed && !tab.failed && !tab.loading && !tab.crashed && !tab.view.webContents.isDestroyed() && tab.view.webContents.getURL() === '';
  /* ── telling the project's page, once for all that changed in a turn of the loop ── */
  const told = new Set();
  function tell(/** @type {string} */ projectId) {
    if (told.has(projectId)) return;
    told.add(projectId);
    setImmediate(() => { told.delete(projectId); try { o.tell(projectId); } catch { /* its page is gone */ } });
  }

  /* ── the session: made once, with the first tab ── */
  /** @type {import('electron').Session | null} */
  let ses = null;
  /** @type {ReturnType<typeof browserIdentity>} */
  let setIdentity;
  function theSession() {
    if (ses) return ses;
    ses = session.fromPartition(PARTITION);
    ses.protocol.handle(previewScheme.scheme, request => {
      const file = previews.get(new URL(request.url).hostname);
      return file ? previewResponse(file, request, o.language()) : new Response(null, { status: 404 });
    });
    setIdentity = browserIdentity(ses);
    ses.setPermissionRequestHandler((contents, name, callback, details) => {
      decide(contents, name, details).then(callback, (error) => { log(`browser: ${name} not decided (${error instanceof Error ? error.message : error})\n`); callback(false); });
    });
    ses.setPermissionCheckHandler((contents, name, origin, details) => {
      const entry = contents ? byContents.get(contents.id) : null;
      if (!entry || !contents || contents.isDestroyed()) return false;
      const page = pageOf(contents, origin || details.requestingUrl || '', details.isMainFrame);
      const verdict = permission(name, page);
      if (verdict !== 'ask') return verdict === 'allow';
      return permissionKeys(name, details).every((key) => answers[page.site ?? '']?.[key] === 'allow');
    });
    /* USB, HID and serial devices: none, to any page */
    ses.setDevicePermissionHandler(() => false);
    ses.webRequest.onBeforeRequest((details, callback) => {
      if (details.url.startsWith(`${previewScheme.scheme}:`)) {
        const url = new URL(details.url);
        const file = previews.get(url.hostname);
        const allowed = file && file.owner === details.webContentsId && details.method === 'GET'
          && (url.pathname === '/' ? details.resourceType === 'mainFrame' : url.pathname === '/content' && ['image', 'media'].includes(details.resourceType));
        callback({ cancel: !allowed });
        return;
      }
      const page = details.webContents && !details.webContents.isDestroyed() ? details.webContents.getURL() : '';
      const verdict = request({ url: details.url, type: details.resourceType, top: page || details.referrer || null, own: o.ownOrigins() });
      if (verdict === 'block') { callback({ cancel: true }); return; }
      /* form.submit() bypasses the submit event. Stop delayed navigations from a cancelled action too. */
      if (details.method === 'POST' && (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame')) {
        const entry = typeof details.webContentsId === 'number' ? byContents.get(details.webContentsId) : null;
        const input = entry?.tab.input;
        if (entry && input && input.until > Date.now() && (input.signal.aborted || projects.get(entry.projectId)?.active !== entry.tab.id)) {
          callback({ cancel: true });
          return;
        }
      }
      callback({ cancel: false });
    });
    ses.on('will-download', (event, item, contents) => download(event, item, contents));
    return ses;
  }

  /** Who asks: the site, whether it is the tab's own page (not a frame of another site inside it), and how it came. */
  function pageOf(/** @type {import('electron').WebContents} */ contents, /** @type {string} */ asker, /** @type {boolean | undefined} */ isMainFrame) {
    const top = contents.getURL();
    const site = siteOf(asker || top);
    const state = shownAddress(top).state;
    return { site, mainFrame: isMainFrame !== false && site === siteOf(top), secure: state === 'secure' || state === 'local' };
  }

  /** Whether a page gets what it asks for (browser-policy.mjs `permission`), asking the person when it is theirs to say. */
  async function decide(/** @type {import('electron').WebContents | null} */ contents, /** @type {string} */ name, /** @type {any} */ details) {
    const entry = contents ? byContents.get(contents.id) : null;
    if (!entry || !contents || contents.isDestroyed()) return false;
    /* a link for another app: Chromium never opens it; the person is asked, and the system opens it */
    if (name === 'openExternal') { void openOutside(String(details?.externalURL ?? ''), contents); return false; }
    const page = pageOf(contents, details?.requestingUrl ?? '', details?.isMainFrame);
    const verdict = permission(name, page);
    if (verdict !== 'ask' || !page.site) return verdict === 'allow';
    const site = page.site;
    const current = () => !contents.isDestroyed() && byContents.get(contents.id) === entry && siteOf(contents.getURL()) === site;
    const keys = permissionKeys(name, details ?? {});
    if (keys.some((key) => answers[site]?.[key] === 'deny' || entry.tab.refusedHere.has(key))) return false;
    const open = keys.filter((key) => answers[site]?.[key] !== 'allow');
    if (open.length) {
      const answer = await ask(site, open, windowOf(entry.projectId));
      if (!current()) return false;
      if (answer.remember) { for (const key of open) (answers[site] ??= {})[key] = answer.allow ? 'allow' : 'deny'; keepAnswers(); }
      /* refused without "remember": this page is not asked again until it goes somewhere else */
      else if (!answer.allow) for (const key of open) entry.tab.refusedHere.add(key);
      if (!answer.allow) return false;
    }
    return await systemAccess(keys) && current();
  }

  /** The person asked, in the system's own dialog on the window that shows the tab; closing it is a no. */
  function ask(/** @type {string} */ site, /** @type {string[]} */ keys, /** @type {Win | null} */ win) {
    const what = keys.includes('camera') && keys.includes('microphone') ? 'camera+microphone' : keys[0];
    const id = `${site} ${what}`;
    const open = asking.get(id);
    if (open) return open;
    const w = words();
    const host = shownAddress(site).host;
    const options = {
      type: /** @type {const} */ ('question'), title: o.productName, message: (w.ask[/** @type {keyof typeof w.ask} */ (what)] ?? w.ask.notifications).replaceAll('{host}', host), detail: site,
      buttons: [w.allow, w.deny], defaultId: 1, cancelId: 1, noLink: true, checkboxLabel: w.remember, checkboxChecked: false,
    };
    const answered = (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
      .then(({ response, checkboxChecked }) => ({ allow: response === 0, remember: checkboxChecked }), () => ({ allow: false, remember: false }))
      .finally(() => asking.delete(id));
    asking.set(id, answered);
    return answered;
  }

  /** The camera and the microphone are the system's to give the app first (macOS asks the person once). */
  async function systemAccess(/** @type {string[]} */ keys) {
    if (!mac) return true;
    for (const key of keys) {
      if (key !== 'camera' && key !== 'microphone') continue;
      if (!await systemPreferences.askForMediaAccess(key).catch(() => false)) return false;
    }
    return true;
  }

  /** A link for another app (mail, a phone number): opened by the system once the person says so. */
  async function openOutside(/** @type {string} */ address, /** @type {import('electron').WebContents} */ contents) {
    if (navigation(address) !== 'outside' || contents.isDestroyed()) return;
    const id = `outside ${address}`;
    if (asking.has(id)) return;
    const w = words();
    const entry = byContents.get(contents.id);
    const win = entry ? windowOf(entry.projectId) : o.window();
    const options = { type: /** @type {const} */ ('question'), title: o.productName, message: w.outside, detail: address.length > 300 ? `${address.slice(0, 300)}…` : address, buttons: [w.open, w.cancel], defaultId: 1, cancelId: 1, noLink: true };
    const answered = (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)).then(({ response }) => ({ allow: response === 0, remember: false }), () => ({ allow: false, remember: false })).finally(() => asking.delete(id));
    asking.set(id, answered);
    if ((await answered).allow) void shell.openExternal(address).catch(() => {});
  }

  /** A download: where the person picks; a file that can run only once they said to keep it. */
  function download(/** @type {import('electron').Event} */ event, /** @type {import('electron').DownloadItem} */ item, /** @type {import('electron').WebContents | undefined} */ contents) {
    const entry = contents ? byContents.get(contents.id) : null;
    if (!entry) { event.preventDefault(); if (contents) aside.get(contents.id)?.(); return; }
    const name = downloadName(item.getFilename());
    if (riskyDownload(name)) {
      const w = words();
      const host = shownAddress(item.getURL()).host || shownAddress(contents?.getURL() ?? '').host;
      const options = { type: /** @type {const} */ ('warning'), title: o.productName, message: w.risky.replaceAll('{name}', name), detail: w.riskyDetail.replaceAll('{host}', host), buttons: [w.keep, w.discard], defaultId: 1, cancelId: 1, noLink: true };
      const win = windowOf(entry.projectId);
      /* answered before the download goes on: it is decided here or not at all */
      if ((win ? dialog.showMessageBoxSync(win, options) : dialog.showMessageBoxSync(options)) !== 0) { event.preventDefault(); return; }
    }
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), name) });
    const p = projectOf(entry.projectId);
    const row = { id: randomUUID(), name, state: 'progressing', received: 0, total: item.getTotalBytes(), path: /** @type {string | null} */ (null) };
    p.downloads.push(row);
    if (p.downloads.length > DOWNLOADS_KEPT) p.downloads.shift();
    const update = (/** @type {string} */ state) => {
      Object.assign(row, { state, received: item.getReceivedBytes(), total: item.getTotalBytes(), path: item.getSavePath() || null, name: item.getSavePath() ? downloadName(item.getSavePath().split(/[\\/]/).pop() ?? name) : name });
      tell(entry.projectId);
    };
    item.on('updated', (_event, state) => update(state));
    item.once('done', (_event, state) => {
      const path = item.getSavePath();
      if (state === 'completed' && path) markFromWeb(path, item.getURL(), () => update(state));
      else update(state);
    });
    tell(entry.projectId);
  }

  /**
   * A file kept from the web is marked as one, as a browser marks it: macOS then checks it before it first runs
   * (Gatekeeper's quarantine), Windows warns before it is opened (the Internet zone). Electron's own downloads carry
   * no such mark (bench/browser.test.mjs looks). `then` is called once it is marked, or could not be.
   */
  function markFromWeb(/** @type {string} */ path, /** @type {string} */ address, /** @type {() => void} */ then) {
    if (mac) {
      const agent = o.productName.replace(/[;\n]/g, ' ');
      execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};${agent};`, path], (error) => {
        if (error) log(`browser: download not marked (${error.message})\n`);
        then();
      });
    } else if (process.platform === 'win32') {
      writeFile(`${path}:Zone.Identifier`, `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${siteOf(address) ?? 'about:internet'}\r\n`, (error) => {
        if (error) log(`browser: download not marked (${error.message})\n`);
        then();
      });
    } else then();
  }

  /* no certificate of the person's is ever offered to a site (Electron would send the first one it finds) */
  app.on('select-client-certificate', (event, contents, _url, _list, callback) => {
    if (contents && !byContents.has(contents.id) && !aside.has(contents.id)) return;
    event.preventDefault();
    /** @type {(certificate?: import('electron').Certificate) => void} */ (callback)();
  });
  /* a certificate that does not check is refused, here said outright (it is also what Electron does unasked) */
  app.on('certificate-error', (event, contents, _url, _error, _certificate, callback) => {
    if (!byContents.has(contents.id) && !aside.has(contents.id)) return;
    event.preventDefault();
    callback(false);
  });

  /** what a page of the web is given and what it is not: the same for a tab and for one looked at out of sight */
  const guarded = () => /** @type {const} */ ({
    session: theSession(),
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    plugins: false,
    navigateOnDragDrop: false,
    safeDialogs: true,
    spellcheck: false,
    enableWebSQL: false,
    autoplayPolicy: 'document-user-activation-required',
    devTools: !app.isPackaged,
  });

  /* ── a page looked at out of sight ── */
  /** the one looked at now: the next ends it @type {AbortController | null} */
  let looking = null;
  /** Whether a page of the web is one the app looks at by itself: never one of this computer or its network. @param {string} address */
  const ofTheWeb = (address) => {
    if (googleSignIn(address) || navigation(address) !== 'load' || request({ url: address, type: 'mainFrame', own: o.ownOrigins() }) === 'block') return false;
    try { return !isLocalHost(new URL(address).hostname); } catch { return false; }
  };
  /**
   * A page nobody sees or hears, for an address of the web: in a window that is never shown, without a sound, a dialog
   * or a download, and nowhere but on the web. `giveUp`: it was sent somewhere else, or to a file, before there was
   * anything of it; or the app's own window is gone, which this one does not keep open.
   * @param {{ width: number, height: number }} size @param {() => void} giveUp @param {{ drawn?: boolean }} [how] `drawn`: off the screen, by the app itself
   */
  function unseen({ width, height }, giveUp, { drawn = false } = {}) {
    /* a page drawn off the screen is as large as the window it is in, and in none it is laid out in no room at all,
       where nothing that waits to be in view ever comes */
    const room = new BaseWindow({ show: false, width, height, frame: false, focusable: false, skipTaskbar: true });
    const view = new WebContentsView({ webPreferences: { ...guarded(), offscreen: drawn, disableDialogs: true, devTools: false, ...(drawn ? {} : { backgroundThrottling: false }) } });
    room.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width, height });
    const page = view.webContents;
    let came = false;
    page.on('did-navigate', () => { came = true; });
    const nowhere = () => { if (!came) giveUp(); };
    const id = page.id;
    aside.set(id, nowhere);
    page.once('destroyed', () => { aside.delete(id); });
    const main = o.window();
    main?.once('closed', giveUp);
    page.setAudioMuted(true);
    page.setWebRTCIPHandlingPolicy('default_public_interface_only');
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    const stay = (/** @type {{ preventDefault: () => void }} */ event, /** @type {string} */ url) => { if (ofTheWeb(url)) return; event.preventDefault(); nowhere(); };
    page.on('will-navigate', stay);
    page.on('will-redirect', (event, url, _inPage, isMainFrame) => { if (isMainFrame) stay(event, url); });
    page.on('will-attach-webview', (event) => event.preventDefault());
    page.on('will-prevent-unload', (event) => event.preventDefault());
    page.on('select-bluetooth-device', (event, _devices, callback) => { event.preventDefault(); callback(''); });
    return {
      page, room,
      close() {
        if (main && !main.isDestroyed()) main.removeListener('closed', giveUp);
        if (!page.isDestroyed()) page.close({ waitForBeforeUnload: false });
        if (!room.isDestroyed()) room.destroy();
      },
    };
  }
  /** What a page of the web has once it has drawn itself (web-look.mjs), or null. @param {string} address */
  async function lookAt(address) {
    looking?.abort();
    looking = null;
    if (!ofTheWeb(address)) return null;
    const mine = looking = new AbortController();
    const { page, close } = unseen(FIRST_BOUNDS, () => mine.abort(), { drawn: true });
    page.setFrameRate(20);
    try { return await lookThrough(page, address, { signal: mine.signal }); } catch (error) {
      log(`browser: a page could not be looked at (${error instanceof Error ? error.message : error})\n`);
      return null;
    } finally {
      if (looking === mine) looking = null;
      close();
    }
  }

  /* ── a video played through out of sight ── */
  /** those played now, by what each was asked for under: more than one agent may wait for one @type {Map<string, AbortController>} */
  const watching = new Map();
  /** where one is until it was taken apart: what was left there when the app last ended goes */
  const played = join(dir, 'played');
  void rm(played, { recursive: true, force: true }).catch(() => {});
  /**
   * The video of a page of the web, for an agent to learn from: played through once (web-watch.mjs) and taken apart by
   * Studio (studio/server/watched.mjs), or why not. `told` hears how far it is (host.ts HostWatching).
   * @param {string} address @param {(now: Record<string, unknown> & { do: string }) => void} told @param {string} [as] what it is given up by (`watchAway`)
   * @returns {Promise<{ failed: string } | Record<string, unknown>>}
   */
  async function watchAt(address, told, as = address) {
    watching.get(as)?.abort();
    if (!ofTheWeb(address) || !o.library) return { failed: 'away' };
    const mine = new AbortController();
    watching.set(as, mine);
    const { signal } = mine;
    const { page, room, close } = unseen({ width: SIDE, height: SIDE + FOOT }, () => mine.abort());
    const file = join(played, randomUUID());
    try {
      await mkdir(played, { recursive: true });
      const got = await watchThrough(page, address, {
        signal, record: (film) => recorderOf(page, room, `${file}.webm`, { w: SIDE, h: SIDE + FOOT, film, log }),
        take: async (at, of, share) => (ofTheWeb(at) ? fetchFilm(theSession(), at, of, file, { signal, told: share }) : null),
        now(is) {
          if (is.do !== 'seen') { told(is); return; }
          const { url, title, site, by, video } = is.finds;
          told({ do: 'seen', page: { url, title: video?.title ?? title, site, by: video?.by ?? by, cover: video?.cover, length: video?.length } });
        },
      });
      close();
      if ('failed' in got) return { failed: got.failed };
      told({ do: 'learning' });
      const { finds, w, h } = got;
      return await o.library.ask('/api/watched', { body: { file: got.file, recorded: !got.whole, w, h, asked: address, page: finds?.url ?? address, title: finds?.title, site: finds?.site, by: finds?.video?.by ?? finds?.by, ...(got.part ? { part: true } : {}) } });
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : '';
      if (!signal.aborted) log(`browser: a video could not be played for an agent (${error instanceof Error ? error.message : error})\n`);
      return { failed: signal.aborted ? 'left' : code === 'black' ? 'locked' : 'stopped' };
    } finally {
      if (watching.get(as) === mine) watching.delete(as);
      close();
      for (const name of await readdir(played).catch(() => /** @type {string[]} */ ([]))) if (join(played, name).startsWith(file)) await rm(join(played, name), { force: true }).catch(() => {});
    }
  }

  /**
   * A picture of a page as its site gives it to who is signed in there: its type and bytes, or null. What is on this
   * computer or its network only for a page that is there too, as for the page itself.
   * @param {string} address @param {string} of
   */
  async function pictureOf(address, of) {
    const own = o.ownOrigins();
    const may = (/** @type {string} */ url, /** @type {string} */ type, /** @type {string | null} */ top) => navigation(url) === 'load' && request({ url, type, top, own }) === 'allow';
    if (!may(address, 'image', of)) return null;
    const got = await fetchImage(theSession(), address, PICTURE_MAX, { ms: PICTURE_MS, ...(may(of, 'mainFrame', null) ? { page: of } : {}) });
    return got && { type: got.type, bytes: got.buf };
  }

  /* ── a tab ── */
  /** Keep sign-in manual until another document commits. Never release an
   * explicit takeover when leaving a sign-in page.
   * @param {Tab} tab @param {boolean} on */
  function manualSignIn(tab, on) {
    const page = tab.view.webContents;
    if (signingIn.has(page) === on) return;
    if (on) {
      signingIn.add(page);
      tab.control.abort();
      if (tab.driver) { clearTimeout(tab.driver.timer); tab.driver = null; }
      try { if (page.debugger.isAttached()) page.debugger.detach(); } catch { /* The previous renderer is gone. */ }
    } else {
      signingIn.delete(page);
      tab.title = page.getTitle();
    }
    tab.control = new AbortController();
    if (on || tab.held) tab.control.abort();
  }

  /** The button on the picture under the pointer: on a page that is there, while it is the person who has it. */
  const watch = (/** @type {Tab} */ tab) => {
    const page = tab.view.webContents;
    if (o.library && tab.ready && !page.isDestroyed() && !signingIn.has(page)) void tab.keep.watch(!tab.driver);
  };
  function makeTab(/** @type {string} */ projectId) {
    const view = new WebContentsView({ webPreferences: guarded() });
    view.setVisible(false);
    view.setBackgroundColor('#ffffff');
    /* laid out at the size it will likely be shown at, so what an agent reads and draws of it before is as the person
       will see it; in the window from the start (the one that shows the project's tabs), out of sight */
    view.setBounds(lastBounds);
    const page = view.webContents;
    /** @type {Tab} */
    const tab = {
      id: randomUUID(), view, host: null, title: '', icon: null, named: [], loading: false, typed: null, failed: null, crashed: false, shown: false, refusedHere: new Set(), driver: null, held: false,
      control: new AbortController(), input: null,
      keep: keepingOf({
        page, images: nativeImage, settings: kept, language: o.language, dark: () => nativeTheme.shouldUseDarkColors,
        library: o.library ?? { ask: () => Promise.reject(new Error('there is no Library here')), changed() {} },
        picture: async (address, of) => (await pictureOf(address, of))?.bytes ?? null,
        open: (paths) => o.library?.open(projectId, paths),
        follow: (address) => o.library?.follow(projectId, address),
        now: (what) => { if (tab.keeping === what) return; if (tab.keeping === 'asking') tab.asked = Date.now(); tab.keeping = what; tell(projectId); },
      }),
      keeping: null, asked: 0, ready: false,
    };
    attach(tab, windowOf(projectId));
    byContents.set(page.id, { projectId, tab });
    /* calls between people (WebRTC) show a site the address the computer reaches the web by, not those of its network */
    page.setWebRTCIPHandlingPolicy('default_public_interface_only');
    const changed = () => tell(projectId);

    /* a window a page opens is a tab of the same project, or nothing */
    page.setWindowOpenHandler(({ url, disposition }) => {
      const verdict = navigation(url);
      const p = projectOf(projectId);
      if (verdict === 'load' && p.may(p.tabs.length)) setImmediate(() => {
        if (tabOf(projectId, tab.id)) api.open(projectId, url, { front: disposition !== 'background-tab' });
      });
      else if (verdict === 'outside') void openOutside(url, page);
      return { action: 'deny' };
    });
    const guard = (/** @type {{ preventDefault: () => void }} */ event, /** @type {string} */ url) => {
      const verdict = navigation(url);
      if (verdict === 'load') return;
      event.preventDefault();
      if (verdict === 'outside') void openOutside(url, page);
    };
    page.on('will-navigate', (event, url) => guard(event, url));
    page.on('will-redirect', (event, url, _inPage, isMainFrame) => { if (isMainFrame) guard(event, url); });
    page.on('will-attach-webview', (event) => event.preventDefault());
    /* a page cannot hold its tab: one that asks to stay (beforeunload) is left all the same */
    page.on('will-prevent-unload', (event) => event.preventDefault());
    page.on('select-bluetooth-device', (event, _devices, callback) => { event.preventDefault(); callback(''); });
    page.on('did-start-loading', () => { tab.loading = true; changed(); });
    page.on('did-stop-loading', () => {
      tab.loading = false;
      // A redirect, a download or a cancellation can change the final URL.
      // Setting the UA mid-redirect can make Chromium reload the previous page.
      const url = page.getURL();
      setIdentity(page, url);
      if (tab.typed && googleSignIn(tab.typed) && !page.isLoadingMainFrame()) tab.typed = null;
      manualSignIn(tab, googleSignIn(url));
      if (!tab.ready && !tab.failed && bookmarkable(url)) { tab.ready = true; watch(tab); }
      changed();
    });
    page.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      if (googleSignIn(details.url)) manualSignIn(tab, true);
      setIdentity(page, details.url);
      tab.failed = null;
      show();
      changed();
    });
    page.on('did-redirect-navigation', ({ isMainFrame, url }) => {
      if (isMainFrame && googleSignIn(url)) { manualSignIn(tab, true); changed(); }
    });
    page.on('did-navigate', (_event, url) => {
      manualSignIn(tab, googleSignIn(url));
      tab.typed = null; tab.failed = null; tab.crashed = false; tab.ready = false;
      tab.icon = null; tab.named = []; tab.refusedHere.clear(); show(); changed();
    });
    /* the site's icon for its tab, the latest the page names (one asked for before it is let go) */
    let iconAsked = 0;
    page.on('page-favicon-updated', (_event, favicons) => {
      const asked = ++iconAsked;
      tab.named = (favicons ?? []).filter((u) => /^https?:/i.test(u)).slice(0, 6);
      const url = (favicons ?? []).find((u) => /^(https?:|data:image\/)/i.test(u));
      if (url) void iconOf(page, url).then((icon) => {
        if (asked !== iconAsked || page.isDestroyed()) return;
        tab.icon = icon;
        changed();
        /* a bookmark of this page with no icon yet (bookmarked before it came) gets its site's */
        const at = shownAddress(page.getURL()).text;
        if (bookmarks.some((b) => b.url === at && !b.icon)) void findIcon(at, tab.named, icon);
      });
    });
    page.on('did-navigate-in-page', (_event, _url, isMainFrame) => { if (isMainFrame) changed(); });
    page.on('page-title-updated', (_event, title) => {
      const next = String(title).slice(0, 300);
      if (tab.title !== next) { tab.title = next; changed(); }
    });
    page.on('did-fail-load', (_event, code, text, address, isMainFrame) => {
      /* -3: given up for another navigation, or a download */
      if (!isMainFrame || code === -3) return;
      tab.typed = null;
      tab.failed = { code, text: String(text), address: String(address) };
      show();
      changed();
    });
    page.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit') return;
      tab.crashed = true;
      log(`browser: a tab's page is gone (${details.reason})\n`);
      show();
      changed();
    });
    /* Once the person interacts, their own submission must not inherit a stopped agent action. */
    page.on('before-mouse-event', (_event, input) => {
      if (input.type === 'mouseDown' && tab.input?.signal.aborted) tab.input = null;
    });
    page.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && tab.input?.signal.aborted) tab.input = null;
      if (input.type === 'keyDown' && input.key === 'Tab' && input.control && !input.meta && !input.alt && tab.shown) {
        const tabs = projects.get(projectId)?.tabs ?? [];
        const index = tabs.indexOf(tab);
        if (index < 0) return;
        event.preventDefault();
        if (tabs.length === 1) return;
        const next = tabs[(index + (input.shift ? -1 : 1) + tabs.length) % tabs.length];
        api.select(projectId, next.id);
        if (next.shown) next.view.webContents.focus();
        else o.focusAddress?.(projectId, windowOf(projectId));
        return;
      }
      if (input.type !== 'keyDown' || !(mac ? input.meta : input.control) || input.alt) return;
      const act = /** @type {Record<string, (() => void) | undefined>} */ ({
        l: () => o.focusAddress?.(projectId, windowOf(projectId)),
        r: () => api.reload(projectId, tab.id),
        w: () => api.close(projectId, tab.id),
        t: () => { api.open(projectId, null); o.focusAddress?.(projectId, windowOf(projectId)); },
        '[': () => api.back(projectId, tab.id),
        ']': () => api.forward(projectId, tab.id),
      })[input.key.toLowerCase()];
      if (!act || input.shift) return;
      event.preventDefault();
      act();
    });
    page.on('context-menu', async (_event, params) => {
      /* an agent's right click is the page's to answer, not a menu of the app's popping up under the person */
      if (tab.input && !tab.input.signal.aborted && tab.input.until > Date.now()) return;
      const w = words().menu;
      /** @type {import('electron').MenuItemConstructorOptions[]} */
      const items = [];
      items.push(...await keepItems(tab, params.x, params.y));
      if (page.isDestroyed()) return;
      const link = params.linkURL && navigation(params.linkURL) === 'load' ? params.linkURL : null;
      if (link) items.push({ label: w.openLink, click: () => { api.open(projectId, link, { front: false }); } }, { label: w.copyLink, click: () => clipboard.writeText(link) }, { type: 'separator' });
      if (params.mediaType === 'image' && params.srcURL && navigation(params.srcURL) === 'load') items.push({ label: w.copyImage, click: () => clipboard.writeText(params.srcURL) }, { type: 'separator' });
      if (params.isEditable) items.push({ label: w.cut, role: 'cut', enabled: params.editFlags.canCut }, { label: w.copy, role: 'copy', enabled: params.editFlags.canCopy }, { label: w.paste, role: 'paste', enabled: params.editFlags.canPaste }, { type: 'separator' });
      else if (params.selectionText) items.push({ label: w.copy, role: 'copy' }, { type: 'separator' });
      items.push(
        { label: w.back, enabled: page.navigationHistory.canGoBack(), click: () => api.back(projectId, tab.id) },
        { label: w.forward, enabled: page.navigationHistory.canGoForward(), click: () => api.forward(projectId, tab.id) },
        { label: w.reload, click: () => api.reload(projectId, tab.id) },
      );
      Menu.buildFromTemplate(items).popup();
    });
    page.once('destroyed', () => { byContents.delete(page.id); if (tab.driver) clearTimeout(tab.driver.timer); });
    return tab;
  }

  /** What a right click on a page offers to keep of it: the picture there, a video's page. Waited for no longer than is noticed. */
  async function keepItems(/** @type {Tab} */ tab, /** @type {number} */ x, /** @type {number} */ y) {
    /** @type {import('electron').MenuItemConstructorOptions[]} */
    const items = [];
    const page = tab.view.webContents, w = keepWords(o.language()), zoom = page.getZoomFactor() || 1;
    if (!o.library || !tab.ready || signingIn.has(page)) return items;
    const late = new Promise((/** @type {(value: null) => void} */ done) => { setTimeout(done, KEEP_MENU_MS, null).unref(); });
    const [seen, to] = await Promise.all([Promise.race([tab.keep.at(x / zoom, y / zoom), late]), Promise.race([tab.keep.places(), late])]);
    if (seen && to?.places.length) {
      const into = to.places.find((place) => place.path === to.into) ?? to.places[0];
      const plain = (/** @type {string} */ name) => name.replaceAll('&', '&&');
      items.push(
        { label: (w.mark ?? '').replace('{name}', () => plain(into?.name ?? '')), click: () => { void tab.keep.one(seen, into?.path, false); } },
        { label: w.folder, submenu: to.places.filter(place => place.kind !== 'board').map((place) => ({ label: `${'\u2003'.repeat(place.deep)}${plain(place.name)}`, click: () => { void tab.keep.one(seen, place.path); } })) },
      );
      const boards = to.places.filter(place => place.kind === 'board');
      if (boards.length) items.push({ label: w.toBoard, submenu: boards.map(place => ({ label: plain(place.name), click: () => { void tab.keep.one(seen, place.path); } })) });
    }
    if (!page.isDestroyed() && videoAddress(page.getURL())) items.push({ label: w.video, click: () => { void tab.keep.keep('video'); } }, { label: w.follow, click: () => { void tab.keep.keep('follow'); } });
    if (items.length) items.push({ type: 'separator' });
    return items;
  }

  /**
   * Each tab where it belongs: a project's tab in front, in the window that shows that project's tabs, where its page
   * says (moved there from the window it was in); the rest out of sight.
   */
  function show({ raise = false } = {}) {
    /** @type {Map<string, { w: Win, bounds: Bounds, at: number }>} */
    const shownIn = new Map();
    for (const [w, p] of placed) {
      if (!p.projectId || !p.bounds || w.isDestroyed()) continue;
      const was = shownIn.get(p.projectId);
      if (!was || p.at > was.at) shownIn.set(p.projectId, { w, bounds: p.bounds, at: p.at });
    }
    for (const [projectId, p] of projects) {
      const where = shownIn.get(projectId) ?? null;
      for (const tab of p.tabs) {
        /* a tab with no page (a new one, one that failed or crashed) shows nothing: the workbench draws what to say */
        const on = where !== null && tab.id === p.active && !tab.failed && !tab.crashed && !tab.view.webContents.isDestroyed() && tab.view.webContents.getURL() !== '';
        if (on && where) {
          if (tab.host !== where.w) { if (tab.shown) { tab.view.setVisible(false); tab.shown = false; } attach(tab, where.w); }
          tab.view.setBounds(where.bounds);
          lastBounds = where.bounds;
          if (!tab.shown || raise) { where.w.contentView.addChildView(tab.view); tab.view.setVisible(true); tab.shown = true; }
        } else if (tab.shown) { tab.view.setVisible(false); tab.shown = false; }
      }
    }
  }

  function destroy(/** @type {Tab} */ tab) {
    tab.control.abort();
    tab.shown = false;
    try { if (tab.host && !tab.host.isDestroyed()) tab.host.contentView.removeChildView(tab.view); } catch { /* the window is gone */ }
    tab.host = null;
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close({ waitForBeforeUnload: false });
  }

  /** Send a tab to an address the person (or their agent) names; refused ones say so in the tab. */
  function load(/** @type {string} */ projectId, /** @type {Tab} */ tab, /** @type {string} */ address) {
    const page = tab.view.webContents;
    const verdict = navigation(address);
    if (verdict === 'outside') { void openOutside(address, page); return; }
    if (verdict === 'refuse' || request({ url: address, type: 'mainFrame', own: o.ownOrigins() }) === 'block') {
      tab.typed = null;
      tab.failed = { code: 'refused', text: 'refused', address };
      show();
      tell(projectId);
      return;
    }
    tab.typed = address;
    if (googleSignIn(address)) manualSignIn(tab, true);
    tab.failed = null;
    tab.crashed = false;
    void page.loadURL(address).catch(() => { /* said by did-fail-load */ });
    tell(projectId);
  }

  /**
   * A bookmark's icon: its site's best (siteIcon), kept when it is larger than the one it has (`had`, or the one kept),
   * every project's page told. Looked for once a launch for each address.
   */
  const looked = new Set();
  async function findIcon(/** @type {string} */ url, /** @type {string[]} */ named = [], /** @type {string | null} */ had = null) {
    /* the tab's own, till a better one is found */
    if (had && !bookmarks.find((b) => b.url === url)?.icon) {
      const next = withBookmarkIcon(bookmarks, url, had);
      if (next !== bookmarks) { bookmarks = next; keepBookmarks(); for (const id of projects.keys()) tell(id); }
    }
    if (looked.has(url)) return;
    looked.add(url);
    const found = await siteIcon(theSession(), url, named);
    const now = bookmarks.find((b) => b.url === url);
    if (!found || !now || found.size <= iconSizeOf(now.icon)) return;
    const next = withBookmarkIcon(bookmarks, url, found.icon);
    if (next === bookmarks) return;
    bookmarks = next;
    keepBookmarks();
    for (const id of projects.keys()) tell(id);
  }
  /** Each bookmark's icon looked for (one with none, or a small one), once a launch, a few at a time, as a new tab's page shows them. */
  let iconsLooked = false;
  function lookForIcons() {
    if (iconsLooked || !bookmarks.length) return;
    iconsLooked = true;
    const queue = bookmarks.filter((b) => iconSizeOf(b.icon) < TILE_ICON).map((b) => b.url);
    const next = () => { const url = queue.shift(); if (url) void findIcon(url).finally(next); };
    for (let i = 0; i < 3; i++) next();
  }

  const api = {
    /** Toolbar actions belong to the tab the person was looking at when the
     * menu opened. Don't replace a different page after a tab switch.
     * @param {string} projectId @param {string|null} id */
    menu(projectId, id) {
      const win = windowOf(projectId);
      const tab = tabOf(projectId, null);
      if (!win || win.isDestroyed() || !shownSomewhere(projectId) || !tab || tab.id !== id) return false;
      const page = tab.view.webContents;
      const current = () => !win.isDestroyed() && windowOf(projectId) === win && shownSomewhere(projectId)
        && tabOf(projectId, null) === tab && !page.isDestroyed();
      const address = !tab.typed && !tab.failed && !tab.crashed && !signingIn.has(page) && !page.isDestroyed()
        ? profileAddress(page.getURL()) : null;
      const w = words();
      Menu.buildFromTemplate([
        { label: w.newTab, id: 'new-tab', enabled: (projects.get(projectId)?.tabs.length ?? 0) < MOST_TABS,
          click: () => { if (current() && api.open(projectId)) o.focusAddress?.(projectId, win); } },
        { label: w.copyAddress, id: 'copy-address', enabled: !!address,
          click: () => { if (address && current() && !signingIn.has(page) && page.getURL() === address) clipboard.writeText(address); } },
        { type: 'separator' },
        { label: w.signIn, id: 'google-sign-in', click: () => {
          if (current()) api.go(projectId, id, 'https://accounts.google.com/');
        } },
      ]).popup({ window: win });
      return true;
    },
    /** Only the user in an OS menu can send a public page to a browser profile.
     * Neither the renderer nor the agent API chooses the executable or passes a URL.
     * @param {string} projectId @param {string|null} id @param {unknown} destination */
    openWith(projectId, id, destination) {
      const win = windowOf(projectId);
      if (!win || win.isDestroyed() || !shownSomewhere(projectId)) return false;
      const tab = tabOf(projectId, null);
      const address = destination === 'page' && tab && id === tab.id && !tab.typed && !tab.failed && !tab.crashed && !tab.view.webContents.isDestroyed()
          ? profileAddress(tab.view.webContents.getURL()) : null;
      if (!address) return false;
      const w = words();
      const failed = () => dialog.showErrorBox(w.browserFailed, new URL(address).host);
      Menu.buildFromTemplate([
        { label: new URL(address).host.replaceAll('&', '&&'), enabled: false },
        { type: 'separator' },
        ...browsers.map((browser) => ({
          label: browser.name,
          click: () => { void launchProfile(browser, address).catch(failed); },
        })),
        { label: w.defaultBrowser, click: () => { void shell.openExternal(address).catch(failed); } },
      ]).popup({ window: win });
      return true;
    },
    /** A fresh tab, even if the previous one was blank. Only the app can initiate this navigation. */
    openFile(/** @type {string} */ projectId, /** @type {string} */ root, /** @type {string} */ path) {
      const id = api.open(projectId);
      const tab = id && tabOf(projectId, id);
      if (!tab) return false;
      const page = tab.view.webContents;
      const key = randomUUID();
      previews.set(key, { owner: page.id, root, path });
      page.once('destroyed', () => previews.delete(key));
      void page.loadURL(`${previewScheme.scheme}://${key}/`).catch(() => { /* did-fail-load */ });
      return true;
    },
    /** A project's tabs as its page draws them. Every word of it is the app's own reading of the tab. */
    state(/** @type {string} */ projectId, forUpdates = false) {
      const p = projects.get(projectId);
      lookForIcons();
      return {
        projectId,
        active: p?.active ?? null,
        tabs: (p?.tabs ?? []).map((tab) => {
          const page = tab.view.webContents;
          const gone = page.isDestroyed();
          const url = gone ? '' : page.getURL();
          const address = tab.typed ?? tab.failed?.address ?? url;
          /* as shown: a name and password in an address are never kept */
          const preview = url.startsWith(`${previewScheme.scheme}:`) && previews.get(new URL(url).hostname);
          const current = preview ? { text: preview.path, host: '', state: /** @type {const} */ ('local') } : shownAddress(url);
          const at = current.text;
          // Protect pending sign-ins immediately. Identify the site in the
          // toolbar only after the account document has actually committed.
          const accountPage = !gone && !tab.typed && !tab.failed && !tab.crashed && googleSignIn(url);
          const manual = signingIn.has(page) || googleSignIn(address);
          return {
            id: tab.id, title: tab.title, icon: tab.icon, loading: tab.loading, crashed: tab.crashed,
            signingIn: manual, accountPage,
            /* the page it shows may be bookmarked (a web page's), and is */
            bookmarkable: !manual && !tab.failed && bookmarkable(at), bookmarked: bookmarks.some((b) => b.url === at),
            address: address === url ? current : shownAddress(address),
            canOpenWith: !gone && !tab.failed && !tab.crashed && !tab.typed && !!profileAddress(url),
            /* an address refused has no host to show: what was asked for, as text */
            failed: tab.failed ? { code: tab.failed.code, text: tab.failed.text, address: shownAddress(tab.failed.address).text || tab.failed.address.slice(0, 300) } : null,
            back: !gone && page.navigationHistory.canGoBack(), forward: !gone && page.navigationHistory.canGoForward(),
            /* something of the page it shows can be kept in the Library, and whether it is asked what, or on its way */
            keepable: Boolean(o.library) && !manual && !gone && !tab.failed && !tab.crashed && bookmarkable(at), keeping: tab.keeping,
            /* the agent driving it now (its name, as the person knows it), and whether the person took it over */
            driver: tab.driver?.name ?? null, held: tab.held,
          };
        }),
        downloads: (p?.downloads ?? []).map((d) => ({ ...d })),
        // Only the main-process update feed can share this immutable list.
        bookmarks: forUpdates ? bookmarks : bookmarks.map((b) => ({ ...b })),
      };
    },

    /**
     * A new tab of a project, at `text` (an address, or words to search for; none: an empty tab). → its id, or null
     * when the project has as many as it may.
     * @param {string} projectId @param {string | null} [text] @param {{ front?: boolean }} [opts]
     */
    open(projectId, text = null, { front = true } = {}) {
      const p = projectOf(projectId);
      /* a page asked for while the tab in front is a new one that has been nowhere: opened there, as a browser's
         new tab page is replaced by the first page gone to from it */
      const address = text ? typedAddress(text) : null;
      const fresh = front && address ? tabOf(projectId, null) : null;
      if (address && fresh && blank(fresh)) { load(projectId, fresh, address); show(); tell(projectId); return fresh.id; }
      if (p.tabs.length >= MOST_TABS || !o.window()) return null;
      const tab = makeTab(projectId);
      p.tabs.splice(p.active ? p.tabs.findIndex((t) => t.id === p.active) + 1 : p.tabs.length, 0, tab);
      if (front || !p.active) p.active = tab.id;
      if (address) load(projectId, tab, address);
      show();
      tell(projectId);
      return tab.id;
    },
    close(/** @type {string} */ projectId, /** @type {string} */ tabId) {
      const p = projects.get(projectId);
      const at = p?.tabs.findIndex((t) => t.id === tabId) ?? -1;
      if (!p || at < 0) return;
      const [gone] = p.tabs.splice(at, 1);
      if (p.active === tabId) p.active = p.tabs[Math.min(at, p.tabs.length - 1)]?.id ?? null;
      destroy(gone);
      /* the last one closed while the browser is shown: a new tab in its place, as a browser window keeps one */
      if (!p.tabs.length && shownSomewhere(projectId)) { api.open(projectId, null); return; }
      show();
      tell(projectId);
    },
    /**
     * The page a tab shows bookmarked (`on`), or no longer; one already bookmarked is taken out by its address.
     * Every project's tabs are told: bookmarks are the person's, not a project's.
     * @param {string} projectId @param {string | null} tabId @param {boolean} on
     */
    bookmark(projectId, tabId, on) {
      const tab = tabOf(projectId, tabId);
      const url = tab && !tab.view.webContents.isDestroyed() ? shownAddress(tab.view.webContents.getURL()).text : '';
      if (!tab || signingIn.has(tab.view.webContents) || !bookmarkable(url)) return;
      bookmarks = withBookmark(bookmarks, { url, title: tab.title || shownAddress(url).host || url, icon: tab.icon }, on);
      keepBookmarks();
      for (const id of projects.keys()) tell(id);
      /* its tile shows the site's best icon, looked for now (the tab's is the small one a tab shows) */
      if (on) void findIcon(url, tab.named, tab.icon);
    },
    /** A bookmark taken out, from a new tab's page. */
    unbookmark(/** @type {string} */ url) {
      const next = withBookmark(bookmarks, { url: String(url) }, false);
      if (next.length === bookmarks.length) return;
      bookmarks = next;
      keepBookmarks();
      for (const id of projects.keys()) tell(id);
    },
    select(/** @type {string} */ projectId, /** @type {string} */ tabId) {
      const p = projects.get(projectId);
      if (!p?.tabs.some((t) => t.id === tabId)) return;
      p.active = tabId;
      show();
      tell(projectId);
    },
    /** What the person typed in the address field. */
    go(/** @type {string} */ projectId, /** @type {string | null} */ tabId, /** @type {string} */ text) {
      const tab = tabOf(projectId, tabId);
      const address = typedAddress(text);
      if (!tab) return address ? api.open(projectId, text) : null;
      if (!address) { tab.typed = null; tab.failed = { code: 'refused', text: 'refused', address: String(text).slice(0, 300) }; show(); tell(projectId); return tab.id; }
      load(projectId, tab, address);
      return tab.id;
    },
    back(/** @type {string} */ projectId, /** @type {string | null} */ tabId) { const page = tabOf(projectId, tabId)?.view.webContents; if (page && !page.isDestroyed() && page.navigationHistory.canGoBack()) page.navigationHistory.goBack(); },
    forward(/** @type {string} */ projectId, /** @type {string | null} */ tabId) { const page = tabOf(projectId, tabId)?.view.webContents; if (page && !page.isDestroyed() && page.navigationHistory.canGoForward()) page.navigationHistory.goForward(); },
    reload(/** @type {string} */ projectId, /** @type {string | null} */ tabId) {
      const tab = tabOf(projectId, tabId);
      if (!tab || tab.view.webContents.isDestroyed()) return;
      /* a page that failed or crashed is asked for again at the address it was sent to */
      if (tab.failed && tab.failed.code !== 'refused') load(projectId, tab, tab.failed.address);
      else { tab.crashed = false; tab.view.webContents.reload(); }
    },
    stop(/** @type {string} */ projectId, /** @type {string | null} */ tabId) { const page = tabOf(projectId, tabId)?.view.webContents; if (page && !page.isDestroyed()) page.stop(); },
    /** The keyboard to the tab in front (the address field hands it over once the person has gone somewhere). */
    focus(/** @type {string} */ projectId) { const tab = tabOf(projectId, null); if (tab?.shown) tab.view.webContents.focus(); },

    /**
     * Where a window's page in front shows its project's browser: `bounds` in that window (null: nowhere, its workbench
     * is not shown or something of the page's lies over it). `window`: the main one unless said (an editor's own
     * window). `raise`: put it above the page again (a page just brought to the front lies over everything).
     * @param {string | null} projectId @param {Bounds | null} bounds @param {{ raise?: boolean, window?: Win | null }} [opts]
     */
    place(projectId, bounds, { raise = false, window = o.window() } = {}) {
      if (!window || window.isDestroyed()) return;
      const size = window.getContentBounds();
      const ok = bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every((n) => Number.isFinite(n)) && bounds.width >= 40 && bounds.height >= 40;
      const at = ok && bounds ? (() => {
        const x = Math.max(0, Math.round(bounds.x)), y = Math.max(0, Math.round(bounds.y));
        return { x, y, width: Math.max(0, Math.min(Math.round(bounds.width), size.width - x)), height: Math.max(0, Math.min(Math.round(bounds.height), size.height - y)) };
      })() : null;
      const was = placed.get(window);
      /* moved or resized it keeps its turn; begun to show (or another project's) it is the latest */
      placed.set(window, { projectId, bounds: at, at: was && was.projectId === projectId && was.bounds && at ? was.at : ++placedAt });
      /* shown, the browser has a tab: a new one the first time, as a browser window opens with one */
      if (projectId && at && !projects.get(projectId)?.tabs.length && api.open(projectId, null)) return;
      show({ raise });
    },
    /** A window closing (an editor's own): what it showed is shown nowhere, its tabs' pages moved to the main window, out of sight. */
    leave(/** @type {Win} */ window) {
      placed.delete(window);
      const main = o.window();
      for (const p of projects.values()) for (const tab of p.tabs) {
        if (tab.host !== window) continue;
        if (tab.shown) { tab.view.setVisible(false); tab.shown = false; }
        if (main && main !== window) attach(tab, main);
        else { try { if (!window.isDestroyed()) window.contentView.removeChildView(tab.view); } catch { /* gone */ } tab.host = null; }
      }
      show();
    },

    /** Closing the workbench drops every page without opening a replacement. Downloads belong to the project. */
    closeTabs(/** @type {string} */ projectId) {
      const p = projects.get(projectId);
      if (!p) return;
      for (const [w, at] of placed) if (at.projectId === projectId) placed.delete(w);
      p.active = null;
      for (const tab of p.tabs.splice(0)) destroy(tab);
      tell(projectId);
    },
    closeProject(/** @type {string} */ projectId) {
      api.closeTabs(projectId);
      projects.delete(projectId);
    },
    closeAll() { for (const id of [...projects.keys()]) api.closeProject(id); },
    /** Whether a page is one of the browser's (a web page: nothing of the app's may be asked from it). */
    owns: (/** @type {import('electron').WebContents} */ contents) => byContents.has(contents.id),
    /** A tab's page, for what drives it (the agents' door). */
    pageOf: (/** @type {string} */ projectId, /** @type {string | null} */ tabId = null) => tabOf(projectId, tabId)?.view.webContents ?? null,
    /** Whether a tab (by default the active one) is on screen, optionally in a particular window. */
    isShown(/** @type {string} */ projectId, /** @type {string | null} */ tabId = null, /** @type {Win | null} */ window = null) {
      const tab = tabOf(projectId, tabId);
      return Boolean(tab?.shown && (!window || tab.host === window));
    },
    /** An agent acted on a tab: it says so for a while (its workbench shows who). */
    drivenBy(/** @type {string} */ projectId, /** @type {string} */ tabId, /** @type {string} */ name) {
      const tab = tabOf(projectId, tabId);
      if (!tab || signingIn.has(tab.view.webContents)) return;
      const was = tab.driver?.name;
      if (tab.driver) clearTimeout(tab.driver.timer);
      tab.driver = { name: String(name).slice(0, 60), timer: setTimeout(() => { tab.driver = null; watch(tab); tell(projectId); }, DRIVEN_MS) };
      tab.driver.timer.unref?.();
      if (was === undefined) watch(tab);
      if (was !== tab.driver.name) tell(projectId);
    },
    /** The current grant ends on takeover or close, even if handed back before an action resumes. */
    controlSignal: (/** @type {string} */ projectId, /** @type {string} */ tabId) => tabOf(projectId, tabId)?.control.signal,
    /** The person takes a tab over from the agent (`held`: the agent's actions on it refused), or hands it back. */
    takeOver(/** @type {string} */ projectId, /** @type {string} */ tabId, held = true) {
      const tab = tabOf(projectId, tabId);
      if (!tab || signingIn.has(tab.view.webContents)) return;
      tab.held = held;
      if (held) {
        tab.control.abort();
      } else if (tab.control.signal.aborted) tab.control = new AbortController();
      if (held && tab.driver) { clearTimeout(tab.driver.timer); tab.driver = null; watch(tab); }
      tell(projectId);
    },
    /**
     * What of the page of the tab in front there is to keep in the Library, asked of the person over the page itself;
     * asked already, it is put away.
     * @param {string} projectId @param {string | null} tabId
     */
    keep(projectId, tabId) {
      const tab = tabOf(projectId, tabId);
      if (!o.library || !tab?.shown || tab.view.webContents.isDestroyed() || signingIn.has(tab.view.webContents)) return;
      if (tab.keep.open()) { void tab.keep.away(); return; }
      if (Date.now() - tab.asked < PUT_AWAY_MS) return;
      tab.view.webContents.focus();
      void tab.keep.ask();
    },
    /** Correlate a page's native POST and context menu with the recent agent input that triggered them. */
    agentInput(/** @type {string} */ projectId, /** @type {string} */ tabId, /** @type {AbortSignal} */ signal) {
      const tab = tabOf(projectId, tabId);
      if (tab) tab.input = { until: Date.now() + 3000, signal };
    },
    /**
     * What a site calls itself and its own mark, as its page says them, for one the person adds to the Library.
     * @param {string} address @returns {Promise<{ name: string | null, icon: string | null }>}
     */
    async about(address) {
      const s = theSession();
      const [page, mark] = await Promise.all([fetchText(s, address, PAGE_HEAD_MAX, 'text/html').catch(() => null), siteIcon(s, address).catch(() => null)]);
      return { name: page && /html/.test(page.type) ? siteNameIn(page.text) : null, icon: mark?.icon ?? null };
    },
    look: lookAt,
    /** The looking at a page given up. */
    lookAway() { looking?.abort(); },
    watch: watchAt,
    /** The playing of a video given up. */
    /** @param {string} as */
    watchAway(as) { watching.get(as)?.abort(); },
    /** A picture of a page one of Studio's own pages asks for: of the web only. */
    picture: async (/** @type {string} */ address, /** @type {string} */ page) => (ofTheWeb(address) ? pictureOf(address, page) : null),
    /** Everything the sites kept (cookies, storage, cache) and every answer the person gave, forgotten. */
    async forget() {
      answers = {};
      keepAnswers();
      const s = theSession();
      await s.clearStorageData();
      await s.clearCache();
      await s.clearAuthCache();
    },
  };
  return api;
}

// @ts-check
/**
 * What the app's browser (browser.mjs) lets a web page do. Only the rules, as plain functions: reads no Electron
 * module, so `node --test` can use it.
 *
 * A page of the web is never trusted. It gets no way to the app (no preload, no IPC), none to this computer's files,
 * and none to what this computer or its network serves unless the person went there themselves:
 *
 *   · an address      http and https load; mail, phone and other apps' links are the person's to open (asked first);
 *                     files, the app's own links and every other scheme are refused (`navigation`).
 *   · a request       the app's own servers (Studio, the agents' doors) are never reached from the browser; another
 *                     address on this computer or its network only by going there, or from a page that is there
 *                     already, never from a page of the web (`request`).
 *   · a permission    refused unless listed here; the ones that reach the person (camera, microphone, notifications,
 *                     reading the clipboard) are asked of the person, site by site (`permission`). Location is
 *                     refused: Chromium finds it through a service the app has no key for.
 *   · a download      the person picks where; a file that can run is said to be one first (`riskyDownload`).
 */

/** Schemes a tab loads. */
const LOADED = new Set(['http:', 'https:']);
/** Schemes that are another app's to open, once the person says so. Anything else that is not loaded is refused. */
const OUTSIDE = new Set(['mailto:', 'tel:', 'sms:', 'facetime:', 'facetime-audio:', 'maps:', 'itms-apps:', 'macappstore:', 'ms-windows-store:', 'zoommtg:', 'msteams:', 'slack:', 'tg:', 'weixin:', 'spotify:', 'vscode:', 'cursor:', 'figma:', 'notion:', 'magnet:']);

/** @param {string} text → the URL it is, or null */
function parse(text) {
  try { return new URL(text); } catch { return null; }
}

/**
 * Whether a host is this computer or its network: loopback, the private and link-local ranges, carrier-grade NAT, the
 * unspecified address, and the names that only resolve there. `hostname` as a URL gives it (a number written any way
 * is already dotted there: `http://2130706433/` is 127.0.0.1).
 * @param {string} hostname
 */
export function isLocalHost(hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || /\.(localhost|local|internal|lan|home|home\.arpa|localdomain|intranet|corp)$/.test(host)) return true;
  /* a single label (`http://printer/`) resolves on the network only */
  if (!host.includes('.') && !host.includes(':') && !host.startsWith('[')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) return localV4(v4.slice(1).map(Number));
  if (host.startsWith('[') && host.endsWith(']')) return localV6(host.slice(1, -1));
  return false;
}

/** @param {number[]} parts */
function localV4([a, b]) {
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/** @param {string} address an IPv6 address as a URL writes it (compressed, lowercase) */
function localV6(address) {
  if (address === '::' || address === '::1') return true;
  /* an IPv4 address inside one (`::ffff:7f00:1`, `::ffff:127.0.0.1`, `64:ff9b::…`) */
  const dotted = /:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (dotted) return localV4(dotted.slice(1).map(Number));
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
  if (mapped) { const hi = parseInt(mapped[1], 16), lo = parseInt(mapped[2], 16); return localV4([hi >> 8, hi & 255, lo >> 8, lo & 255]); }
  const first = parseInt(address.split(':')[0] || '0', 16);
  /* unique local fc00::/7, link-local fe80::/10 */
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

/**
 * What is done with an address a tab is sent to (typed, a link followed, a redirect, a window a page opens):
 * `load` it, hand it to the person to open `outside` the app, or `refuse` it.
 * @param {string} address @returns {'load' | 'outside' | 'refuse'}
 */
export function navigation(address) {
  const url = parse(address);
  if (!url) return 'refuse';
  if (LOADED.has(url.protocol)) return url.hostname ? 'load' : 'refuse';
  if (address === 'about:blank') return 'load';
  return OUTSIDE.has(url.protocol) ? 'outside' : 'refuse';
}

/**
 * The address typed text means: an address as it is, a host with `https://` before it (`http://` on this computer or
 * its network, where few serve anything else), else what a search for the words finds. Null: nothing to go to (empty,
 * or an address that is refused).
 * @param {string} text @param {{ search?: (query: string) => string }} [o]
 */
export function typedAddress(text, { search = searchAddress } = {}) {
  const typed = String(text ?? '').trim();
  if (!typed) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) || /^(about|mailto|tel):/i.test(typed)) {
    const url = parse(typed);
    return url && navigation(url.href) !== 'refuse' ? url.href : null;
  }
  /* a host, with or without a port and a path: no spaces, and a dot, a port, or this computer by name */
  if (!/\s/.test(typed) && /^(localhost|\[[0-9a-f:.]+\]|[^/?#:]+\.[^/?#:]+|[^/?#:]+:\d{1,5})(:\d{1,5})?([/?#].*)?$/i.test(typed)) {
    const host = parse(`http://${typed}`);
    if (host?.hostname && !/[^\x21-\x7e]/.test(host.hostname)) return parse(`${isLocalHost(host.hostname) ? 'http' : 'https'}://${typed}`)?.href ?? null;
  }
  return search(typed);
}

/** A search for `query`, on the engine most networks reach. */
export function searchAddress(query) {
  return `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
}

/** The site an address belongs to, as permissions are kept by: its origin (`https://example.com`), or null. */
export function siteOf(address) {
  const url = parse(address);
  return url && LOADED.has(url.protocol) && url.hostname ? url.origin : null;
}

/**
 * An address as the person is shown it, taken from the tab itself and never from the page: the whole address, its
 * host apart (always the encoded form, so a name written in look-alike letters reads `xn--…`), and how the page came:
 * `secure` (https), `local` (this computer or its network), `insecure` (http from the web), `none` (no page).
 * @param {string} address
 */
export function shownAddress(address) {
  const url = parse(address);
  if (!url || !LOADED.has(url.protocol)) return { text: '', host: '', state: /** @type {const} */ ('none') };
  const state = url.protocol === 'https:' ? 'secure' : isLocalHost(url.hostname) ? 'local' : 'insecure';
  /* a name and password in the address are never shown: `https://bank.com@evil.example/` reads evil.example */
  const text = `${url.protocol}//${url.host}${url.pathname}${url.search}${url.hash}`;
  return { text, host: url.hostname, state: /** @type {'secure' | 'local' | 'insecure'} */ (state) };
}

/**
 * Whether a request of the browser goes out. `own`: the origins of the app's own servers, never reached from here.
 * `type`: what asks (Electron's resourceType; `mainFrame` is the tab going somewhere); `top`: the address of the tab's
 * page (none while it has none).
 * @param {{ url: string, type?: string, top?: string | null, own?: Iterable<string> }} o
 * @returns {'allow' | 'block'}
 */
export function request({ url: address, type = 'other', top = null, own = [] }) {
  const url = parse(address);
  if (!url) return 'block';
  const web = { 'ws:': 'http:', 'wss:': 'https:' }[url.protocol] ?? url.protocol;
  /* what never leaves the page (data:, blob:, about:) */
  if (!LOADED.has(web)) return ['data:', 'blob:', 'about:'].includes(url.protocol) ? 'allow' : 'block';
  if (!url.hostname) return 'block';
  const port = (/** @type {URL} */ u) => u.port || (u.protocol === 'https:' || u.protocol === 'wss:' ? '443' : '80');
  for (const origin of own) {
    const mine = parse(origin);
    if (mine && port(mine) === port(url) && isLocalHost(url.hostname)) return 'block';
  }
  if (!isLocalHost(url.hostname)) return 'allow';
  if (type === 'mainFrame') return 'allow';
  const page = top ? parse(top) : null;
  return page && LOADED.has(page.protocol) && isLocalHost(page.hostname) ? 'allow' : 'block';
}

/**
 * What a page may be let do, by Electron's name for it. `allow`: what a browser gives any page; `ask`: what reaches
 * the person or their devices, asked of them site by site (`permissionKey` names what is kept); everything else is
 * refused, a name not known here too.
 */
const ALLOWED = new Set(['clipboard-sanitized-write', 'pointerLock', 'background-sync', 'sensors', 'screen-wake-lock', 'mediaKeySystem', 'speaker-selection']);
const ASKED = new Set(['media', 'notifications', 'clipboard-read']);

/**
 * @param {string} name @param {{ site: string | null, mainFrame?: boolean, secure?: boolean }} o `site`: the origin
 *   asking; `mainFrame`: it is the tab's own page asking, not a frame inside it; `secure`: it came over https, or from
 *   this computer
 * @returns {'allow' | 'ask' | 'deny'}
 */
export function permission(name, { site, mainFrame = true, secure = false }) {
  if (!site) return 'deny';
  if (ALLOWED.has(name)) return 'allow';
  if (!ASKED.has(name)) return 'deny';
  /* a frame inside the page, or a page that came unencrypted, cannot ask for the person's devices */
  return mainFrame && secure ? 'ask' : 'deny';
}

/**
 * What is kept of an asked permission, one answer each: the camera and the microphone apart (`media` asks for either
 * or both). → the keys this request needs, all of which must be allowed.
 * @param {string} name @param {{ mediaTypes?: string[], mediaType?: string }} [details]
 * @returns {string[]}
 */
export function permissionKeys(name, details = {}) {
  if (name !== 'media') return [name];
  const types = details.mediaTypes ?? (details.mediaType ? [details.mediaType] : []);
  const keys = [...(types.includes('video') ? ['camera'] : []), ...(types.includes('audio') ? ['microphone'] : [])];
  /* asked without saying which (a check before any request): both */
  return keys.length ? keys : ['camera', 'microphone'];
}

/**
 * The answers the person gave, site by site, as kept on disk: read whatever is there, keep only what is one.
 * @param {unknown} raw @returns {Record<string, Record<string, 'allow' | 'deny'>>}
 */
export function readAnswers(raw) {
  /** @type {Record<string, Record<string, 'allow' | 'deny'>>} */
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [site, answers] of Object.entries(raw).slice(0, 2000)) {
    if (siteOf(site) !== site || !answers || typeof answers !== 'object') continue;
    for (const [key, answer] of Object.entries(answers)) {
      if (!['camera', 'microphone', 'notifications', 'clipboard-read'].includes(key)) continue;
      if (answer === 'allow' || answer === 'deny') (out[site] ??= {})[key] = answer;
    }
  }
  return out;
}

/** The most bookmarks kept, and the most a bookmark's icon may weigh (a data: address: a site's icon at its tile's size, TILE_ICON px). */
export const BOOKMARKS_KEPT = 200;
const BOOKMARK_ICON_MAX = 64 * 1024;

/**
 * The person's bookmarks as kept on disk, newest first: read whatever is there, keep only what is one (a web page's
 * address, a title, an icon that is an image), each address once.
 * @param {unknown} raw @returns {Array<{ url: string, title: string, icon: string | null }>}
 */
export function readBookmarks(raw) {
  /** @type {Array<{ url: string, title: string, icon: string | null }>} */
  const out = [];
  if (!Array.isArray(raw)) return out;
  for (const b of raw) {
    if (out.length >= BOOKMARKS_KEPT) break;
    const url = typeof b?.url === 'string' ? b.url : '';
    if (!bookmarkable(url) || out.some((o) => o.url === url)) continue;
    out.push({ url, title: typeof b.title === 'string' ? b.title.slice(0, 300) : '', icon: bookmarkIcon(b.icon) });
  }
  return out;
}

/** Whether an address may be bookmarked: a web page's, over http or https, not too long. */
export function bookmarkable(/** @type {string} */ url) {
  return url.length <= 2000 && /^https?:\/\//i.test(url) && navigation(url) === 'load';
}

/** A site's icon as a bookmark keeps it: an image's data: address, not too heavy; else none. */
export function bookmarkIcon(/** @type {unknown} */ icon) {
  return typeof icon === 'string' && /^data:image\/[\w.+-]+;base64,/i.test(icon) && icon.length <= BOOKMARK_ICON_MAX ? icon : null;
}

/**
 * The bookmarks with `page` added (first, as the newest; once) or, `on` false, taken out.
 * @param {Array<{ url: string, title: string, icon: string | null }>} list
 * @param {{ url: string, title?: string, icon?: string | null }} page @param {boolean} on
 */
export function withBookmark(list, page, on) {
  const rest = list.filter((b) => b.url !== page.url);
  if (!on || !bookmarkable(page.url)) return rest;
  return [{ url: page.url, title: String(page.title ?? '').slice(0, 300), icon: bookmarkIcon(page.icon) }, ...rest].slice(0, BOOKMARKS_KEPT);
}

/**
 * The bookmarks with the icon of the page at `url` (a site's, found after it was bookmarked): none that is not one an
 * icon may be (bookmarkIcon) is put in. The same list when nothing changes.
 * @param {Array<{ url: string, title: string, icon: string | null }>} list @param {string} url @param {unknown} icon
 */
export function withBookmarkIcon(list, url, icon) {
  const kept = bookmarkIcon(icon);
  if (!kept || !list.some((b) => b.url === url && b.icon !== kept)) return list;
  return list.map((b) => (b.url === url ? { ...b, icon: kept } : b));
}

/**
 * How large a site's icon is, in px (its larger side; the largest of those an .ico holds; an SVG any size it is drawn
 * at: Infinity), read from the file itself, as its server's word for its type can be wrong; 0: not an image read here.
 * @param {Uint8Array} b @param {string} [type]
 */
export function iconSize(b, type = '') {
  const at = (i) => b[i] ?? 0;
  const be16 = (i) => (at(i) << 8) | at(i + 1);
  const le16 = (i) => at(i) | (at(i + 1) << 8);
  const be32 = (i) => ((at(i) << 24) >>> 0) + (at(i + 1) << 16) + (at(i + 2) << 8) + at(i + 3);
  /* PNG: its header's width and height */
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return Math.max(be32(16), be32(20));
  /* ICO: each picture it holds, 0 meaning 256 */
  if (at(0) === 0 && at(1) === 0 && at(2) === 1 && at(3) === 0) {
    let most = 0;
    for (let i = 0, n = Math.min(le16(4), 64); i < n && 6 + 16 * i + 1 < b.length; i++) most = Math.max(most, at(6 + 16 * i) || 256, at(7 + 16 * i) || 256);
    return most;
  }
  /* GIF */
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46) return Math.max(le16(6), le16(8));
  /* JPEG: the size its frame says */
  if (at(0) === 0xff && at(1) === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (at(i) !== 0xff) { i += 1; continue; }
      const marker = at(i + 1);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return Math.max(be16(i + 5), be16(i + 7));
      i += 2 + be16(i + 2);
    }
    return 0;
  }
  /* WebP: VP8X, VP8L or VP8 */
  if (at(0) === 0x52 && at(1) === 0x49 && at(8) === 0x57 && at(9) === 0x45) {
    const kind = String.fromCharCode(at(12), at(13), at(14), at(15));
    if (kind === 'VP8X') return Math.max(1 + at(24) + (at(25) << 8) + (at(26) << 16), 1 + at(27) + (at(28) << 8) + (at(29) << 16));
    if (kind === 'VP8L') { const v = at(21) | (at(22) << 8) | (at(23) << 16) | (at(24) << 24); return Math.max(1 + (v & 0x3fff), 1 + ((v >>> 14) & 0x3fff)); }
    if (kind === 'VP8 ') return Math.max(le16(26) & 0x3fff, le16(28) & 0x3fff);
    return 0;
  }
  /* SVG: drawn sharp at any size */
  const head = new TextDecoder().decode(b.subarray(0, 512)).trimStart().toLowerCase();
  if (/svg/.test(type) || head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return Infinity;
  return 0;
}

/** the px a bookmark's tile draws a site's icon at, on a screen of twice the density (its 56 px, a little more) */
export const TILE_ICON = 128;

/**
 * The size an icon says it is: a `sizes` of "32x32 64x64" its largest, "any" (an SVG) Infinity; 0 when it says none.
 * @param {unknown} sizes
 */
function saidSize(sizes) {
  const text = String(sizes ?? '').trim().toLowerCase();
  if (text === 'any') return Infinity;
  let most = 0;
  for (const [, w, h] of text.matchAll(/(\d{1,5})x(\d{1,5})/g)) most = Math.max(most, Number(w), Number(h));
  return most;
}

/**
 * Icons best first for a tile TILE_ICON px wide: the smallest at least that large (made the tile's size, sharp), an
 * SVG, then the largest of the smaller, then those that say no size.
 * @template {{ size: number }} T @param {T[]} icons @returns {T[]}
 */
function bestFirst(icons) {
  const rank = (/** @type {number} */ size) => (size >= TILE_ICON && Number.isFinite(size) ? 0 : size === Infinity ? 1 : size > 0 ? 2 : 3);
  return icons.map((icon, i) => ({ icon, i })).sort((a, b) => rank(a.icon.size) - rank(b.icon.size)
    || (rank(a.icon.size) === 0 ? a.icon.size - b.icon.size : rank(a.icon.size) === 2 ? b.icon.size - a.icon.size : 0) || a.i - b.i).map(({ icon }) => icon);
}

/**
 * What a site calls itself, as its page's head says: its name where it gives one, else its title's first words, before
 * what it says of itself. Null: it says neither.
 * @param {string} html
 */
export function siteNameIn(html) {
  const text = String(html ?? '');
  const end = text.search(/<\/head\s*>/i);
  const head = end >= 0 ? text.slice(0, end) : text.slice(0, 256 * 1024);
  const plain = (/** @type {string} */ said) => said.replace(/&(amp|lt|gt|quot|#39|nbsp);/gi, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' })[String(name).toLowerCase()] ?? ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
  /** @type {Record<string, string>} */
  const said = {};
  for (const [, body] of head.matchAll(/<meta\b([^>]*)>/gi)) {
    const of = /\b(?:property|name)\s*=\s*["']?([\w:-]+)/i.exec(body)?.[1]?.toLowerCase();
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(body);
    if (of && content) said[of] ??= content[1] ?? content[2] ?? '';
  }
  const title = /<title\b[^>]*>([^<]*)<\/title>/i.exec(head)?.[1] ?? '';
  for (const one of [said['og:site_name'], said['application-name'], said['apple-mobile-web-app-title'], title.split(/\s+[-–—·:•]\s+|\s*[|｜_：,，–—]\s*/).find((part) => part.trim())]) {
    const name = plain(one ?? '');
    if (name) return name;
  }
  return null;
}

/**
 * The icons a page names in its head, best first (bestFirst), for its bookmark's tile: its `<link rel="icon">`s and touch
 * icons (apple-touch-icon: 180 px when it says no size), and, on a site's home page, the picture it names as its image
 * (`itemprop="image"`: Google's names its logo so), to be taken only if it is square. Each { url, size, square? },
 * addresses read against `base`, http(s) only; and the address of its manifest, if it names one.
 * @param {string} html @param {string} base
 * @returns {{ icons: { url: string, size: number, square?: true }[], manifest: string | null }}
 */
export function pageIcons(html, base) {
  const text = String(html ?? '');
  const end = text.search(/<\/head\s*>/i);
  const head = end >= 0 ? text.slice(0, end) : text.slice(0, 256 * 1024);
  let home = false;
  try { home = new URL(base).pathname === '/'; } catch { return { icons: [], manifest: null }; }
  const address = (/** @type {string | undefined} */ href) => {
    if (!href) return null;
    try {
      const url = new URL(href.trim().replace(/&(amp|#x2f|#47);/gi, (_, e) => (e.toLowerCase() === 'amp' ? '&' : '/')), base);
      return LOADED.has(url.protocol) ? url.href : null;
    } catch { return null; }
  };
  /** @type {{ url: string, size: number, square?: true }[]} */
  const icons = [];
  let manifest = null;
  for (const [, tag, body] of head.matchAll(/<(link|meta)\b([^>]*)>/gi)) {
    /** @type {Record<string, string>} */
    const a = {};
    for (const [, name, , d, s, bare] of body.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) a[name.toLowerCase()] = d ?? s ?? bare ?? '';
    if (tag.toLowerCase() === 'meta') {
      const url = home && a.itemprop?.toLowerCase() === 'image' ? address(a.content) : null;
      if (url) icons.push({ url, size: 0, square: true });
      continue;
    }
    const rel = String(a.rel ?? '').toLowerCase().split(/\s+/);
    const url = address(a.href);
    if (!url) continue;
    if (rel.includes('manifest')) { manifest ??= url; continue; }
    const touch = rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed');
    if (!touch && !rel.includes('icon')) continue;
    const svg = /svg/i.test(a.type ?? '') || /\.svg(?:[?#]|$)/i.test(new URL(url).pathname);
    icons.push({ url, size: saidSize(a.sizes) || (svg ? Infinity : touch ? 180 : 0) });
  }
  /* the home page's own picture last: a guess, where its icons say nothing larger */
  const own = icons.filter((i) => i.square);
  return { icons: [...bestFirst(icons.filter((i) => !i.square)), ...own], manifest };
}

/**
 * The icons a web app's manifest names (those for any use: not a one-colour one, nor one only for masking), best first.
 * @param {unknown} manifest @param {string} base the manifest's own address
 * @returns {{ url: string, size: number }[]}
 */
export function manifestIcons(manifest, base) {
  const list = manifest && typeof manifest === 'object' && Array.isArray(/** @type {any} */ (manifest).icons) ? /** @type {any[]} */ (/** @type {any} */ (manifest).icons) : [];
  /** @type {{ url: string, size: number }[]} */
  const icons = [];
  for (const icon of list.slice(0, 40)) {
    if (!icon || typeof icon.src !== 'string') continue;
    const purpose = String(icon.purpose ?? 'any').toLowerCase().split(/\s+/);
    if (!purpose.includes('any')) continue;
    try {
      const url = new URL(icon.src, base);
      if (LOADED.has(url.protocol)) icons.push({ url: url.href, size: saidSize(icon.sizes) || (/svg/i.test(String(icon.type ?? '')) ? Infinity : 0) });
    } catch { /* not an address */ }
  }
  return bestFirst(icons);
}

/** Files that run, or install, when opened: said to be so before they are kept. */
const RUNS = new Set(['app', 'apk', 'appimage', 'bat', 'cmd', 'com', 'command', 'cpl', 'deb', 'dll', 'dmg', 'exe', 'hta', 'jar', 'js', 'jse', 'lnk', 'mpkg', 'msi', 'msix', 'msp', 'pif', 'pkg', 'ps1', 'reg', 'rpm', 'scr', 'sh', 'vb', 'vbe', 'vbs', 'workflow', 'wsf', 'zsh', 'terminal', 'action', 'scpt', 'iso', 'img']);

/** Whether a downloaded file of this name can run when opened. */
export function riskyDownload(name) {
  const ext = /\.([a-z0-9]{1,10})$/i.exec(String(name ?? '').trim())?.[1]?.toLowerCase();
  return Boolean(ext && RUNS.has(ext));
}

/**
 * A download's name as a file's: no folder in it, nothing a file system refuses, no dot first (a hidden file), no
 * trailing dots or spaces (Windows drops them, and the type with them), at most 200 characters, its type kept.
 * @param {string} name
 */
export function downloadName(name) {
  let clean = String(name ?? '').replace(/[\u0000-\u001f\u007f<>:"/\\|?*‪-‮⁦-⁩]/g, '_').replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
  if (!clean) clean = 'download';
  if (clean.length > 200) {
    const ext = /\.[a-z0-9]{1,10}$/i.exec(clean)?.[0] ?? '';
    clean = `${clean.slice(0, 200 - ext.length)}${ext}`;
  }
  return clean;
}

/**
 * Windows a page opens become tabs, and a page may open only so many: at most `burst` within `withinMs`, and no more
 * once the project has `most` tabs. → `(tabsNow) => boolean`, true when one more may open.
 * @param {{ burst?: number, withinMs?: number, most?: number, now?: () => number }} [o]
 */
export function popupGate({ burst = 3, withinMs = 10_000, most = 12, now = Date.now } = {}) {
  /** @type {number[]} */
  let opened = [];
  return (/** @type {number} */ tabsNow) => {
    const at = now();
    opened = opened.filter((t) => at - t < withinMs);
    if (tabsNow >= most || opened.length >= burst) return false;
    opened.push(at);
    return true;
  };
}

/** @param {string} hostname A URL's normalized host name. */
export function googleAccountHost(hostname) {
  const host = hostname.replace(/\.$/, '');
  return host === 'accounts.google.com' || host === 'accounts.youtube.com';
}

/** @param {string} address */
export function googleSignIn(address) {
  const url = URL.parse(address);
  return url?.protocol === 'https:' && !url.port && googleAccountHost(url.hostname);
}

/** The usual web UA. Google Accounts needs the original Electron identity.
 * @param {string} userAgent */
export function plainUserAgent(userAgent) {
  return String(userAgent).replace(/\s(?!Chrome\/|Safari\/|Mozilla\/|AppleWebKit\/|Edg\/)[A-Za-z][\w.-]*\/[\w.+-]+(?=\s(?:Chrome|Safari)\/)/g, '').replace(/\sElectron\/[\w.+-]+/g, '');
}

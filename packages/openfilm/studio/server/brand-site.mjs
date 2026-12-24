// @ts-check
/**
 * A brand as its web site has it: its name, its logo, its colors and its letters, read from the page's HTML and its
 * styles. Nothing of the page is run: a logo drawn by a script is not found, and what is not found is simply not there.
 *
 * `siteBrand(address)` asks the web; `readSite(html, url)` and `readStyles(css)` only read what is given to them, in one
 * pass over it, however the page is made.
 */
import { extname } from 'node:path';
import { entities, publicFile } from './providers/web.mjs';

/**
 * @typedef {{ svg: string } | { url: string }} MarkAt  a logo drawn in the page, or a picture at an address
 * @typedef {{ family: string, weight?: number }} FontSaid
 * @typedef {{ said: string[], often: string[], ground?: string, words?: string, title?: FontSaid, text?: FontSaid }} Styles
 *   `said`: colors its styles call its own (`--brand`, `--primary`), `often`: those they use most; `ground` and `words`:
 *   what the page is on, and what it is written in
 * @typedef {Styles & { site: string, name: string, line: string, mark?: { bytes: Buffer, ext: string } }} SiteBrand
 */

/** Styles read of a page, and how large each may be. */
const SHEETS = 6;
const SHEET_MAX = 2 << 20;
const MARK_MAX = 5 << 20;
/** Logos tried, the likeliest first. */
const MARKS = 6;
const WAIT_MS = 20_000;

/* ── the page's tags ── */

/** Elements whose text is not markup, up to their end. */
const RAW = new Set(['script', 'style', 'title', 'textarea', 'svg']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const NAME = /[\w:-]/;
const SPACE = /\s/;

/**
 * Every tag of a page in order, each character looked at once. `inside`: what is in one whose text is not markup;
 * `before`: the text between it and the tag before it.
 * @param {string} html @returns {Generator<{ name: string, closing: boolean, attrs: Record<string, string>, whole: string, inside: string, before: string }>}
 */
export function* tagsOf(html) {
  const n = html.length;
  let at = 0;
  let last = 0;
  while (at < n) {
    const open = html.indexOf('<', at);
    if (open < 0) return;
    if (html.startsWith('<!--', open)) { const end = html.indexOf('-->', open + 4); if (end < 0) return; at = end + 3; continue; }
    let i = open + 1;
    const closing = html[i] === '/';
    if (closing) i += 1;
    const from = i;
    while (i < n && NAME.test(html[i])) i += 1;
    const name = html.slice(from, i).toLowerCase();
    if (!/^[a-z]/.test(name)) { at = open + 1; continue; }
    /** @type {Record<string, string>} */
    const attrs = {};
    while (i < n && html[i] !== '>') {
      if (SPACE.test(html[i]) || html[i] === '/') { i += 1; continue; }
      const start = i;
      i += 1;
      while (i < n && !SPACE.test(html[i]) && html[i] !== '=' && html[i] !== '>' && html[i] !== '/') i += 1;
      const key = html.slice(start, i).toLowerCase();
      while (i < n && SPACE.test(html[i])) i += 1;
      let value = '';
      if (html[i] === '=') {
        i += 1;
        while (i < n && SPACE.test(html[i])) i += 1;
        if (html[i] === '"' || html[i] === "'") {
          const end = html.indexOf(html[i], i + 1);
          if (end < 0) return;
          value = html.slice(i + 1, end);
          i = end + 1;
        } else { const v = i; while (i < n && !SPACE.test(html[i]) && html[i] !== '>') i += 1; value = html.slice(v, i); }
      }
      attrs[key] ??= entities(value);
    }
    let end = Math.min(n, i + 1);
    let inside = '';
    if (!closing && RAW.has(name) && html[i - 1] !== '/') {
      const close = new RegExp(`</${name}\\s*>`, 'gi');
      close.lastIndex = end;
      const found = close.exec(html);
      if (!found) return;
      inside = html.slice(end, found.index);
      end = close.lastIndex;
    }
    yield { name, closing, attrs, whole: html.slice(open, end), inside, before: html.slice(last, open) };
    at = last = end;
  }
}

/* ── what the page says ── */

const LOGO = /logo|brand(?!ed)|wordmark/i;
/* others' logos: those it works with, how one pays */
const OTHERS = /client|customer|partner|sponsor|press|payment|visa|mastercard|badge|award|app-?store|google-?play/i;
/** Sites on which a page is somebody's channel, with their picture as the page's own. */
const CHANNELS = /(?:^|\.)(?:youtube\.com|bilibili\.com|instagram\.com|tiktok\.com|douyin\.com|xiaohongshu\.com|x\.com|twitter\.com|threads\.net|facebook\.com|weibo\.com|vimeo\.com|substack\.com|medium\.com|github\.com)$/i;

const squash = (/** @type {string} */ s) => s.replace(/\s+/g, ' ').trim();
/** What a schema.org block says of whoever the site is of. @param {unknown} data @returns {{ name?: string, logo?: string }} */
function organisationIn(data) {
  /** @type {any[]} */
  const queue = [data];
  /** @type {{ name?: string, logo?: string }} */
  const found = {};
  for (let i = 0; i < queue.length && i < 400; i += 1) {
    const one = queue[i];
    if (!one || typeof one !== 'object') continue;
    if (Array.isArray(one)) { queue.push(...one.slice(0, 50)); continue; }
    const types = [one['@type']].flat().map(String).join(' ');
    if (/Organization|Corporation|LocalBusiness|Brand|Store|Restaurant|Cafe|Hotel|WebSite/i.test(types)) {
      if (typeof one.name === 'string') found.name ??= squash(entities(one.name));
      const logo = Array.isArray(one.logo) ? one.logo[0] : one.logo;
      const url = typeof logo === 'string' ? logo : typeof logo?.url === 'string' ? logo.url : typeof logo?.contentUrl === 'string' ? logo.contentUrl : '';
      if (url) found.logo ??= url;
    }
    for (const key of ['@graph', 'publisher', 'brand', 'mainEntity', 'parentOrganization']) if (one[key]) queue.push(one[key]);
  }
  return found;
}

/** A page's title is often its name beside what it says of itself: the part that is the name. @param {string} title @param {string} host */
export function nameFrom(title, host) {
  const line = squash(title);
  /* between Chinese words a hyphen parts two names, between Latin ones it may be in one */
  const parts = line.split(/\s+[|·•–—-]\s+|\s?[|｜·]\s?|_|\s?[:：]\s|：/).flatMap((part) => (/[\u3040-\u9fff]/.test(part) ? part.split(/[-—–]/) : part))
    .map((part) => part.trim().replace(/(?<=[\u4e00-\u9fff].)(?:官方网站|官方商城|官方旗舰店|官网|网站首页|首页)$/, '')).filter((part) => part && !/^(?:home|homepage|首页|官网|ホーム|홈|inicio)$/i.test(part));
  if (parts.length < 2) return (parts[0] ?? line).slice(0, 60);
  const site = host.toLowerCase().replace(/[^a-z0-9]/g, '');
  const plain = (/** @type {string} */ s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  const like = parts.find((part) => plain(part).length > 2 && site.includes(plain(part)));
  if (like) return like.slice(0, 60);
  /* a name is short, and is at one of the ends */
  const [first, last] = [parts[0], parts[parts.length - 1]];
  return (last.length < first.length ? last : first).slice(0, 60);
}

/**
 * What a page says of whose it is. `marks`: its logos, the likeliest first; `sheets`: its styles' addresses, and `styles`
 * those written in it.
 * @param {string} html @param {string} url
 * @returns {{ name: string, line: string, marks: MarkAt[], sheets: string[], styles: string, theme: string | null }}
 */
export function readSite(html, url) {
  const at = new URL(url);
  let base = at;
  const abs = (/** @type {string | undefined} */ to) => { try { const one = new URL(squash(to ?? ''), base); return /^https?:|^data:image\//.test(one.href) ? one.href : null; } catch { return null; } };
  const channel = CHANNELS.test(at.hostname) && at.pathname.length > 1;
  /** @type {{ score: number, mark: MarkAt }[]} */
  const marks = [];
  const add = (/** @type {number} */ score, /** @type {MarkAt | null} */ mark) => { if (mark) marks.push({ score: score - marks.length / 100, mark }); };
  const picture = (/** @type {string | null} */ to) => (to ? { url: to } : null);
  /** @type {string[]} */
  const sheets = [];
  /** @type {Record<string, string>} */
  const meta = {};
  let styles = '', title = '', organisation = /** @type {{ name?: string, logo?: string }} */ ({});
  /* the elements one is in: whether one of them is the way home, or is called a logo */
  /** @type {{ name: string, home: boolean, logo: boolean, others: boolean, top: boolean }[]} */
  const within = [];
  const called = (/** @type {Record<string, string>} */ a) => `${a.class ?? ''} ${a.id ?? ''} ${a['aria-label'] ?? ''} ${a.title ?? ''} ${a.alt ?? ''} ${a['data-testid'] ?? ''}`;
  for (const tag of tagsOf(html)) {
    const { name, attrs } = tag;
    if (tag.closing) {
      for (let i = within.length - 1; i >= 0; i -= 1) if (within[i].name === name) { within.length = i; break; }
      continue;
    }
    const over = within.at(-1);
    if (name === 'base' && attrs.href) { try { base = new URL(attrs.href, at); } catch { /* as it was */ } }
    else if (name === 'title') title ||= entities(tag.inside);
    else if (name === 'style') styles += `${tag.inside}\n`;
    else if (name === 'script') {
      if (/ld\+json/i.test(attrs.type ?? '')) { try { organisation = { ...organisationIn(JSON.parse(tag.inside)), ...organisation }; } catch { /* not what it says it is */ } }
    } else if (name === 'meta') { const key = (attrs.property || attrs.name || '').toLowerCase(); if (key) meta[key] ??= squash(attrs.content ?? ''); }
    else if (name === 'link') {
      const rel = ` ${(attrs.rel ?? '').toLowerCase()} `;
      const href = abs(attrs.href);
      if (!href) continue;
      const size = Number(/(\d+)x\d+/i.exec(attrs.sizes ?? '')?.[1] ?? 0);
      if (rel.includes(' stylesheet ') && !/print/i.test(attrs.media ?? '')) sheets.push(href);
      else if (rel.includes(' apple-touch-icon')) add(55 + Math.min(size, 256) / 100, picture(href));
      else if (rel.includes(' icon ') && (/svg/i.test(attrs.type ?? '') || /\.svg(?:$|\?)/i.test(href))) add(60, picture(href));
      else if (rel.includes(' icon ') && size >= 96) add(50 + Math.min(size, 256) / 100, picture(href));
    } else if (name === 'svg' || name === 'img') {
      const own = called(attrs);
      const logo = LOGO.test(own) || Boolean(over?.logo);
      const [home, top, others] = [Boolean(over?.home), Boolean(over?.top), Boolean(over?.others) || OTHERS.test(own)];
      if (name === 'svg') { if ((home || logo) && !others) add(75 + (home ? 10 : 0) + (logo ? 15 : 0) + (top ? 8 : 0), { svg: tag.whole }); continue; }
      /* a page that loads its pictures as one comes to them has a blank one in their place */
      const src = [attrs.src, attrs['data-src'], attrs['data-lazy-src'], (attrs.srcset ?? attrs['data-srcset'] ?? '').split(',').at(-1)?.trim().split(/\s+/)[0]].find((one) => one && !(one.startsWith('data:') && one.length < 300));
      const file = LOGO.test(src ?? '');
      if ((home || logo || file) && !others && !OTHERS.test(src ?? '')) add(68 + (home ? 10 : 0) + (logo ? 12 : 0) + (file ? 10 : 0) + (top ? 8 : 0), picture(abs(src)));
    }
    if (!VOID.has(name) && !RAW.has(name) && within.length < 400) {
      const own = called(attrs);
      let home = false;
      if (name === 'a' && attrs.href !== undefined) { try { const to = new URL(attrs.href, base); home = to.host === at.host && !to.search && /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?|index\.\w+)?$/i.test(to.pathname) && (!to.hash || to.hash === '#'); } catch { /* no address */ } }
      within.push({ name, home: home || Boolean(over?.home), logo: LOGO.test(own) || Boolean(over?.logo), others: OTHERS.test(own) || Boolean(over?.others), top: name === 'header' || name === 'nav' || Boolean(over?.top) });
    }
  }
  if (organisation.logo) add(80, picture(abs(organisation.logo)));
  /* somebody's channel: their picture; and a picture as wide as it is high is hardly one of a page */
  const shown = abs(meta['og:image']);
  if (shown && (channel || (Number(meta['og:image:width']) > 0 && meta['og:image:width'] === meta['og:image:height']))) add(channel ? 200 : 45, picture(shown));
  const host = at.hostname.replace(/^www\./, '');
  const name = channel ? nameFrom(meta['og:title'] || title, '') : meta['og:site_name'] || organisation.name || meta['application-name'] || nameFrom(title || meta['og:title'] || '', host);
  return {
    name: squash(entities(name)).slice(0, 60) || host, line: channel ? '' : host, styles, sheets: [...new Set(sheets)].slice(0, SHEETS),
    marks: marks.sort((a, b) => b.score - a.score).map(({ mark }) => mark), theme: colorOf(meta['theme-color'] ?? ''),
  };
}

/* ── its styles ── */

const two = (/** @type {number} */ v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
const hexOf = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b) => `#${two(r)}${two(g)}${two(b)}`;
function fromHsl(/** @type {number} */ h, /** @type {number} */ s, /** @type {number} */ l) {
  const f = (/** @type {number} */ n) => { const k = (n + h / 30) % 12; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return hexOf(f(0), f(8), f(4));
}
function fromOklch(/** @type {number} */ L, /** @type {number} */ C, /** @type {number} */ H) {
  const [a, b] = [C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)];
  const [l, m, s] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3);
  const out = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return hexOf(.../** @type {[number, number, number]} */ (out.map((v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))));
}
/** A color as CSS writes it, as `#rrggbb`; one that is not there, or is seen through, is none. @param {string} value @param {boolean} [bare] three numbers with no word before them are HSL, as some name theirs */
export function colorOf(value, bare = false) {
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(v)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    if (full.length === 8 && parseInt(full.slice(6), 16) < 200) return null;
    return full.length === 6 || full.length === 8 ? `#${full.slice(0, 6)}` : null;
  }
  const call = /^(rgba?|hsla?|oklch)\(([^()]{3,80})\)$/.exec(v);
  const parts = (call ? call[2] : bare ? v : '').split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const numbers = parts.map((part) => Number.parseFloat(part));
  if (numbers.some((x) => !Number.isFinite(x))) return null;
  if (parts.length === 4 && numbers[3] / (parts[3].endsWith('%') ? 100 : 1) < 0.8) return null;
  const share = (/** @type {number} */ i, /** @type {number} */ whole) => (parts[i].endsWith('%') ? numbers[i] / 100 : numbers[i] / whole);
  if (!call) return parts[1].endsWith('%') && parts[2].endsWith('%') ? fromHsl(numbers[0], share(1, 100), share(2, 100)) : null;
  if (call[1].startsWith('rgb')) return hexOf(255 * share(0, 255), 255 * share(1, 255), 255 * share(2, 255));
  if (call[1].startsWith('hsl')) return fromHsl(((numbers[0] % 360) + 360) % 360, share(1, 100), share(2, 100));
  return fromOklch(share(0, 1), numbers[1], numbers[2]);
}

/* what stands in for a font of one's own, on every site */
const COMMON = /^(?:inherit|initial|unset|revert|serif|sans-serif|monospace|cursive|system-ui|ui-[\w-]+|-apple-system|blinkmacsystemfont|segoe ui.*|arial|helvetica(?: neue)?|roboto|oxygen|ubuntu|cantarell|noto sans|open sans|fira sans|droid sans|times(?: new roman)?|georgia|courier.*|menlo|monaco|consolas|sfmono.*|sf mono|liberation.*|dejavu.*|apple color emoji|noto color emoji|microsoft yahei|pingfang sc|pingfang tc|hiragino.*|simsun|simhei|宋体|微软雅黑|黑体|tahoma|verdana|\$.*)$/i;
/** The first font a list names that is a choice. @param {string} list */
function fontOf(list) {
  for (const raw of list.split(',')) {
    const bare = raw.trim().replace(/^['"]|['"]$/g, '').replace(/^__(.+?)_[0-9a-f]{6}$/, '$1').replace(/_/g, ' ').trim();
    if (!bare || bare.length > 60 || /fallback|var\(|[(){};\\]/i.test(bare)) continue;
    if (COMMON.test(bare)) return null;
    return bare;
  }
  return null;
}
const BOLD = /** @type {Readonly<Record<string, number>>} */ ({ normal: 400, bold: 700, bolder: 800, lighter: 300 });

/** @param {string} css */
function withoutComments(css) {
  let out = '';
  for (let at = 0; ;) {
    const open = css.indexOf('/*', at);
    if (open < 0) return out + css.slice(at);
    out += `${css.slice(at, open)} `;
    const end = css.indexOf('*/', open + 2);
    if (end < 0) return out;
    at = end + 2;
  }
}

/**
 * The colors and letters a site's styles give it.
 * @param {string} written @returns {Styles}
 */
export function readStyles(written) {
  const css = withoutComments(written);
  /** @type {Map<string, string>} */
  const named = new Map();
  /** @type {{ on: string[], is: Map<string, string> }[]} */
  const told = [];
  /** @type {Map<string, number>} how often each color is written, by itself or by its name */
  const counts = new Map();
  /** @type {Map<string, number>} */
  const byName = new Map();
  /* rule after rule: what is between a `{` and the `}` or `{` after it is said of what stands before it */
  let from = 0;
  let before = '';
  for (let at = 0; at < css.length; at += 1) {
    const c = css.charCodeAt(at);
    if (c === 123) { before = css.slice(from, at); from = at + 1; } else if (c === 125) {
      if (at - from < 200_000 && !/@font-face/i.test(before)) read(before, css.slice(from, at));
      from = at + 1;
      before = '';
    }
  }
  function read(/** @type {string} */ on, /** @type {string} */ block) {
    /** @type {Map<string, string>} */
    const is = new Map();
    for (const line of block.split(';')) {
      const colon = line.indexOf(':');
      if (colon < 1) continue;
      const key = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).replace(/!important/i, '').trim();
      if (!value || value.length > 400) continue;
      if (key.startsWith('--')) { if (!named.has(key)) named.set(key, value); continue; }
      is.set(key, value);
      if (/^(?:background(?:-color)?|color|fill|border(?:-color)?)$/.test(key)) {
        for (const word of value.match(/#[0-9a-f]{3,8}\b|(?:rgba?|hsla?|oklch)\([^()]{3,80}\)/gi) ?? []) { const hex = colorOf(word); if (hex) counts.set(hex, (counts.get(hex) ?? 0) + 1); }
        for (const [, name] of value.matchAll(/var\(\s*(--[\w-]+)/g)) byName.set(name.toLowerCase(), (byName.get(name.toLowerCase()) ?? 0) + 1);
      }
    }
    const names = on.split(',').map((one) => one.trim().toLowerCase());
    if (names.some((one) => /^(?:html|body|:root|h1|h2|\.h1)$/.test(one))) told.push({ on: names, is });
  }
  /** What a value says once the names in it are looked up. @param {string | undefined} value */
  const said = (value, deep = 0) => {
    let out = value;
    for (; out && deep < 4 && out.includes('var('); deep += 1) out = out.replace(/var\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g, (_, /** @type {string} */ name, /** @type {string | undefined} */ other) => named.get(name.toLowerCase()) ?? other ?? '');
    return out?.trim();
  };
  const last = (/** @type {readonly string[]} */ on, /** @type {string} */ key) => told.filter((one) => one.on.some((name) => on.includes(name)) && one.is.has(key)).map((one) => said(one.is.get(key))).at(-1);
  const PAGE = ['body', 'html', ':root'];
  const letters = (/** @type {readonly string[]} */ on) => {
    const short = last(on, 'font');
    const family = fontOf(last(on, 'font-family') ?? short?.replace(/^.*?\d(?:px|r?em|%|pt|v[wh]|ch|ex)(?:\s*\/\s*[\w.%]+)?\s+/i, '') ?? '');
    if (!family) return undefined;
    const heavy = last(on, 'font-weight') ?? /\b([1-9]00|bold)\b/.exec(short ?? '')?.[1] ?? '';
    const weight = BOLD[heavy] ?? Number(heavy);
    return { family, ...(weight >= 1 && weight <= 1000 ? { weight } : {}) };
  };
  /* colors called its own: its brand's before its primary one, a plain name before a step of a scale */
  const own = [...named].flatMap(([key, value]) => {
    if (/foreground|contrast|text|hover|active|focus|disabled|border|ring|shadow|muted|gradient|opacity|bg|background|(?:^|-)on-|-(?:rgb|[5-9]0|50|100|200|300|800|900|950|lightest|lighter|light|darkest|darker|dark|content|fg)$/.test(key)) return [];
    const rank = /brand/.test(key) ? 0 : /primary/.test(key) ? 1 : /theme|main(?:-|$)|key-/.test(key) ? 2 : /accent/.test(key) ? 3 : /secondary/.test(key) ? 4 : -1;
    const hex = rank < 0 ? null : colorOf(said(value) ?? '', true);
    return hex ? [{ hex, rank: rank + (/\d/.test(key) ? 0.5 : 0) + (/(?:-|^)(?:4|6|7)00$/.test(key) ? 0.2 : 0) }] : [];
  }).sort((a, b) => a.rank - b.rank);
  for (const [name, times] of byName) { const hex = colorOf(said(named.get(name)) ?? '', true); if (hex) counts.set(hex, (counts.get(hex) ?? 0) + times); }
  const ground = colorOf(last(PAGE, 'background-color') ?? last(PAGE, 'background') ?? '', true);
  const words = colorOf(last(PAGE, 'color') ?? '', true);
  const [title, text] = [letters(['h1', '.h1']) ?? letters(['h2']), letters(PAGE)];
  return {
    said: [...new Set(own.map(({ hex }) => hex))].slice(0, 8),
    often: [...counts].filter(([, times]) => times >= 2).sort((a, b) => b[1] - a[1]).map(([hex]) => hex).slice(0, 24),
    ...(ground ? { ground } : {}), ...(words ? { words } : {}), ...(title ? { title } : {}), ...(text ? { text } : {}),
  };
}

/* ── its logo ── */

/**
 * A logo drawn in a page as a file of its own, or null: one that is made of other parts of the page, or of nothing.
 * What could run or be fetched is left out of it, and what takes the color around it is near black.
 * @param {string} svg
 */
export function svgFile(svg) {
  if (svg.length > 1 << 20) return null;
  let opened = '';
  let out = '';
  let shapes = 0;
  /** @type {string | null} */
  let skip = null;
  let words = 0;
  const ids = new Set([...svg.matchAll(/\sid=["']([^"']{1,200})["']/g)].map((m) => m[1]));
  for (const tag of tagsOf(svg.replace(/^\s*<svg/i, '<svg-'))) {
    const name = tag.name === 'svg-' ? 'svg' : tag.name;
    if (words && !skip) out += escaped(entities(tag.before));
    if (skip) { if (tag.closing && name === skip) skip = null; continue; }
    if (name === 'script' || name === 'foreignobject' || name === 'iframe' || name === 'a' || name === 'image' || name.startsWith('animate') || name === 'set') { if (!tag.closing && !/\/>$/.test(tag.whole) && name !== 'script' && name !== 'a') skip = name; continue; }
    if (name === 'text') words += tag.closing ? -1 : /\/>$/.test(tag.whole) ? 0 : 1;
    if (tag.closing) { out += `</${WORDS[name] ?? name}>`; continue; }
    /* one within another ends where this reading of it does not see it */
    if (name === 'svg' && opened) return null;
    /** @type {string[]} */
    const kept = [];
    for (const [key, raw] of Object.entries(tag.attrs)) {
      const value = raw.replace(/currentcolor/gi, '#111111');
      if (!/^[a-z][\w:-]*$/.test(key) || key.startsWith('on') || (key === 'style' && /url\(\s*['"]?(?!#)|expression|@import/i.test(value))) continue;
      if (key === 'href' || key === 'xlink:href') {
        /* a part of it drawn elsewhere in the page cannot come along */
        if (!value.startsWith('#') || !ids.has(value.slice(1))) { if (name === 'use') return null; continue; }
        kept.push(`href="${escaped(value)}"`);
        continue;
      }
      if (key === 'xmlns' || key.startsWith('xmlns:') || (name === 'svg' && !opened && (key === 'width' || key === 'height' || key === 'class' || key === 'style'))) continue;
      kept.push(`${WORDS[key] ?? key}="${escaped(value)}"`);
    }
    if (/^(?:path|circle|ellipse|rect|polygon|polyline|line|text|use)$/.test(name)) shapes += 1;
    if (name === 'svg' && !opened) {
      const { viewbox, width = '', height = '' } = tag.attrs;
      const [w, h] = viewbox ? viewbox.trim().split(/[\s,]+/).map(Number).slice(2) : [Number.parseFloat(width), Number.parseFloat(height)];
      if (!(w > 0 && h > 0)) return null;
      opened = `<svg xmlns="http://www.w3.org/2000/svg"${viewbox ? '' : ` viewBox="0 0 ${w} ${h}"`} width="${Math.round((w / h) * 240)}" height="240"${kept.length ? ` ${kept.join(' ')}` : ''}>`;
      out += opened;
      continue;
    }
    if (name === 'style') { out += `<style>${styleKept(tag.inside)}</style>`; continue; }
    if (name === 'title') continue;
    out += `<${WORDS[name] ?? name}${kept.length ? ` ${kept.join(' ')}` : ''}${/\/>$/.test(tag.whole) ? '/' : ''}>`;
  }
  return opened && shapes ? out : null;
}
/* a logo's styles, out of the wrapper some programs write them in: nothing of them is fetched, and no `<` is left, whole
   tag or not, for a reader to take as one */
const styleKept = (/** @type {string} */ css) => css.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/@import[^;]*;?|url\((?!\s*['"]?#)[^)]*\)/gi, '').replace(/</g, '').replace(/currentcolor/gi, '#111111');
const escaped = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
/* the names an SVG file has in capitals too, which a page does not mind */
const WORDS = /** @type {Readonly<Record<string, string>>} */ (Object.fromEntries(['viewBox', 'preserveAspectRatio', 'linearGradient', 'radialGradient', 'clipPath', 'gradientUnits', 'gradientTransform', 'patternUnits', 'patternTransform', 'maskUnits', 'maskContentUnits',
  'clipPathUnits', 'primitiveUnits', 'filterUnits', 'stdDeviation', 'textPath', 'textLength', 'lengthAdjust', 'pathLength', 'spreadMethod', 'feGaussianBlur', 'feOffset', 'feBlend', 'feFlood', 'feColorMatrix', 'feComposite', 'feMerge', 'feMergeNode', 'feDropShadow', 'startOffset', 'baseFrequency', 'numOctaves', 'tableValues'].map((word) => [word.toLowerCase(), word])));

/** What a picture's bytes are, by their beginning: a logo is one of these. @param {Buffer} bytes */
export function pictureKind(bytes) {
  if (bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47) return '.png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return '.jpg';
  if (bytes.length > 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return '.webp';
  const head = bytes.toString('utf8', 0, 4096);
  return /<svg[\s>]/i.test(head) && !/<html|<body|<!doctype html/i.test(head) ? '.svg' : null;
}

/** How many pixels one is wide and high, where that is cheap to say: an icon of a few is no logo. @param {Buffer} bytes @param {string} ext */
const tooSmall = (bytes, ext) => ext === '.png' && bytes.length > 24 && Math.max(bytes.readUInt32BE(16), bytes.readUInt32BE(20)) < 64;

/** @param {MarkAt} at @param {AbortSignal} signal */
async function markFrom(at, signal) {
  if ('svg' in at) { const file = svgFile(at.svg); return file ? { bytes: Buffer.from(file), ext: '.svg' } : null; }
  /** @type {Buffer} */
  let bytes;
  if (at.url.startsWith('data:')) {
    const comma = at.url.indexOf(',');
    bytes = /;base64/i.test(at.url.slice(0, comma)) ? Buffer.from(at.url.slice(comma + 1), 'base64') : Buffer.from(decodeURIComponent(at.url.slice(comma + 1)));
  } else ({ bytes } = await publicFile(at.url, { signal, accept: 'image/svg+xml,image/png,image/webp,image/jpeg;q=0.9,image/*;q=0.5', most: MARK_MAX }));
  const ext = pictureKind(bytes);
  if (!ext || tooSmall(bytes, ext)) return null;
  if (ext !== '.svg') return { bytes, ext };
  const text = bytes.toString('utf8');
  const file = svgFile(text.slice(text.search(/<svg[\s>]/i)));
  return file ? { bytes: Buffer.from(file), ext } : null;
}

/** An address as one types it. @param {string} typed */
export function siteAddress(typed) {
  /* a line copied out of an app has words around its link */
  const found = /https?:\/\/[^\s"'<>，。；、）】]+/i.exec(typed)?.[0] ?? typed.trim();
  try { const at = new URL(/^https?:\/\//i.test(found) ? found : `https://${found}`); return at.hostname.includes('.') || at.hostname === 'localhost' ? at.href : null; } catch { return null; }
}

/**
 * The brand a web site is of. Throws a short reason when the page itself cannot be read; what it does not say is left out.
 * @param {string} address @param {AbortSignal} [stop] @returns {Promise<SiteBrand>}
 */
export async function siteBrand(address, stop) {
  const signal = AbortSignal.any([AbortSignal.timeout(WAIT_MS), ...(stop ? [stop] : [])]);
  const page = await publicFile(address, { signal });
  if (page.type && !/html/i.test(page.type)) throw new Error('it is not a web page.');
  const site = readSite(page.text(), page.url);
  const sheets = await Promise.all(site.sheets.map((url) => publicFile(url, { signal, accept: 'text/css,*/*;q=0.1', most: SHEET_MAX }).then((sheet) => sheet.text(), () => '')));
  const styles = readStyles([...sheets, site.styles].join('\n'));
  /** @type {{ bytes: Buffer, ext: string } | null} */
  let mark = null;
  const tries = [...site.marks.slice(0, MARKS), { url: new URL('/apple-touch-icon.png', page.url).href }];
  for (const at of tries) { mark = await markFrom(at, signal).catch(() => null); if (mark || signal.aborted) break; }
  const { said, ...rest } = styles;
  return { site: page.url, name: site.name, line: site.line, ...rest, said: [...new Set([...said, ...(site.theme ? [site.theme] : [])])], ...(mark ? { mark } : {}) };
}

/** The ending a picture of one's own has, when it is one a page draws. @param {string} path */
export const drawnEnding = (path) => { const ext = extname(path).toLowerCase(); return ext === '.jpeg' ? '.jpg' : ['.svg', '.png', '.jpg', '.webp'].includes(ext) ? ext : null; };

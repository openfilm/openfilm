// @ts-check
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fadeGain } from './film-doc.mjs';
import { FilmPage, HOST_FLAG, watchPagePlanning } from './host.mjs';
import { pagesAlone } from './compose.mjs';
import { metalWindows } from './metal-layers.mjs';
import { overlayHolds } from './css-motion.mjs';
import { handsOver } from './metal-live.mjs';

// A scheduling hint only. Reuse also requires the real frame's DOM, styles, clock and loaded resources.
export const EMPTY_PAGE_FRAME = /^\s*window\.film\s*=\s*\{\s*(?:(?:width|height|duration)\s*:\s*\d+(?:\.\d+)?\s*,\s*)*frame\s*\(\s*\w*\s*\)\s*\{\s*\}\s*,?\s*\}\s*;?\s*$/;
// What a script says when it may reach out of its page. `inspect`, which runs in the page, holds the same words.
export const REACHES_OUT = /\b(?:parent|frameElement|opener|postMessage|__filmEditor|__filmSounds|import|eval|VideoFrame|HTMLVideoElement|captureStream)\b|(?<!\.)\btop\b|\b(?:window|self|globalThis)\.top\b|['"]video['"]/;
/** Whether a script says that it gets at the page around its own by `top`, which the browser lets nobody watch as
 * `observePage` watches the other ways there. What it calls so itself is a number or a box, not a window.
 * @param {string} text */
export function reachesTop(text) {
  const said = text.replace(/(?<![^\s;{}),])\/\/[^\n]*|\/\*(?=[\s*!])[\s\S]*?\*\//g, '');
  if (/\b(?:window|self|globalThis)\s*(?:(?:\?\.|\.)\s*top\b|\[\s*['"`]top['"`])|(?<![\w$-])top\s*(?:\?\.|\.)\s*(?:document|frames|film\w*|__\w+|location|window|parent|top|self|opener|postMessage)\b/.test(said)) return true;
  if (!/(?<![.\w$'"`/-])top(?![\w$'"`/-])(?!\s*(?:[:(]|=(?!=)))|\?\s*top\s*:/.test(said)) return false;
  const named = [
    /\b(?:const|let|var)\s(?:[^;()=]*?[\s,{[:])?top(?:\s*(?:=(?!=)|[,;}\]])|\s+(?:of|in)\b)/, // const top, const { left, top }, for (const top of …)
    /\b(?:const|let|var)\b[^;]*?,\s*top\s*=(?!=)|\b(?:const|let|var)\b[^;()]*,\s*top\s*[,;}\]]/, // let a = 1, top = 2
    /(?<!\b(?:if|while|for|switch|with)\s*)\([^()]*\btop\b[^()]*\)\s*(?:=>|\{)|\btop\s*=>|\bfunction\s+top\s*\(/, // (left, top) => …
    /\[[^\][()]*\btop\b[^\][()]*\]\s*(?:,\s*\w+\s*)?\)\s*=>/, // ([left, top], i) => …
    /\b(?:float|int|[biu]?vec[234]|mat[234])\s+(?:\w+\s*,\s*)*top\b/, // uniform vec3 top, in a shader
  ];
  return !named.some((way) => way.test(said));
}
const MAX_PICTURES = 64;
/** The most frames looked over at once for those on which a page stands still. */
const LOOK = 64;
const MAX_BYTES = 48 * 1024 * 1024;

/** A script or event can modify CSSOM or schedule a callback and then remove the evidence from the markup.
 * Install before loading the authored document, including when the timeline wakes a page again.
 * @param {{host:string, empty:string, paths?:string[], watch?:boolean}} [clock] Only the isolated overlay tab sets the initial CSS clock.
 * `watch`: a page may do as it likes there (`inspect`'s `open`), and is seen getting at the one around it, or at a video of its own. */
export function observePage(clock) {
  if (window === window.top) return;
  let edited = false;
  Object.defineProperty(window, '__filmMetalEdited', { get: () => edited });
  if (clock?.watch) {
    // The host's own script asks for its surroundings once, before it sets the clock (host.mjs FILM_CLOCK).
    const seen = () => { if (/** @type {any} */ (window).filmHost?.time) edited = true; };
    const watched = (/** @type {object} */ owner, /** @type {'get' | 'set'} */ way, /** @type {string[]} */ names) => {
      for (const name of names) {
        const own = Object.getOwnPropertyDescriptor(owner, name), does = /** @type {((...given: any[]) => any) | undefined} */ (own?.[way]);
        if (does) Object.defineProperty(owner, name, { ...own, [way](/** @type {any[]} */ ...given) { seen(); return does.apply(this, given); } });
      }
    };
    watched(window, 'get', ['parent', 'frameElement', 'opener']);
    watched(HTMLMediaElement.prototype, 'set', ['src', 'srcObject', 'currentTime']);
    performance.setResourceTimingBufferSize(1e5);
  }
  // An entrance can start on the wall clock before the first seek. Chromium
  // can then retain different subpixel offsets in different workers. For
  // checked CSS pages, pause as soon as the parser inserts the page script.
  let primed = !clock || clock.paths?.includes(location.pathname) === false;
  const prime = () => {
    if (primed || !clock || edited || document.scripts.length !== 2) return;
    const [host, script] = document.scripts;
    if (host.text !== clock.host || script.src || !new RegExp(clock.empty).test(script.text)
      || document.querySelector('iframe, video, audio, object, embed, canvas, svg')
      || /\bon[a-z]+\s*=/i.test(document.documentElement.outerHTML)) return;
    if (!document.getAnimations().length) return;
    /** @type {any} */ (window).filmHost?.settle?.(0);
    primed = true;
  };
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.attributeName?.startsWith('on') || record.target instanceof HTMLScriptElement && record.removedNodes.length ||
        [...record.removedNodes].some(node => node instanceof Element && (node.matches('script') || node.querySelector('script')))) {
        edited = true;
        observer.disconnect();
        return;
      }
    }
    if (!primed && document.readyState === 'loading') prime();
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true });
  if (!primed) document.addEventListener('DOMContentLoaded', prime, { once: true, capture: true });
}

/** Whether a page's own text says that a tab of pages alone cannot draw it over footage: `inspect` would refuse each part
 * it is in, once the tab is open. @param {string} text @param {boolean} [open] as `inspect`'s */
export const needsStage = (text, open = false) => [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].some(([, body]) => open ? reachesTop(body) : REACHES_OUT.test(body))
  || (open ? /\bbackdrop-filter\s*:(?!\s*none\b)/i : /\b(?:mix-blend-mode|backdrop-filter)\s*:(?!\s*(?:normal|none)\b)/i).test(text);

/** Read before pagesAlone hides the footage. metalLayers checks foreground order for each window.
 * @param {{ photos: boolean, flat: string[] }} how Whether the compositor draws the photos too, and the pages it does. */
function intervals({ photos, flat }) {
  const stage = /** @type {any} */ (window).__filmEditor?.stage;
  if (!stage) return null;
  const clips = /** @type {any[]} */ (stage.clips());
  for (const c of clips) if (flat.includes(c.id)) c.hidden = true;
  return clips.filter(c => !c.hidden && !c.disabled && !c.missing && c.kind !== 'sound' && c.kind !== 'video' && !(photos && c.kind === 'still'))
    .map(c => ({ id: String(c.id), at: Number(c.at), end: Number(c.end), length: Number(c.span.length), fade: c.fade,
      blocked: c.kind !== 'page' || c.el?.tagName !== 'IFRAME' }));
}

/** Index of the next event after this sample. Timing markup on unstyled words can change on
 * either side of a chunk boundary without changing the visible caption.
 * @param {number[]} changes @param {number} frame */
function nextCaption(changes, frame) {
  let lo = 0, hi = changes.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (changes[mid] <= frame) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Inspect the visible frame after FilmPage.seek has advanced the nested clocks and waited for painted RAF work.
 * A bare no-op page with no source of change can stand until the next clip boundary. Otherwise capture every frame.
 * `open`: each frame is a picture of its own, and `observePage` watches what the pages reach for. Any script may run then,
 * from a file and beside captions too; `said` is what the caller is still to read of theirs, each once.
 * @param {{ ids: string[], host: string, empty: string, whole?: boolean, cssClock?: boolean, caption?: number, open?: boolean }} how
 * @returns {{ key: string | null, said?: { id: string, texts?: string[], files?: string[] }[] } | null} */
export function inspect({ ids, host, empty, whole = false, cssClock = false, caption, open = false }) {
  if (whole) {
    if (document.getAnimations().length || document.fonts.status !== 'loaded' ||
      document.querySelector('video, canvas, img, svg, embed, object, marquee, link[rel=stylesheet], meta[http-equiv]')) return null;
    for (const el of document.querySelectorAll('*')) {
      if (el.shadowRoot || el.getAttributeNames().some(name => name.startsWith('on'))) return null;
    }
  }
  const stage = /** @type {any} */ (window).__filmEditor.stage;
  const active = /** @type {any[]} */ (stage.clips()).filter(c => c.el?.style.visibility === 'visible');
  if (active.length !== ids.length) return null;
  const state = [];
  if (caption !== undefined) {
    const layers = [...document.querySelectorAll('[data-film-captions]')];
    if (!layers.length || document.fonts.status !== 'loaded' || layers.some(el => el.getAnimations({ subtree: true }).length)) return null;
    if (!ids.length && layers.every(el => !el.childElementCount)) return { key: '' };
    // CSS sampling advances the caption clock too. The draw loop independently checks its events.
    if (!cssClock) state.push(caption);
  } else if (stage.captions().length) return null;
  const independent = (/** @type {CSSStyleDeclaration} */ css) => css.mixBlendMode === 'normal' && css.backdropFilter === 'none';
  // A page's own blending ends at its frame. What is blurred behind a card of its is the footage, too.
  const confined = open ? (/** @type {CSSStyleDeclaration} */ css) => css.backdropFilter === 'none' : independent;
  /** @type {{ id: string, texts?: string[], files?: string[] }[]} */
  const said = [];
  /** The scripts, and of each page how many files, that the caller has been told of. @type {WeakMap<object, number>} */
  const told = /** @type {any} */ (window).__filmMetalTold ??= new WeakMap();
  /** @type {[object, number][]} */
  const telling = [];
  const unsafe = /\b(?:parent|frameElement|opener|postMessage|__filmEditor|__filmSounds|import|eval|VideoFrame|HTMLVideoElement|captureStream)\b|(?<!\.)\btop\b|\b(?:window|self|globalThis)\.top\b|['"]video['"]/;
  const still = new RegExp(empty);
  let fixed = true;
  for (const [i, clip] of active.entries()) {
    if (clip.kind !== 'page' || String(clip.id) !== ids[i] || !clip.drawn || !clip.win) return null;
    const win = clip.win;
    const doc = /** @type {Document} */ (win.document);
    const frame = /** @type {HTMLIFrameElement} */ (clip.el);
    const style = getComputedStyle(frame);
    if (doc.readyState !== 'complete' || doc.fonts.status !== 'loaded' || win.location.origin !== location.origin
      || !independent(style) || style.visibility !== 'visible' || !frame.parentElement || !independent(getComputedStyle(frame.parentElement))
      || doc.querySelector('video, audio, iframe, object, embed') || win.__filmEditor) return null;
    const [first, ...scripts] = [...doc.scripts];
    if (!first || first.text !== host || first.src) return null;
    if (open) {
      if (win.__filmMetalEdited !== false) return { key: null, said: [{ id: ids[i] }] };
      /** @type {PerformanceResourceTiming[]} */
      const loaded = win.performance.getEntriesByType('resource');
      const more = scripts.filter(s => !told.has(s));
      const texts = more.map(s => s.src ? '' : s.text).filter(Boolean);
      const files = [...more.map(s => s.src).filter(Boolean),
        ...loaded.slice(told.get(win) ?? 0).filter(e => e.initiatorType === 'script' || /\.[cm]?js$/i.test(new URL(e.name).pathname)).map(e => e.name)];
      telling.push([win, loaded.length], .../** @type {[object, number][]} */ (more.map(s => [s, 1])));
      if (texts.length || files.length) said.push({ id: ids[i], texts, files });
    } else if (win.__filmMetalEdited !== false || scripts.some(s => s.src || unsafe.test(s.text))) return null;
    const scripted = scripts.length !== 1 || !still.test(scripts[0].text);
    if (caption !== undefined && scripted && !open) return null;
    if (scripted
      || clip.moves || clip.faded || clip.overrides?.length || frame.getAnimations().length || (!cssClock && doc.getAnimations().length)
      || doc.adoptedStyleSheets.length || doc.querySelector('canvas, img, picture, link, marquee, input, textarea, select, [contenteditable], [autofocus]')) fixed = false;
    if ((whole || cssClock) && (doc.querySelector('meta[http-equiv], progress, meter, details, dialog') || win.filmHost?.frameRequested)) return null;
    for (const el of doc.querySelectorAll('*')) {
      if (el.shadowRoot || !confined(win.getComputedStyle(el))) return null;
      // SMIL can start later without changing the markup or appearing in getAnimations().
      // Hold only self-contained geometry, never an SVG on the sampled CSS clock.
      if (fixed && el.namespaceURI === 'http://www.w3.org/2000/svg' && (cssClock
        || !/^(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon|title|desc)$/.test(el.localName)
        || el.hasAttribute('href') || el.hasAttribute('xlink:href'))) fixed = false;
      if (el.scrollTop || el.scrollLeft) fixed = false;
      for (const name of el.getAttributeNames()) if (name.startsWith('on')) {
        if (caption !== undefined && !open || unsafe.test(el.getAttribute(name) ?? '')) return null;
        fixed = false;
      }
    }
    if (fixed) {
      const css = [...doc.styleSheets].flatMap(sheet => [...sheet.cssRules].map(rule => rule.cssText));
      const markup = doc.documentElement.outerHTML;
      const text = markup + css.join('');
      if (cssClock && /:(?:hover|active|focus|target|visited|link|any-link|has)\b|\bscript\b/i.test(css.join(''))) fixed = false;
      if (/\b(?:url|image-set|paint)\s*\(|@import|\btransition[-\w]*\s*:/i.test(text)
        || !cssClock && /@keyframes|\banimation[-\w]*\s*:/i.test(text)) fixed = false;
      state.push(clip.id, win.location.href, markup, css, frame.style.cssText, frame.getBoundingClientRect().toJSON());
    }
  }
  for (const [what, count] of telling) told.set(what, count);
  return { key: fixed ? JSON.stringify(state) : null, ...(said.length ? { said } : {}) };
}

/** @typedef {{ overlay?: string, overlays?: string[], overlayIndices?: number[] }} Overlay */
/** @param {{browser: import('playwright-core').Browser & {unseen?:boolean}, site: {url:string, usedExternal:()=>boolean}, entry:string,
 * scale:number, fps:number, end:number, signal?:AbortSignal, measured?:import('playwright-core').Page, onCapture?:(ms:number)=>void,
 * expected?:{first:number,last:number,windows:import('./metal-layers.mjs').MetalWindow[],cssPaths?:string[],looks?:boolean,live?:boolean,flat?:string[]}}} options */
export async function metalPages({ browser, site, entry, scale, fps, end, signal, expected, measured, onCapture }) {
  signal?.throwIfAborted();
  if (site.usedExternal() || !(fps > 0 && scale > 0 && end > 0)) return null;
  /** @type {import('playwright-core').BrowserContext | undefined} */
  let context;
  /** @type {Promise<void> | undefined} */
  let closing;
  // Own this one context even while film.ready is pending. Cancelling it must leave sibling tabs running.
  const close = async () => {
    signal?.removeEventListener('abort', cancel);
    if (context) await (closing ??= context.close().catch(() => {}));
  };
  const cancel = () => { void close(); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    /** @type {import('playwright-core').Browser} */
    const owned = Object.create(browser);
    owned.newContext = async options => {
      context = await browser.newContext(options);
      signal?.throwIfAborted();
      await context.addInitScript(observePage, { host: HOST_FLAG, empty: EMPTY_PAGE_FRAME.source, paths: expected?.cssPaths, watch: !!browser.unseen });
      return context;
    };
    const tab = await FilmPage.open(owned, site.url, entry, { scale, transparent: true, offline: true, overlayFrom: expected ? measured : null });
    const unsafe = () => !!closing || site.usedExternal() || !!tab.externalRequests.size || !!tab.problems.length;
    // A page can choose a different duration at delivery scale. Never lay a
    // transparent capture over footage planned from a different set of cuts.
    const changes = expected?.windows.some(c => c.kind === 'captions')
      ? [...new Set(expected.windows.flatMap(c => c.changes ?? []))].sort((a, b) => a - b) : null;
    if (expected) {
      const actual = await watchPagePlanning(tab.page, metalWindows(tab.page, expected.first, expected.last, fps, end, !!changes, expected.looks, false, expected.live));
      if (!isDeepStrictEqual(expected.windows, actual)) { await close(); signal?.throwIfAborted(); return null; }
    }
    const spans = await watchPagePlanning(tab.page, tab.page.evaluate(intervals, { photos: !!expected?.looks, flat: expected?.flat ?? [] }));
    if (!spans || unsafe()) { await close(); signal?.throwIfAborted(); return null; }
    const capture = async () => {
      const started = performance.now();
      try { return await tab.capture({ format: 'png' }); }
      finally { onCapture?.(performance.now() - started); }
    };
    await pagesAlone(tab);
    // Only the headless PNG reader takes a fresh surface immediately after the seek.
    const captureNext = process.platform === 'win32' && !process.env.PLAYWRIGHT_LEGACY_SCREENSHOT && !handsOver(tab);
    // Keep only the checker and its constant arguments in this tab. Each live frame still inspects the
    // current documents and resources. The context owns the handle, including on cancellation or navigation.
    const checker = handsOver(tab) ? await watchPagePlanning(tab.page, tab.page.evaluateHandle(
      `(how => (${inspect})({ ...how, host: ${JSON.stringify(HOST_FLAG)}, empty: ${JSON.stringify(EMPTY_PAGE_FRAME.source)} }))`
    )) : null;
    /** The pages that get at more than their own, and what each script file says of that. @type {Set<string>} */
    const outside = new Set();
    /** @type {Map<string, Promise<boolean>>} */
    const files = new Map();
    const reaches = (/** @type {string} */ url) => {
      let says = files.get(url);
      if (!says) files.set(url, says = fetch(url, { signal }).then(async r => !r.ok || reachesTop(await r.text())).catch(() => true));
      return says;
    };
    // Keep one static raster between calls. Per-window deduplication also covers non-adjacent identical PNGs.
    /** @type {{ key: string, png: string, bytes: number } | undefined} */
    let last;
    /** Each frame of a part in its turn: `none` of the pages is there, they are the `same` as on the one before, or it is a
     * `picture` of its own (its `key` where nothing on it moves; false: it could not be had). False once a frame's pages
     * cannot be drawn apart from the footage. `over`: they are drawn while the footage is composed. Any script may run then
     * (`inspect`'s `open`), and frames on which a page has come to rest are looked for again and again, not in a part of
     * the length of one look alone.
     * @param {number} a @param {number} b @param {{ staticOnly?: boolean, over?: boolean }} how
     * @param {{ none: () => void, same: () => void, picture: (key: string | null) => Promise<boolean> }} to */
    const frames = async (a, b, { staticOnly = false, over = false }, to) => {
      if (unsafe() || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b <= a) return false;
      if (changes && expected && (a < expected.first || b > expected.last)) return false;
      let next = changes ? nextCaption(changes, a) : 0;
      let held = '';
      /** Whether the page stands as it did a frame before, from `since` on, and where that is asked next. @type {boolean[]} */
      let holds = [];
      let since = a, look = a;
      let fading = false;
      const at = (/** @type {number} */ f) => Math.min(f / fps, end - 1e-4);
      const layers = spans.filter(c => c.at <= at(b - 1) && c.end > at(a));
      for (let f = a; f < b; f++) {
        signal?.throwIfAborted();
        const t = at(f);
        const visible = layers.filter(c => t >= c.at && t < c.end);
        if (visible.some(c => c.blocked || outside.has(c.id))) return false;
        const ids = visible.map(c => c.id);
        if (!ids.length && !changes) { to.none(); held = ''; continue; }
        const active = JSON.stringify(ids);
        // The picture contains both layers. Reuse it only if neither the caption nor the title changes.
        const changed = changes?.[next] === f;
        if (changed) next++;
        // Each frame of a page's fade is a picture of its own, and so is the first after it.
        const faded = fading;
        fading = visible.some(c => c.fade && fadeGain(t - c.at, c.length, c.fade) < 1);
        if (!changed && !faded && !fading && (active === held || holds[f - since])) { to.same(); continue; }
        await tab.seek(t, { captureNext });
        const inspectFrame = async (cssClock = false) => {
          const how = { ids, cssClock, caption: changes ? next : undefined, open: over };
          const found = await watchPagePlanning(tab.page, over && checker
            ? checker.evaluate((check, args) => check(args), how)
            : tab.page.evaluate(inspect, { ...how, host: HOST_FLAG, empty: EMPTY_PAGE_FRAME.source }));
          for (const { id, texts, files } of found?.said ?? []) {
            if (!texts || !files || texts.some(reachesTop) || (await Promise.all(files.map(reaches))).includes(true)) outside.add(id);
          }
          return ids.some(id => outside.has(id)) ? null : found;
        };
        const frame = await inspectFrame();
        signal?.throwIfAborted();
        if (frame?.key === '') { to.none(); held = active; continue; }
        if (!frame || unsafe() || staticOnly && !frame.key) return false;
        const key = frame.key && createHash('sha256').update(frame.key).digest('hex');
        if (!await to.picture(key)) return false;
        held = key ? active : '';
        if (key || staticOnly || visible.length !== 1 || expected?.cssPaths?.length === 0 || (over ? f < look : f > a)) continue;
        since = f;
        look = f + 1;
        while (look < Math.min(b, f + LOOK) && layers.every(c => (at(look) >= c.at && at(look) < c.end) === (c === visible[0]))) look++;
        holds = over || look === b ? await overlayHolds(tab, f, look, at, signal, () => inspectFrame(true)) ?? [] : [];
      }
      return !unsafe();
    };
    /** @param {number} a @param {number} b @param {boolean} [staticOnly] @returns {Promise<Overlay | null>} */
    const draw = async (a, b, staticOnly = false) => {
      signal?.throwIfAborted();
      /** @type {Map<string, number>} */
      const seen = new Map();
      /** @type {number[]} */
      const indices = [];
      let bytes = 0;
      try {
        if (!await frames(a, b, { staticOnly }, {
          none() { indices.push(-1); },
          same() { indices.push(indices[indices.length - 1]); },
          async picture(key) {
            let picture = key && last?.key === key ? last : null;
            if (!picture) {
              const png = await capture();
              signal?.throwIfAborted();
              if (unsafe() || !png.length || png.length > MAX_BYTES) return false;
              picture = { key: key ?? '', png: png.toString('base64'), bytes: png.length };
              if (key) last = picture;
            }
            if (!seen.has(picture.png)) {
              bytes += picture.bytes;
              if (bytes > MAX_BYTES || seen.size >= MAX_PICTURES) return false;
              seen.set(picture.png, seen.size);
            }
            indices.push(/** @type {number} */ (seen.get(picture.png)));
            return true;
          },
        })) return null;
        if (!seen.size) return {};
        const overlays = [...seen.keys()];
        return overlays.length === 1 && !indices.includes(-1) ? { overlay: overlays[0] } : { overlays, overlayIndices: indices };
      } catch { signal?.throwIfAborted(); return null; }
    };
    /** The same, drawn while the footage under them is composed: as many pictures as there are, and none kept.
     * @param {number} a @param {number} b @returns {import('./metal-live.mjs').Live} */
    const live = (a, b) => ({
      tab,
      async draw(to) {
        /** @type {string | null} */
        let shown = null;
        let drawn;
        try {
          drawn = await frames(a, b, { over: true }, {
            none() { shown = null; to.none(); },
            same: () => to.same(),
            async picture(key) {
              const started = performance.now();
              if (key && key === shown) to.same(); else await to.picture();
              shown = key;
              onCapture?.(performance.now() - started);
              return true;
            },
          });
        } catch (error) {
          signal?.throwIfAborted();
          throw new Error('the pages over this part were not drawn', { cause: error });
        }
        if (!drawn) throw new Error('the pages over this part cannot be drawn apart from the footage');
      },
    });
    return { draw, live: handsOver(tab) ? live : null, close };
  } catch {
    await close();
    signal?.throwIfAborted();
    return null;
  }
}

// @ts-check
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fadeGain } from './film-doc.mjs';
import { FilmPage, HOST_FLAG, watchPagePlanning } from './host.mjs';
import { pagesAlone } from './compose.mjs';
import { metalWindows } from './metal-layers.mjs';
import { overlayHolds } from './css-motion.mjs';

// A scheduling hint only. Reuse also requires the real frame's DOM, styles, clock and loaded resources.
export const EMPTY_PAGE_FRAME = /^\s*window\.film\s*=\s*\{\s*(?:(?:width|height|duration)\s*:\s*\d+(?:\.\d+)?\s*,\s*)*frame\s*\(\s*\w*\s*\)\s*\{\s*\}\s*,?\s*\}\s*;?\s*$/;
// What a script says when it may reach out of its page. `inspect`, which runs in the page, holds the same words.
export const REACHES_OUT = /\b(?:parent|frameElement|opener|postMessage|__filmEditor|__filmSounds|import|eval|VideoFrame|HTMLVideoElement|captureStream)\b|(?<!\.)\btop\b|\b(?:window|self|globalThis)\.top\b|['"]video['"]/;
const MAX_PICTURES = 64;
const MAX_BYTES = 48 * 1024 * 1024;

/** A script or event can modify CSSOM or schedule a callback and then remove the evidence from the markup.
 * Install before loading the authored document, including when the timeline wakes a page again.
 * @param {{host:string, empty:string, paths?:string[]}} [clock] Only the isolated overlay tab sets the initial CSS clock. */
export function observePage(clock) {
  if (window === window.top) return;
  let edited = false;
  Object.defineProperty(window, '__filmMetalEdited', { get: () => edited });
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
 * it is in, once the tab is open. @param {string} text */
export const needsStage = (text) => [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].some(([, body]) => REACHES_OUT.test(body))
  || /\b(?:mix-blend-mode|backdrop-filter)\s*:(?!\s*(?:normal|none)\b)/i.test(text);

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
 * @param {{ ids: string[], host: string, empty: string, whole?: boolean, cssClock?: boolean, caption?: number }} how */
export function inspect({ ids, host, empty, whole = false, cssClock = false, caption }) {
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
    if (!first || first.text !== host || first.src || win.__filmMetalEdited !== false || scripts.some(s => s.src || unsafe.test(s.text))) return null;
    const scripted = scripts.length !== 1 || !still.test(scripts[0].text);
    if (caption !== undefined && scripted) return null;
    if (scripted
      || clip.moves || clip.faded || clip.overrides?.length || frame.getAnimations().length || (!cssClock && doc.getAnimations().length)
      || doc.adoptedStyleSheets.length || doc.querySelector('canvas, img, svg, picture, link, marquee, input, textarea, select, [contenteditable], [autofocus]')) fixed = false;
    if ((whole || cssClock) && (doc.querySelector('meta[http-equiv], progress, meter, details, dialog') || win.filmHost?.frameRequested)) return null;
    for (const el of doc.querySelectorAll('*')) {
      if (el.shadowRoot || !independent(win.getComputedStyle(el))) return null;
      if (el.scrollTop || el.scrollLeft) fixed = false;
      for (const name of el.getAttributeNames()) if (name.startsWith('on')) {
        if (caption !== undefined || unsafe.test(el.getAttribute(name) ?? '')) return null;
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
  return { key: fixed ? JSON.stringify(state) : null };
}

/** @typedef {{ overlay?: string, overlays?: string[], overlayIndices?: number[] }} Overlay */
/** @param {{browser: import('playwright-core').Browser, site: {url:string, usedExternal:()=>boolean}, entry:string,
 * scale:number, fps:number, end:number, signal?:AbortSignal, measured?:import('playwright-core').Page, onCapture?:(ms:number)=>void,
 * expected?:{first:number,last:number,windows:import('./metal-layers.mjs').MetalWindow[],cssPaths?:string[],looks?:boolean,flat?:string[]}}} options */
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
      await context.addInitScript(observePage, { host: HOST_FLAG, empty: EMPTY_PAGE_FRAME.source, paths: expected?.cssPaths });
      return context;
    };
    const tab = await FilmPage.open(owned, site.url, entry, { scale, transparent: true, offline: true, overlayFrom: expected ? measured : null });
    const unsafe = () => !!closing || site.usedExternal() || !!tab.externalRequests.size || !!tab.problems.length;
    // A page can choose a different duration at delivery scale. Never lay a
    // transparent capture over footage planned from a different set of cuts.
    const changes = expected?.windows.some(c => c.kind === 'captions')
      ? [...new Set(expected.windows.flatMap(c => c.changes ?? []))].sort((a, b) => a - b) : null;
    if (expected) {
      const actual = await watchPagePlanning(tab.page, metalWindows(tab.page, expected.first, expected.last, fps, end, !!changes, expected.looks));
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
    // Keep one static raster between calls. Per-window deduplication also covers non-adjacent identical PNGs.
    /** @type {{ key: string, png: string, bytes: number } | undefined} */
    let last;
    /** @param {number} a @param {number} b @param {boolean} [staticOnly] @returns {Promise<Overlay | null>} */
    const draw = async (a, b, staticOnly = false) => {
      signal?.throwIfAborted();
      if (unsafe() || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b <= a) return null;
      if (changes && expected && (a < expected.first || b > expected.last)) return null;
      let next = changes ? nextCaption(changes, a) : 0;
      /** @type {Map<string, number>} */
      const seen = new Map();
      /** @type {number[]} */
      const indices = [];
      let bytes = 0;
      let held = '';
      /** @type {boolean[] | null} */
      let holds = null;
      let fading = false;
      const at = (/** @type {number} */ f) => Math.min(f / fps, end - 1e-4);
      const layers = spans.filter(c => c.at <= at(b - 1) && c.end > at(a));
      try {
        for (let f = a; f < b; f++) {
          signal?.throwIfAborted();
          const t = at(f);
          const visible = layers.filter(c => t >= c.at && t < c.end);
          if (visible.some(c => c.blocked)) return null;
          const ids = visible.map(c => c.id);
          if (!ids.length && !changes) { indices.push(-1); held = ''; continue; }
          const active = JSON.stringify(ids);
          // The PNG contains both layers. Reuse it only if neither the caption nor the title changes.
          const changed = changes?.[next] === f;
          if (changed) next++;
          // Each frame of a page's fade is a picture of its own, and so is the first after it.
          const faded = fading;
          fading = visible.some(c => c.fade && fadeGain(t - c.at, c.length, c.fade) < 1);
          if (!changed && !faded && !fading && (active === held || holds?.[f - a])) { indices.push(indices[indices.length - 1]); continue; }
          await tab.seek(t);
          const inspectFrame = (cssClock = false) => watchPagePlanning(tab.page, tab.page.evaluate(inspect,
            { ids, host: HOST_FLAG, empty: EMPTY_PAGE_FRAME.source, cssClock, caption: changes ? next : undefined }));
          const frame = await inspectFrame();
          signal?.throwIfAborted();
          if (frame?.key === '') { indices.push(-1); held = active; continue; }
          if (!frame || unsafe() || staticOnly && !frame.key) return null;
          const key = frame.key && createHash('sha256').update(frame.key).digest('hex');
          let picture = key && last?.key === key ? last : null;
          if (!picture) {
            const png = await capture();
            signal?.throwIfAborted();
            if (unsafe() || !png.length || png.length > MAX_BYTES) return null;
            picture = { key: key ?? '', png: png.toString('base64'), bytes: png.length };
            if (key) last = picture;
          }
          if (!seen.has(picture.png)) {
            bytes += picture.bytes;
            if (bytes > MAX_BYTES || seen.size >= MAX_PICTURES) return null;
            seen.set(picture.png, seen.size);
          }
          indices.push(/** @type {number} */ (seen.get(picture.png)));
          held = key ? active : '';
          if (f === a && !key && !staticOnly && expected?.cssPaths?.length !== 0
            && layers.length === 1 && layers[0].end > at(b - 1)) {
            holds = await overlayHolds(tab, a, b, at, signal, () => inspectFrame(true));
          }
        }
        if (unsafe()) return null;
        if (!seen.size) return {};
        const overlays = [...seen.keys()];
        return overlays.length === 1 && !indices.includes(-1) ? { overlay: overlays[0] } : { overlays, overlayIndices: indices };
      } catch { signal?.throwIfAborted(); return null; }
    };
    return { draw, close };
  } catch {
    await close();
    signal?.throwIfAborted();
    return null;
  }
}

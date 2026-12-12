// @ts-check
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { FilmPage, HOST_FLAG, watchPagePlanning } from './host.mjs';
import { pagesAlone } from './compose.mjs';
import { metalWindows } from './metal-layers.mjs';

// A scheduling hint only. Reuse also requires the real frame's DOM, styles, clock and loaded resources.
export const EMPTY_PAGE_FRAME = /^\s*window\.film\s*=\s*\{\s*(?:(?:width|height|duration)\s*:\s*\d+(?:\.\d+)?\s*,\s*)*frame\s*\(\s*\w*\s*\)\s*\{\s*\}\s*,?\s*\}\s*;?\s*$/;
const MAX_PICTURES = 64;
const MAX_BYTES = 48 * 1024 * 1024;

/** A script or event can modify CSSOM or schedule a callback and then remove the evidence from the markup.
 * Install before loading the authored document, including when the timeline wakes a page again. */
function observePage() {
  if (window === window.top) return;
  let edited = false;
  Object.defineProperty(window, '__filmMetalEdited', { get: () => edited });
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.attributeName?.startsWith('on') || record.target instanceof HTMLScriptElement && record.removedNodes.length ||
        [...record.removedNodes].some(node => node instanceof Element && (node.matches('script') || node.querySelector('script')))) {
        edited = true;
        observer.disconnect();
        return;
      }
    }
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true });
}

/** Read before pagesAlone hides the footage. metalLayers checks foreground order for each window. */
function intervals() {
  const stage = /** @type {any} */ (window).__filmEditor?.stage;
  if (!stage) return null;
  const clips = /** @type {any[]} */ (stage.clips());
  return clips.filter(c => !c.hidden && !c.disabled && !c.missing && c.kind !== 'sound' && c.kind !== 'video')
    .map(c => ({ id: String(c.id), at: Number(c.at), end: Number(c.end),
      blocked: c.kind !== 'page' || c.el?.tagName !== 'IFRAME' }));
}

/** Inspect the visible frame after FilmPage.seek has advanced the nested clocks and waited for painted RAF work.
 * A bare no-op page with no source of change can stand until the next clip boundary. Otherwise capture every frame.
 * @param {{ ids: string[], host: string, empty: string }} how */
function inspect({ ids, host, empty }) {
  const stage = /** @type {any} */ (window).__filmEditor.stage;
  const active = /** @type {any[]} */ (stage.clips()).filter(c => c.el?.style.visibility === 'visible');
  if (active.length !== ids.length || stage.captions().length) return null;
  const independent = (/** @type {CSSStyleDeclaration} */ css) => css.mixBlendMode === 'normal' && css.backdropFilter === 'none';
  const unsafe = /\b(?:parent|frameElement|opener|postMessage|__filmEditor|__filmSounds|import|eval|VideoFrame|HTMLVideoElement|captureStream)\b|(?<!\.)\btop\b|\b(?:window|self|globalThis)\.top\b|['"]video['"]/;
  const still = new RegExp(empty);
  const state = [];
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
    if (scripts.length !== 1 || !still.test(scripts[0].text)
      || clip.moves || clip.fade || clip.overrides?.length || frame.getAnimations().length || doc.getAnimations().length
      || doc.adoptedStyleSheets.length || doc.querySelector('canvas, img, svg, picture, link, marquee, input, textarea, select, [contenteditable], [autofocus]')) fixed = false;
    for (const el of doc.querySelectorAll('*')) {
      if (el.shadowRoot || !independent(win.getComputedStyle(el))) return null;
      if (el.scrollTop || el.scrollLeft) fixed = false;
      for (const name of el.getAttributeNames()) if (name.startsWith('on')) {
        if (unsafe.test(el.getAttribute(name) ?? '')) return null;
        fixed = false;
      }
    }
    if (fixed) {
      const css = [...doc.styleSheets].flatMap(sheet => [...sheet.cssRules].map(rule => rule.cssText));
      const markup = doc.documentElement.outerHTML;
      if (/\b(?:url|image-set|paint)\s*\(|@import|@keyframes|\b(?:animation|transition)[-\w]*\s*:/i.test(markup + css.join(''))) fixed = false;
      state.push(clip.id, win.location.href, markup, css, frame.style.cssText, frame.getBoundingClientRect().toJSON());
    }
  }
  return { key: fixed ? JSON.stringify(state) : null };
}

/** @typedef {{ overlay?: string, overlays?: string[], overlayIndices?: number[] }} Overlay */
/** @param {{browser: import('playwright-core').Browser, site: {url:string, usedExternal:()=>boolean}, entry:string,
 * scale:number, fps:number, end:number, signal?:AbortSignal, measured?:import('playwright-core').Page,
 * expected?:{first:number,last:number,windows:import('./metal-layers.mjs').MetalWindow[]}}} options */
export async function metalPages({ browser, site, entry, scale, fps, end, signal, expected, measured }) {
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
      await context.addInitScript(observePage);
      // A separate transparent tab must still check page behavior and the
      // complete cut list. Skip reopening each 4K recording just for its size.
      if (measured && expected && process.platform === 'win32') {
        const facts = await watchPagePlanning(measured, measured.evaluate(() => {
          const clips = /** @type {any[]} */ (/** @type {any} */ (window).__filmEditor.stage.clips());
          return [...new Map(clips.filter(c => c.kind === 'video' && !c.missing && c.row?.src)
            .map(c => [c.row.src, { src: c.row.src, w: c.nw, h: c.nh, duration: c.native }])).values()];
        }));
        await context.addInitScript(({ origin, facts }) => {
          if (window === window.top && location.origin === origin) /** @type {any} */ (window).__filmOverlayVideoFacts = facts;
        }, { origin: new URL(site.url).origin, facts });
      }
      return context;
    };
    const tab = await FilmPage.open(owned, site.url, entry, { scale, transparent: true, offline: true });
    const unsafe = () => !!closing || site.usedExternal() || !!tab.externalRequests.size || !!tab.problems.length;
    // A page can choose a different duration at delivery scale. Never lay a
    // transparent capture over footage planned from a different set of cuts.
    if (expected) {
      const actual = await watchPagePlanning(tab.page, metalWindows(tab.page, expected.first, expected.last, fps, end));
      if (!isDeepStrictEqual(expected.windows, actual)) { await close(); signal?.throwIfAborted(); return null; }
    }
    const spans = await watchPagePlanning(tab.page, tab.page.evaluate(intervals));
    if (!spans || unsafe()) { await close(); signal?.throwIfAborted(); return null; }
    await pagesAlone(tab);
    // Keep one static raster between calls. Per-window deduplication also covers non-adjacent identical PNGs.
    /** @type {{ key: string, png: string, bytes: number } | undefined} */
    let last;
    /** @param {number} a @param {number} b @param {boolean} [staticOnly] @returns {Promise<Overlay | null>} */
    const draw = async (a, b, staticOnly = false) => {
      signal?.throwIfAborted();
      if (unsafe() || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b <= a) return null;
      /** @type {Map<string, number>} */
      const seen = new Map();
      /** @type {number[]} */
      const indices = [];
      let bytes = 0;
      let held = '';
      const at = (/** @type {number} */ f) => Math.min(f / fps, end - 1e-4);
      const layers = spans.filter(c => c.at <= at(b - 1) && c.end > at(a));
      try {
        for (let f = a; f < b; f++) {
          signal?.throwIfAborted();
          const t = at(f);
          const visible = layers.filter(c => t >= c.at && t < c.end);
          if (visible.some(c => c.blocked)) return null;
          const ids = visible.map(c => c.id);
          if (!ids.length) { indices.push(-1); held = ''; continue; }
          const active = JSON.stringify(ids);
          if (active === held) { indices.push(indices[indices.length - 1]); continue; }
          await tab.seek(t);
          const frame = await watchPagePlanning(tab.page, tab.page.evaluate(inspect, { ids, host: HOST_FLAG, empty: EMPTY_PAGE_FRAME.source }));
          signal?.throwIfAborted();
          if (!frame || unsafe() || staticOnly && !frame.key) return null;
          const key = frame.key && createHash('sha256').update(frame.key).digest('hex');
          let picture = key && last?.key === key ? last : null;
          if (!picture) {
            const png = await tab.capture({ format: 'png' });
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

// @ts-check
/**
 * A film composed by ffmpeg where it is what an editor composes, its pages drawn by the browser only when they change.
 *
 * A browser draws every frame of a film and each is taken as a picture: right for pages, which only a browser draws,
 * and many times slower than it need be for footage and stills, which an editor (CapCut, Premiere) composes on the
 * graphics chip. A film of phone clips under a title and subtitles is mostly footage: drawn in a browser at 4K it came
 * to 3 to 6 frames a second; composed here it is about 60 with the chip's encoder. So each frame's pictures are looked
 * at, the top one down. Footage and stills are composed here when their clip is what an editor does with one: placed
 * in a box, fitted (cover, contain, fill) at a position, colored by CSS filters that change each pixel by its color
 * alone, nothing else (no rounded corner, no mask, no blend, no fade, no 3D, no animation). Their colors are the ones
 * the browser shows them in, learned from it (browser-color.mjs): an iPhone's HDR, a filter, as the page shows them.
 * Pages and captions over them are drawn by the film's page with every composed clip off, on nothing: a picture with
 * alpha, laid over. A page whose document has not changed since the last frame (its markup, its styles, nothing that
 * moves by itself in it) is the same picture, so a title that stands for four seconds is drawn once, not 240 times.
 *
 * What goes this way is decided before anything is drawn (`composeRuns`): a frame where anything else is on (a page
 * under footage, a clip with an effect) is drawn in the browser, and so is a stretch whose pages change so often that
 * drawing them alone costs more than drawing the frames. Then by the picture (`composeChecked`): for each way a clip is
 * composed, a frame is drawn both ways and compared, so a look the rules did not think of keeps its clips in the
 * browser. The parts composed here join the parts a browser draws, encoded the same way (render.mjs).
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clipSpan, lutsOf, readFilmFile, srcHref } from './film-doc.mjs';
import { footageFrames, num } from './direct.mjs';
import { learnedLook, lookChain, lookFilter, lookKind, looksDir } from './browser-color.mjs';
import { buildMotionFilter, evalMotion, samplePieceMotion } from './compose-motion.mjs';
import { hardwareDecoding } from 'openfilm/kernel/encoders';
import { ffmpegRate } from './rate.mjs';
import { ffmpeg, fileOf, hash, kill, outDir } from './shared.mjs';

/**
 * @typedef {{ fps: number, num: number, den: number }} Rate a frame rate as rate.mjs has it
 * @typedef {import('./browser-color.mjs').Kind} Kind
 * @typedef {import('./compose-motion.mjs').MotionTrack} MotionTrack
 * @typedef {{ kind: 'pct' | 'px', v: number }} Offset one of object-position's two
 * @typedef {{ id: string, kind: 'video' | 'still' | 'page', track: number, order: number, at: number, end: number,
 *   file: string | null, from: number, speed: number, box: { x: number, y: number, w: number, h: number }, own: { w: number, h: number },
 *   fit: string, position: [Offset, Offset] | null, filter: string | null, why: string[], look: { kind: Kind, cube: string } | null,
 *   animations?: MotionTrack[] | null }} Layer
 *   a picture clip that is drawn; one that is composed here has a `look` (and no `why`)
 * @typedef {{ stage: { w: number, h: number }, ground: string, layers: Layer[] }} Film
 * @typedef {{ layer: Layer, first: number, frames: number, want: number, t0?: number }} Piece frames [first, first + frames) of a plan of one clip
 * @typedef {{ state: number, runs: [number, number][], at: number }} Picture the pages' picture over frames [from, to) of a plan, drawn at the film's frame `at`
 * @typedef {{ frames: number, pieces: Piece[], pictures: Picture[] }} Plan
 */

/** What the drawing of a frame costs, by its size in megapixels: a browser's (seek and take a picture), a picture of
    the pages (the same, and alpha), and a frame composed here. Measured at 2160 × 3840 on an M5: 280, 300, 15 ms. */
const COST = { browser: 34, picture: 36, composed: 2 };
/** A stretch is composed when that costs less than this share of drawing it. */
const WORTH = 0.8;
/** Changing how a way is composed or checked forgets the ways found alike before. */
const CHECKS = 2;

/** The film's page's clips as its CSS leaves them, in the page: each one's box, fit, filter and what else it does. */
const pageLayers = () => {
  const E = /** @type {any} */ (window).__filmEditor;
  const spans = new Map(/** @type {any} */ (window).__filmSpans().map((/** @type {any} */ s) => [s.id, s]));
  const flat = (/** @type {string} */ v) => !v || v === 'none' || v === 'normal' || v === 'auto';
  const body = getComputedStyle(document.body);
  const META_KEYS = new Set(['offset', 'computedOffset', 'easing', 'composite']);
  const ALLOWED_PROPS = new Set(['opacity', 'scale', 'translate']);
  const parseScale = (/** @type {unknown} */ v) => {
    const s = String(v ?? '').trim();
    if (!s || s === 'none') return [1, 1];
    const parts = s.split(/\s+/).map((p) => (/^-?[\d.e+-]+%$/.test(p) ? parseFloat(p) / 100 : Number(p)));
    if (parts.length < 1 || parts.length > 2 || parts.some((n) => !Number.isFinite(n) || n < 1)) return null;
    return [parts[0], parts[1] ?? parts[0]];
  };
  const parseTranslate = (/** @type {unknown} */ v) => {
    const s = String(v ?? '').trim();
    if (!s || s === 'none') return [{ kind: 'px', v: 0 }, { kind: 'px', v: 0 }];
    const parts = s.split(/\s+/);
    if (parts.length < 1 || parts.length > 2) return null;
    const one = (/** @type {string} */ p) => (p === '0' ? { kind: 'px', v: 0 }
      : /^-?[\d.e+-]+px$/.test(p) ? { kind: 'px', v: parseFloat(p) }
      : /^-?[\d.e+-]+%$/.test(p) ? { kind: 'pct', v: parseFloat(p) / 100 } : null);
    const x = one(parts[0]), y = parts[1] ? one(parts[1]) : { kind: 'px', v: 0 };
    return x && y ? [x, y] : null;
  };
  /** Extract supported CSS animations (`opacity`, `scale >= 1`, `translate`) from an element, or null if unsupported. */
  const readAnimations = (/** @type {HTMLElement} */ el, /** @type {CSSStyleDeclaration} */ baseCss, /** @type {DOMRect} */ baseRect) => {
    const anims = el.getAnimations?.().filter((a) => a.effect instanceof KeyframeEffect && !a.effect.pseudoElement) ?? [];
    if (!anims.length) return null;
    /* Only centered transform-origin matches our center-crop scale math */
    const origin = baseCss.transformOrigin.split(/\s+/).map((p) => parseFloat(p));
    const centered = origin.length >= 2 && Math.abs(origin[0] - baseRect.width / 2) <= 1.5 && Math.abs(origin[1] - baseRect.height / 2) <= 1.5;
    /** @type {any[]} */
    const tracks = [];
    for (const a of anims) {
      const eff = /** @type {KeyframeEffect} */ (a.effect);
      const timing = eff.getTiming();
      const duration = typeof timing.duration === 'number' ? timing.duration : NaN;
      const delay = typeof timing.delay === 'number' ? timing.delay : 0;
      const iterations = typeof timing.iterations === 'number' ? timing.iterations : 1;
      if (!Number.isFinite(duration) || !Number.isFinite(delay) || iterations !== 1) return null;
      if (timing.direction && timing.direction !== 'normal') return null;
      const raw = eff.getKeyframes();
      if (!raw.length) return null;
      let usesSpatial = false;
      /** @type {any[]} */
      const keyframes = [];
      for (const kf of raw) {
        const keys = Object.keys(kf).filter((k) => !META_KEYS.has(k));
        if (!keys.length || keys.some((k) => !ALLOWED_PROPS.has(k))) return null;
        const offset = typeof kf.computedOffset === 'number' ? kf.computedOffset : Number(kf.offset);
        if (!Number.isFinite(offset)) return null;
        /** @type {any} */
        const entry = { offset, easing: String(kf.easing || timing.easing || 'linear') };
        if (kf.opacity !== undefined) {
          const op = Number(kf.opacity);
          if (!Number.isFinite(op)) return null;
          entry.opacity = op;
        }
        if (kf.scale !== undefined) {
          const sc = parseScale(kf.scale);
          if (!sc) return null;
          usesSpatial = true;
          entry.scale = sc;
        }
        if (kf.translate !== undefined) {
          const tr = parseTranslate(kf.translate);
          if (!tr) return null;
          usesSpatial = true;
          entry.translate = tr;
        }
        keyframes.push(entry);
      }
      if (usesSpatial && !centered) return null;
      keyframes.sort((x, y) => x.offset - y.offset);
      /* Fill implicit 0% / 100% identity endpoints for shorthand keyframes */
      for (const prop of /** @type {const} */ (['opacity', 'scale', 'translate'])) {
        const has = keyframes.filter((k) => k[prop] !== undefined);
        if (!has.length) continue;
        const id = prop === 'opacity' ? 1 : prop === 'scale' ? [1, 1] : [{ kind: 'px', v: 0 }, { kind: 'px', v: 0 }];
        if (has[0].offset > 0) keyframes.unshift({ offset: 0, easing: String(timing.easing || 'ease'), [prop]: id });
        if (has[has.length - 1].offset < 1) keyframes.push({ offset: 1, easing: 'linear', [prop]: id });
      }
      tracks.push({ duration, delay, fill: String(timing.fill || 'none'), keyframes });
    }
    return tracks.length ? tracks : null;
  };
  /** @type {any[]} */
  const layers = [];
  E.stage.clips().forEach((/** @type {any} */ c, /** @type {number} */ order) => {
    if (c.kind === 'sound' || !c.el || c.hidden || c.disabled || c.missing) return;
    const el = /** @type {HTMLElement} */ (c.el);
    const span = spans.get(c.id);
    /* a clip not on draws no filter (the host's rule, host.mjs): it is read as it is when on */
    const was = el.style.visibility;
    const wasLen = el.style.getPropertyValue('--clip-length');
    el.style.visibility = 'visible';
    if (span && span.end > span.at && !wasLen) el.style.setProperty('--clip-length', `${span.end - span.at}s`);
    const snapshotCss = (/** @type {CSSStyleDeclaration} */ s) => ({
      opacity: s.opacity, mixBlendMode: s.mixBlendMode, clipPath: s.clipPath, maskImage: s.maskImage,
      animationName: s.animationName, transform: s.transform, rotate: s.rotate, scale: s.scale, translate: s.translate,
      boxShadow: s.boxShadow, backdropFilter: s.backdropFilter, objectViewBox: s.getPropertyValue('object-view-box'),
      backgroundColor: s.backgroundColor, objectFit: s.objectFit, objectPosition: s.objectPosition, filter: s.filter,
      transformOrigin: s.transformOrigin,
      hasBoxEdge: [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomLeftRadius, s.borderBottomRightRadius,
        s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth,
        s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].some((v) => parseFloat(v) !== 0),
    });
    let css = snapshotCss(getComputedStyle(el));
    let r = el.getBoundingClientRect();
    let animations = null;
    const animProps = new Set();
    if ((c.kind === 'video' || c.kind === 'still') && !flat(css.animationName)) {
      /* Never toggle el.style.animation='none' here: doing so cancels CSSAnimation instances held by timeline.mjs!
         Layout coordinates (offsetLeft/Top/Width/Height) already ignore CSS scale/translate transforms. */
      const layoutRect = /** @type {DOMRect} */ ({
        x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight,
      });
      animations = readAnimations(el, /** @type {any} */ (css), layoutRect.width > 0 && layoutRect.height > 0 ? layoutRect : r);
      if (animations) {
        for (const tr of animations) for (const kf of tr.keyframes) {
          if (kf.opacity !== undefined) animProps.add('opacity');
          if (kf.scale !== undefined) animProps.add('scale');
          if (kf.translate !== undefined) animProps.add('translate');
        }
        if ((animProps.has('scale') || animProps.has('translate')) && layoutRect.width > 0 && layoutRect.height > 0) {
          r = layoutRect;
        }
      }
    }
    const moved = /^matrix\(1, 0, 0, 1, (-?[\d.e+-]+), (-?[\d.e+-]+)\)$/.test(css.transform);
    const why = [
      (!animProps.has('opacity') && css.opacity !== '1') && 'opacity', !flat(css.mixBlendMode) && 'blend', !flat(css.clipPath) && 'clip-path', !flat(css.maskImage) && 'mask',
      (!animations && !flat(css.animationName)) && 'animation', !(css.transform === 'none' || moved) && 'transform', !flat(css.rotate) && 'rotate',
      (!animProps.has('scale') && !flat(css.scale)) && 'scale',
      (!animProps.has('translate') && !flat(css.translate)) && 'translate', !flat(css.boxShadow) && 'shadow', !flat(css.backdropFilter) && 'backdrop-filter',
      /* a part of the picture shown (a crop, as the edit's zoom writes it): not a box ffmpeg fits the whole picture to */
      !flat(css.objectViewBox) && 'object-view-box',
      css.hasBoxEdge && 'border',
      !['rgba(0, 0, 0, 0)', 'transparent'].includes(css.backgroundColor) && 'background',
      c.fade && 'fade', c.anim && 'moving picture',
      /--(of|fx)-/.test(String(c.row?.style ?? '').replace(/--of-lut\s*:[^;]*;?/g, '')) && 'effect',
    ].filter(Boolean);
    layers.push({ id: c.id, kind: c.kind, track: c.track, order, src: c.src, at: span?.at, end: span?.end, native: span?.native ?? null, w: span?.w ?? 0, h: span?.h ?? 0,
      rect: [r.x, r.y, r.width, r.height], fit: css.objectFit, position: css.objectPosition, filter: css.filter, why, animations });
    el.style.visibility = was;
    if (!wasLen) el.style.removeProperty('--clip-length');
  });
  return { ground: body.backgroundColor, picture: body.backgroundImage, depth: body.perspective, layers };
};

/** object-position as CSS computes it: two offsets, each a share of the room left or pixels; null for anything else. @param {string} css @returns {[Offset, Offset] | null} */
export function positionOf(css) {
  const parts = String(css).trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const one = (/** @type {string} */ p) => (/^-?[\d.]+%$/.test(p) ? { kind: /** @type {const} */ ('pct'), v: parseFloat(p) / 100 }
    : /^-?[\d.]+px$/.test(p) ? { kind: /** @type {const} */ ('px'), v: parseFloat(p) } : null);
  const x = one(parts[0]), y = one(parts[1]);
  return x && y ? [x, y] : null;
}

/** What ffprobe says of a file's picture, or null when it has none. @param {string} file @returns {Promise<Record<string, any> | null>} */
function probed(file) {
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=codec_name,pix_fmt,width,height,sample_aspect_ratio,field_order,color_space,color_transfer,color_primaries,color_range', '-of', 'json', file],
    { windowsHide: true, timeout: 20_000 }, (error, stdout) => {
      try { done(error ? null : JSON.parse(String(stdout)).streams?.[0] ?? null); } catch { done(null); }
    });
  });
}

/**
 * The film's pictures as its page has them, each one composed here or said why not (`why`); null when the film is
 * drawn in the browser whole (a camera in 3D, a picture behind the stage, a page that is not a film's).
 * @param {{ page: import('playwright-core').Page }} film the film's page, ready
 * @param {{ root: string, entry: string, browser: import('playwright-core').Browser, renderer?: string, timeline?: string,
 *   graded?: (file: string, luts: string[], time: number[] | null) => { file: string, from: number } | null }} how
 *   `timeline`: the film.html the page was served (a host's edit, as render's `timeline`), else the one on disk
 * @returns {Promise<Film | null>}
 */
export async function composeLayers(film, { root, entry, browser, renderer = '', timeline, graded }) {
  const doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(entry)), 'utf8')).doc;
  const facts = doc && await film.page.evaluate(pageLayers).catch(() => null);
  if (!doc || !facts || facts.depth !== 'none' || facts.picture !== 'none') return null;
  const rgb = /^rgba?\((\d+), (\d+), (\d+)(?:, 1)?\)$/.exec(facts.ground);
  const ground = rgb ? `0x${rgb.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : facts.ground === 'rgba(0, 0, 0, 0)' ? '0x000000' : null;
  if (!ground) return null;
  /** @type {Map<string, any>} */
  const rows = new Map(doc.tracks.flatMap((t) => t.clips.map((c) => [c.id, c])));
  /** @type {Map<string, Promise<Record<string, any> | null>>} */
  const streams = new Map();
  /** @type {Layer[]} */
  const layers = [];
  for (const f of facts.layers) {
    const row = rows.get(f.id);
    if (!row || !(f.end > f.at)) return null;
    /** @type {Layer} */
    const layer = { id: f.id, kind: f.kind, track: f.track, order: f.order, at: f.at, end: f.end, file: null, from: 0, speed: 1,
      box: { x: f.rect[0], y: f.rect[1], w: f.rect[2], h: f.rect[3] }, own: { w: f.w, h: f.h }, fit: f.fit, position: positionOf(f.position),
      filter: lookFilter(f.filter), why: [...f.why], look: null, animations: f.animations ?? null };
    if (f.kind === 'page') { layers.push(layer); continue; }
    try { layer.file = fileOf(root, entry, srcHref(row.src)); } catch { layer.why.push('a file out of the folder'); }
    if (layer.file && (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(row.src) || !existsSync(layer.file))) { layer.why.push('a file not here'); layer.file = null; }
    let stream = null;
    if (f.kind === 'video' && layer.file) {
      if (!streams.has(layer.file)) streams.set(layer.file, probed(layer.file));
      stream = await streams.get(layer.file);
      /* a video file with no picture (a song kept as an .mp4) draws nothing */
      if (!stream) continue;
    }
    layers.push(layer);
    if (f.kind === 'video' && row.reverse) layer.why.push('reverse playback');
    if (layer.filter == null) layer.why.push('a filter that reads other pixels');
    if (!['cover', 'contain', 'fill'].includes(layer.fit)) layer.why.push(`object-fit: ${layer.fit}`);
    if (!layer.position) layer.why.push('object-position');
    if (!(layer.own.w > 0 && layer.own.h > 0)) layer.why.push('no size');
    if (layer.why.length || !layer.file) continue;
    if (f.kind === 'video') {
      const cut = clipSpan(row, f.native ?? NaN);
      layer.from = cut.from; layer.speed = cut.speed;
      const luts = lutsOf(row);
      if (luts.length) {
        let copy = null;
        try { copy = graded?.(layer.file, luts.map((lut) => fileOf(root, entry, srcHref(lut))), row.time?.length === 2 ? row.time : null) ?? null; } catch { copy = null; }
        if (!copy) { layer.why.push('a grade without its copy'); continue; }
        layer.file = copy.file;
        layer.from -= copy.from;
        stream = await probed(copy.file);
      }
      if (stream?.sample_aspect_ratio && !['1:1', '0:1', 'N/A'].includes(stream.sample_aspect_ratio)) { layer.why.push('pixels not square'); continue; }
      if (stream?.field_order && !['progressive', 'unknown'].includes(stream.field_order)) { layer.why.push('fields'); continue; }
    } else {
      /* a still with an alpha shows what is under it through its clear parts: drawn by the browser */
      stream = await probed(layer.file);
      if (!stream) { layer.why.push('a still not read'); continue; }
      if (/^(rgba|bgra|argb|abgr|ya|gbrap|yuva|pal8)/.test(String(stream.pix_fmt))) { layer.why.push('a still with alpha'); continue; }
    }
    const kind = f.kind === 'video' ? lookKind(stream) : lookKind(stream, 'image');
    if (!kind) { layer.why.push('a kind of picture not learned'); continue; }
    const cube = await learnedLook(browser, kind, /** @type {string} */ (layer.filter), { renderer });
    if (!cube) { layer.why.push('colors not learned'); continue; }
    layer.look = { kind, cube };
  }
  return { stage: doc.stage, ground, layers };
}

/** The clips on at t, the top one first (the first track's; within a track, the later clip, painted over the earlier). @param {Film} film @param {number} t */
const onAt = (film, t) => film.layers.filter((l) => t >= l.at && t < l.end).sort((a, b) => a.track - b.track || b.order - a.order);

/**
 * Whether frame t is composed here: every picture on is composed, or is a page (or captions) over all of them.
 * @param {Film} film @param {number} t
 */
export function composable(film, t) {
  const on = onAt(film, t);
  let under = false;
  for (const l of on) {
    if (l.kind === 'page') { if (under) return false; continue; }
    if (!l.look) return false;
    under = true;
  }
  return true;
}

/** The film's second a frame is asked at, as render asks it. @param {number} f @param {number} fps @param {number} duration */
const secondOf = (f, fps, duration) => Math.min(Math.max(0, f / fps), duration - 1e-4);

/** In the pages' page: each moment's pages and captions, as a number that is the same when their pictures are; null when something in them moves by itself. */
const pagesAt = async (/** @type {number[]} */ times) => {
  const W = /** @type {any} */ (window);
  /* cyrb53: a string as a 53-bit number */
  const digest = (/** @type {string} */ s) => {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  };
  /** @type {(number | null)[]} */
  const out = [];
  for (const t of times) {
    W.filmHost?.time?.(t, 0);
    await W.film.frame(t, { sample: 0, samples: 1 });
    W.filmHost?.settle?.(t);
    let moving = false;
    const parts = [];
    for (const c of W.__filmEditor.stage.clips()) {
      if (c.kind !== 'page' || !c.el || c.el.style.visibility !== 'visible') continue;
      parts.push(c.id, c.el.getAttribute('style') ?? '');
      /** @type {Document | undefined} */
      const d = c.win?.document;
      if (!d) { moving = true; break; }
      parts.push(d.documentElement.outerHTML);
      if (d.querySelector('canvas, video, iframe, object, embed, animate, animateTransform, animateMotion, set')) moving = true;
      else if (d.getAnimations?.().some((a) => a.effect?.getComputedTiming().progress != null)) moving = true;
      if (moving) break;
    }
    for (const el of document.querySelectorAll('[data-film-captions]')) parts.push(el.outerHTML);
    out.push(moving ? null : parts.length ? digest(parts.join('\u0001')) : 0);
  }
  return out;
};

/**
 * The pictures of the film's pages over frames [f0, f1): for each frame, which picture it is (the same number, the
 * same picture; 0 none, nothing on but composed clips). Read from `pages` (a page of the film with every composed clip
 * off, see pagesAlone), where each frame's pages are drawn into their documents and those read, never painted: a
 * few milliseconds a frame. A frame whose pages move by themselves (a canvas, a video, an animation running) is a
 * picture of its own.
 * @param {{ page: import('playwright-core').Page }} pages @param {number} f0 @param {number} f1 @param {number} fps @param {number} duration
 * @returns {Promise<Int32Array>}
 */
export async function pageStates(pages, f0, f1, fps, duration) {
  const states = new Int32Array(f1 - f0);
  /** @type {Map<number, number>} */
  const seen = new Map([[0, 0]]);
  let next = 1;
  for (let a = f0; a < f1; a += 240) {
    const times = [];
    for (let f = a; f < Math.min(f1, a + 240); f++) times.push(secondOf(f, fps, duration));
    const got = await pages.page.evaluate(pagesAt, times);
    got.forEach((d, i) => {
      if (d == null) { states[a - f0 + i] = next++; return; }
      if (!seen.has(d)) seen.set(d, next++);
      states[a - f0 + i] = /** @type {number} */ (seen.get(d));
    });
  }
  return states;
}

/**
 * A page of the film that draws its pages and captions alone, on nothing: every video and still off (a frame where one
 * is on and not composed here is drawn whole).
 * @param {{ page: import('playwright-core').Page }} page a page of the film opened to be transparent
 */
export async function pagesAlone(page) {
  await page.page.addStyleTag({ content: 'html, body { background: transparent !important; }' });
  await page.page.evaluate(() => {
    for (const c of /** @type {any} */ (window).__filmEditor.stage.clips()) if (c.kind === 'video' || c.kind === 'still') c.hidden = true;
  });
}

/**
 * Frames [f0, f1) as runs, each composed here or drawn: where every frame can be composed and doing so costs less
 * (`states`: pageStates' over [f0, f1)). A run begins and ends `grid` frames (or a multiple) from f0, as render's
 * chunks do; a stretch shorter than `least` frames is drawn with what is around it. `pixels`: a frame's, as written;
 * `workers`: the browsers that would draw it.
 * @param {Film} film @param {Int32Array} states @param {number} f0 @param {number} f1 @param {number} fps @param {number} duration
 * @param {{ grid: number, least: number, pixels: number, workers: number }} how
 * @returns {{ a: number, b: number, composed: boolean }[]}
 */
export function composeRuns(film, states, f0, f1, fps, duration, { grid, least, pixels, workers }) {
  /** @type {{ a: number, b: number, composed: boolean }[]} */
  const runs = [];
  const put = (/** @type {number} */ a, /** @type {number} */ b, /** @type {boolean} */ composed) => {
    if (b <= a) return;
    const last = runs.at(-1);
    if (last && last.composed === composed) last.b = b;
    else runs.push({ a, b, composed });
  };
  const mp = pixels / 1e6;
  /** @type {Set<number>} the pages' pictures a stretch composed before needs: drawn once, for every stretch */
  const drawn = new Set();
  /* is a stretch worth composing: the pictures of its pages not drawn yet, drawn alone, and its frames composed,
     against its frames drawn */
  const worth = (/** @type {number} */ a, /** @type {number} */ b) => {
    const pictures = new Set();
    for (let f = a; f < b; f++) if (states[f - f0] && !drawn.has(states[f - f0])) pictures.add(states[f - f0]);
    const yes = pictures.size * COST.picture * mp + (b - a) * COST.composed * mp < WORTH * ((b - a) * COST.browser * mp) / Math.max(1, workers);
    if (yes) for (const p of pictures) drawn.add(p);
    return yes;
  };
  let at = f0;
  for (let f = f0; f <= f1; f++) {
    if (f < f1 && composable(film, secondOf(f, fps, duration))) continue;
    const a = f0 + Math.ceil((at - f0) / grid) * grid;
    const b = f === f1 ? f1 : f0 + Math.floor((f - f0) / grid) * grid;
    if (b - a >= least) {
      /* each grid's worth on its own: a stretch whose pages change on every frame is drawn, the rest composed */
      put(runs.at(-1)?.b ?? f0, a, false);
      for (let s = a; s < b; s += grid) put(s, Math.min(b, s + grid), worth(s, Math.min(b, s + grid)));
    }
    at = f + 1;
  }
  put(runs.at(-1)?.b ?? f0, f1, false);
  return runs;
}

/**
 * Frames [a, b) of the film as a plan: the pieces of each composed clip on in them, and the pages' pictures over them.
 * @param {Film} film @param {Int32Array} states pageStates' from frame `f0` @param {number} f0 @param {number} a @param {number} b
 * @param {number} fps @param {number} duration
 * @returns {Plan}
 */
export function composePlan(film, states, f0, a, b, fps, duration) {
  /** @type {Map<Layer, Piece>} */
  const pieces = new Map();
  /** @type {Map<number, Picture>} */
  const pictures = new Map();
  /** @type {{ state: number, first: number } | null} */
  let lit = null;
  const close = (/** @type {number} */ f) => {
    if (!lit) return;
    const p = pictures.get(lit.state) ?? { state: lit.state, runs: [], at: lit.first + a };
    p.runs.push([lit.first, f - a]);
    pictures.set(lit.state, p);
    lit = null;
  };
  for (let f = a; f < b; f++) {
    const t = secondOf(f, fps, duration);
    for (const l of onAt(film, t)) {
      if (l.kind === 'page') continue;
      const piece = pieces.get(l);
      if (piece && piece.first + piece.frames === f - a) { piece.frames++; continue; }
      if (piece) throw new Error(`clip "${l.id}" comes on twice in a part`);
      pieces.set(l, { layer: l, first: f - a, frames: 1, want: l.from + (t - l.at) * l.speed, t0: t });
    }
    const state = states[f - f0];
    if (lit && lit.state !== state) close(f);
    if (state && !lit) lit = { state, first: f - a };
  }
  close(b);
  return { frames: b - a, pieces: [...pieces.values()], pictures: [...pictures.values()] };
}

/**
 * Where a clip's picture lands in output pixels: scaled to `w` × `h`, cropped to its box (`cw` × `ch` from `cx`,
 * `cy` of the scaled picture), laid at `x`, `y` of the stage. As CSS fits a picture in its box: cover fills it,
 * contain fits inside it, fill stretches to it; object-position sets where in the room left it sits.
 * @param {Layer} l @param {number} scale
 */
export function placed(l, scale) {
  const bw = l.box.w * scale, bh = l.box.h * scale;
  const k = l.fit === 'cover' ? Math.max(bw / l.own.w, bh / l.own.h) : Math.min(bw / l.own.w, bh / l.own.h);
  const w = l.fit === 'fill' ? Math.round(bw) : Math.max(1, Math.round(l.own.w * k));
  const h = l.fit === 'fill' ? Math.round(bh) : Math.max(1, Math.round(l.own.h * k));
  const [px, py] = /** @type {[Offset, Offset]} */ (l.position);
  const off = (/** @type {Offset} */ o, /** @type {number} */ room) => (o.kind === 'pct' ? room * o.v : o.v * scale);
  /* the picture's corner from the box's: negative where it overflows */
  const ox = Math.round(off(px, bw - w)), oy = Math.round(off(py, bh - h));
  const x0 = Math.round(l.box.x * scale), y0 = Math.round(l.box.y * scale);
  /* the part inside the box */
  const cx = Math.max(0, -ox), cy = Math.max(0, -oy);
  const cw = Math.min(w - cx, Math.round(bw) - Math.max(0, ox)), ch = Math.min(h - cy, Math.round(bh) - Math.max(0, oy));
  return { w, h, cx, cy, cw, ch, x: x0 + Math.max(0, ox), y: y0 + Math.max(0, oy) };
}

/**
 * ffmpeg's inputs and filters for a plan, output `size` (the stage at `scale`): the stage's ground, each piece from the
 * bottom up (its frames on the film's clock, fitted to its box, through its look) laid where it is on the frames it is
 * on, then each picture of the pages over the frames it is on at (`pictures`: its file, a PNG with alpha, by its
 * state). `[film]` is 8-bit RGB. Run in looksDir(), where the looks are read by name.
 * @param {Plan} plan @param {Film} film
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, decoding?: string[], pictures?: Map<number, string>, cudaScale?: boolean }} how
 * @returns {{ inputs: string[], graph: string, count: number, tempFiles: string[] }}
 */
export function composeGraph(plan, film, { size, scale, rate, decoding = [], pictures = new Map(), cudaScale = false }) {
  const R = ffmpegRate(rate);
  const inputs = [];
  /** @type {string[]} */
  const tempFiles = [];
  /* the bottom first: the last track, and in a track the earlier clip */
  const pieces = [...plan.pieces].sort((p, q) => q.layer.track - p.layer.track || p.layer.order - q.layer.order);
  const singleFull = pieces.length === 1 && pieces[0].first === 0 && pieces[0].frames === plan.frames && (() => {
    const a = placed(pieces[0].layer, scale);
    return a.x === 0 && a.y === 0 && a.cw === size.w && a.ch === size.h;
  })();
  /* When a single full-stage video is being upscaled (e.g. 1080p -> 4K) with no page overlays and format.pix runs
     scale_cuda to final size, keep the CPU 3D LUT + motion stage at native resolution (4x fewer pixels) and let the
     GPU upscale straight into NVENC. */
  let workScale = scale;
  if (singleFull && cudaScale && plan.pictures.length === 0 && pieces[0].layer.kind === 'video') {
    const l0 = pieces[0].layer;
    if (l0.own.w > 0 && l0.own.h > 0 && l0.own.w < size.w && l0.own.h < size.h) {
      const candidate = l0.own.w / film.stage.w;
      const wW = Math.round(film.stage.w * candidate), wH = Math.round(film.stage.h * candidate);
      const a0 = placed(l0, candidate);
      if (wW >= 64 && wH >= 64 && wW % 2 === 0 && wH % 2 === 0 && a0.x === 0 && a0.y === 0 && a0.cw === wW && a0.ch === wH) {
        workScale = candidate;
      }
    }
  }
  const chains = singleFull ? [] : [`color=c=${film.ground}:s=${size.w}x${size.h}:r=${R}:d=${num(plan.frames / rate.fps + 1)},format=gbrp,trim=end_frame=${plan.frames}[b0]`];
  let input = 0, under = 0;
  const at = (/** @type {number} */ first) => `setpts=PTS+${first}/((${R})*TB)`;
  for (const p of pieces) {
    const l = p.layer;
    const look = /** @type {{ kind: Kind, cube: string }} */ (l.look);
    const pieceScale = singleFull ? workScale : scale;
    const at0 = placed(l, pieceScale);
    if (at0.cw <= 0 || at0.ch <= 0) continue;
    const upscaling = l.kind === 'video' && at0.w * at0.h > l.own.w * l.own.h;
    const sameSize = l.kind === 'video' && at0.w === l.own.w && at0.h === l.own.h && at0.cx === 0 && at0.cy === 0 && at0.cw === l.own.w && at0.ch === l.own.h;
    const fit = sameSize ? '' : `scale=${at0.w}:${at0.h}:flags=bilinear,crop=${at0.cw}:${at0.ch}:${at0.cx}:${at0.cy}`;
    const local0 = (p.t0 ?? (l.at + (p.want - l.from) / l.speed)) - l.at;
    const motion = samplePieceMotion(l.animations, local0, p.frames, rate.fps, l.box, pieceScale);
    const motionChain = motion ? buildMotionFilter(motion, {
      w: at0.cw, h: at0.ch, fps: rate.fps, ground: film.ground,
      alphaFade: !(singleFull && film.ground === '0x000000'), tag: String(under),
    }) : null;
    if (motionChain?.tempFile) tempFiles.push(motionChain.tempFile);
    const colorAndFit = upscaling
      ? `${lookChain(look.kind, look.cube)},format=gbrp${fit ? `,${fit}` : ''}`
      : `${fit ? `${fit},` : ''}${lookChain(look.kind, look.cube)},format=gbrp`;
    const post = motionChain?.filters ? `,${motionChain.filters}` : '';
    const outLabel = singleFull ? 'b1' : `p${under}`;
    if (l.kind === 'video') {
      const frames = footageFrames(/** @type {string} */ (l.file), { want: p.want, speed: l.speed, frames: p.frames }, rate, decoding);
      inputs.push(...frames.input);
      chains.push(`${frames.chain(input++)},${colorAndFit}${post}${singleFull ? '' : `,${at(p.first)}`}[${outLabel}]`);
    } else {
      /* a still is fitted and colored once, then held for its frames (motion applied after loop) */
      inputs.push('-i', /** @type {string} */ (l.file));
      chains.push(`[${input++}:v:0]${colorAndFit},loop=loop=${p.frames - 1}:size=1:start=0,settb=AVTB,setpts=N/((${R})*TB)${post}${singleFull ? '' : `,${at(p.first)}`}[${outLabel}]`);
    }
    if (!singleFull) {
      chains.push(`[b${under}][p${under}]overlay=x=${at0.x}:y=${at0.y}:format=gbrp:eof_action=pass:repeatlast=0[b${under + 1}]`);
    }
    under++;
  }
  for (const pic of plan.pictures) {
    const file = pictures.get(pic.state);
    if (!file) throw new Error(`no picture of the pages for state ${pic.state}`);
    inputs.push('-i', file);
    const on = pic.runs.map(([from, to]) => `between(n,${from},${to - 1})`).join('+');
    chains.push(`[${input++}:v:0]scale=${size.w}:${size.h},format=gbrap[q${under}]`);
    chains.push(`[b${under}][q${under}]overlay=format=gbrp:eof_action=repeat:enable='${on}'[b${under + 1}]`);
    under++;
  }
  chains.push(`[b${under}]null[film]`);
  return { inputs, graph: chains.join(';'), count: input, tempFiles };
}

/** Remove temporary sendcmd files created by composeGraph. @param {string[]} files */
const cleanTemp = (files) => { for (const f of files) try { rmSync(f, { force: true }); } catch { /* best effort */ } };

/** How many pictures a file holds. @param {string} file @returns {Promise<number>} */
function framesIn(file) {
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file],
      { windowsHide: true }, (error, stdout) => done(error ? -1 : parseInt(String(stdout), 10)));
  });
}

/**
 * A plan's frames encoded into `file` with `format` (render's: the same options as the parts a browser draws), its
 * footage decoded on the graphics chip where it decodes here, and again on the processor when that fails. A file
 * that does not come to the plan's frames exactly is an error, as any other: the part is then drawn in the browser.
 * @param {Plan} plan @param {Film} film @param {string} file
 * `onFrames`: told how many of the plan's frames are written, as they are (a try on the processor after the chip's
 * failed counts from 0 again).
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, format: { video: string[], pix: string }, pictures: Map<number, string>, signal?: AbortSignal, onFrames?: (n: number) => void }} how
 */
export async function compose(plan, film, file, { size, scale, rate, format, pictures, signal, onFrames }) {
  const chip = await hardwareDecoding();
  const cudaScale = format.pix.includes(`scale_cuda=${size.w}:${size.h}`);
  /** @type {unknown} */
  let failure = null;
  for (const decoding of chip.length ? [chip, []] : [[]]) {
    const { inputs, graph, tempFiles } = composeGraph(plan, film, { size, scale, rate, decoding, pictures, cudaScale });
    const run = ffmpeg([...inputs, '-filter_complex', `${graph};[film]${format.pix}[out]`, '-map', '[out]', '-r', ffmpegRate(rate), ...format.video, file], { what: 'ffmpeg', cwd: looksDir(), onFrames });
    const stop = () => kill(run.proc);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      await run.done;
      const frames = await framesIn(file);
      if (frames !== plan.frames) throw new Error(`ffmpeg: ${frames} frames composed, ${plan.frames} wanted`);
      return;
    } catch (e) {
      if (signal?.aborted) throw new Error('cancelled');
      failure = e;
    } finally {
      signal?.removeEventListener('abort', stop);
      cleanTemp(tempFiles);
    }
  }
  throw failure;
}

/* What sets a frame composed here apart from the one a browser drew, in levels of 255 (direct.mjs's, which measured
   them): a block of 8 × 8 pixels, the whole frame, its color. */
const BLOCK_APART = 24;
const FRAME_APART = 1.8;
const COLOR_APART = 1.8;

/**
 * How far a plan of one frame composed here is from the picture the browser drew (`drawn`, a PNG at `size`), within
 * `region` (output pixels; the whole frame without one): their difference in brightness averaged over blocks of 8 × 8
 * pixels (`most`, the furthest block apart; `mean`, all of it) and in color over all of it, in levels of 255. Null
 * when it could not be told.
 * @param {Plan} plan @param {Film} film @param {Buffer} drawn
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, pictures: Map<number, string> }} how
 * @param {{ x: number, y: number, w: number, h: number }} [region]
 * @returns {Promise<{ most: number, mean: number, color: number } | null>}
 */
export function composedApart(plan, film, drawn, how, region) {
  const { inputs, graph, count, tempFiles } = composeGraph(plan, film, how);
  /* even, inside the frame: 4:2:0's color is a pixel of two by two */
  const even = (/** @type {number} */ n) => Math.max(0, Math.floor(n / 2) * 2);
  const x = even(region?.x ?? 0), y = even(region?.y ?? 0);
  const W = even(Math.min(how.size.w, (region?.x ?? 0) + (region?.w ?? how.size.w)) - x), H = even(Math.min(how.size.h, (region?.y ?? 0) + (region?.h ?? how.size.h)) - y);
  if (W < 16 || H < 16) { cleanTemp(tempFiles); return Promise.resolve(null); }
  const crop = `crop=${W}:${H}:${x}:${y}`;
  const w = Math.ceil(W / 16) * 2, h = Math.ceil(H / 16) * 2;
  return new Promise((done) => {
    const finish = (/** @type {{ most: number, mean: number, color: number } | null} */ v) => { cleanTemp(tempFiles); done(v); };
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', ...inputs, '-f', 'image2pipe', '-c:v', 'png', '-i', 'pipe:0',
      '-filter_complex', `${graph};[film]${crop},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[made];[${count}:v]scale=${how.size.w}:${how.size.h},${crop},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[drawn];`
        + `[made][drawn]blend=all_mode=difference,scale=${w}:${h}:flags=area[out]`,
      '-map', '[out]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', 'pipe:1'], { cwd: looksDir(), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    /** @type {Buffer[]} */
    const out = [];
    proc.stdout.on('data', (d) => out.push(d));
    proc.on('error', () => finish(null));
    proc.on('close', (code) => {
      const blocks = Buffer.concat(out);
      if (code !== 0 || blocks.length !== w * h * 1.5) return finish(null);
      let sum = 0, most = 0, color = 0;
      for (let i = 0; i < w * h; i++) { const v = blocks[i]; sum += v; if (v > most) most = v; }
      for (let i = w * h; i < blocks.length; i++) color += blocks[i];
      finish({ most, mean: sum / (w * h), color: color / (blocks.length - w * h) });
    });
    proc.stdin.on('error', () => {});
    proc.stdin.end(drawn);
  });
}

/** Whether a composed frame is the browser's picture. Animated zoom/shake uses integer crop pixels vs browser sub-pixel sampling, so one sharp edge block can differ slightly more while whole-frame mean and color stay under 1.8. @param {{ most: number, mean: number, color: number } | null} far @param {boolean} [animated] */
export const alikeComposed = (far, animated = false) => !!far && far.most < (animated ? 56 : BLOCK_APART) && far.mean < FRAME_APART && far.color < COLOR_APART;

/**
 * The ways clips are composed, told by the picture: for each (files of a kind, through a look, fitted alike), a frame
 * where it is on and composed is drawn by the film's page (`drawn`, at the export's scale) and composed here; one that
 * is not the same picture keeps its clips in the browser (their look taken off, `why` said). `picture(f)`: the pages'
 * picture at frame f, a PNG with alpha at the export's size.
 * @param {{ seek: (t: number) => Promise<unknown>, capture: (how: { format: 'png' }) => Promise<Buffer> }} drawn
 * @param {Film} film @param {Int32Array} states @param {number} f0 @param {number} f1
 * A way found alike is remembered (`known`, by the browser it was found with): it is not checked again.
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, duration: number, picture: (f: number, state: number) => Promise<string>, known?: string }} how
 * @returns {Promise<{ checked: number, known: number, refused: string[] }>}
 */
export async function composeChecked(drawn, film, states, f0, f1, { size, scale, rate, duration, picture, known }) {
  const fps = rate.fps;
  /** @type {Map<string, Layer[]>} */
  const ways = new Map();
  for (const l of film.layers) {
    if (!l.look) continue;
    /* files of one kind through one look, fitted alike, compose alike: one is checked for all (a film of fifteen
       phone clips in two places checks two, not fifteen) */
    const p = placed(l, scale);
    const animKind = l.animations?.length ? 'animated' : 'static';
    const way = JSON.stringify([l.kind, animKind, l.look.kind, l.look.cube, l.fit, l.own, p.w, p.h, p.cx, p.cy, p.cw, p.ch]);
    ways.set(way, [...(ways.get(way) ?? []), l]);
  }
  /** @type {string[]} */
  const refused = [];
  let checked = 0, skipped = 0, warm = false;
  /* the ways found alike before, by this browser on this machine (composeFilm's `known`) */
  const book = join(looksDir(), 'alike.json');
  /** @type {Record<string, number>} */
  let alike = {};
  try { alike = known ? JSON.parse(readFileSync(book, 'utf8')) : {}; } catch { alike = {}; }
  const keyOf = (/** @type {string} */ way) => hash(Buffer.from(`${known}\0${scale}\0${way}`));
  for (const [way, layers] of ways.entries()) {
    if (known && alike[keyOf(way)]) { skipped++; continue; }
    /* a frame a quarter into one of its clips (or an actively animated moment), where everything on is composed */
    let f = -1;
    for (const l of layers) {
      if (l.animations?.length) {
        for (let step = 1; step < 20; step++) {
          const share = step / 20;
          const g = Math.round((l.at + (l.end - l.at) * share) * fps);
          if (g < f0 || g >= f1 || !composable(film, secondOf(g, fps, duration))) continue;
          const m = evalMotion(l.animations, secondOf(g, fps, duration) - l.at, l.box, scale);
          if (m.opacity < 0.9 || m.sx > 1.02 || m.sy > 1.02 || Math.abs(m.tx) > 1 || Math.abs(m.ty) > 1) { f = g; break; }
        }
        if (f >= 0) break;
      }
      for (const share of [0.25, 0.5, 0.75]) {
        const g = Math.round((l.at + (l.end - l.at) * share) * fps);
        if (g >= f0 && g < f1 && composable(film, secondOf(g, fps, duration))) { f = g; break; }
      }
      if (f >= 0) break;
    }
    if (f < 0) continue;
    const t = secondOf(f, fps, duration);
    const plan = composePlan(film, states, f0, f, f + 1, fps, duration);
    /** @type {Map<number, string>} */
    const pictures = new Map();
    for (const pic of plan.pictures) pictures.set(pic.state, await picture(pic.at, pic.state));
    if (!warm) { await drawn.seek(secondOf(Math.max(0, f - 1), fps, duration)); await drawn.capture({ format: 'png' }); warm = true; }
    await drawn.seek(t);
    const shot = await drawn.capture({ format: 'png' });
    /* within the clip's own box: what another clip on at that frame does is that clip's to answer for */
    const p = placed(layers[0], scale);
    const far = await composedApart(plan, film, shot, { size, scale, rate, pictures }, { x: p.x, y: p.y, w: p.cw, h: p.ch });
    checked++;
    if (alikeComposed(far, Boolean(layers[0].animations?.length))) {
      if (known) {
        alike[keyOf(way)] = Date.now();
        try { writeFileSync(`${book}.${process.pid}`, JSON.stringify(alike)); renameSync(`${book}.${process.pid}`, book); } catch { /* checked again next time */ }
      }
      continue;
    }
    for (const l of layers) { l.look = null; l.why.push(`not the browser's picture (${far ? `${far.mean.toFixed(2)} apart, a block ${far.most}` : 'could not compare'})`); }
    refused.push(...layers.map((l) => l.id));
  }
  return { checked, known: skipped, refused };
}

/**
 * A film's composing, decided before any frame is drawn: its layers (composeLayers), the pictures of its pages over
 * [f0, f1) (pageStates), each way a clip is composed checked against the browser's frame (composeChecked), and the
 * frames as runs (composeRuns). Null when nothing is composed. `picture(f, state)` draws the pages' picture of a
 * state at frame f, once (a PNG with alpha in the render's folder); `close()` lets go of the pages it opened and
 * removes the pictures.
 * @param {{ browser: import('playwright-core').Browser, site: { url: string }, entry: string, root: string, dir: string, renderer: string, timeline?: string,
 *   scale: number, size: { w: number, h: number }, rate: Rate, f0: number, f1: number, end: number, second: number, workers: number,
 *   graded: (file: string, luts: string[], time: number[] | null) => { file: string, from: number } | null }} how
 */
export async function composeFilm({ browser, site, entry, root, dir, renderer, timeline, scale, size, rate, f0, f1, end, second, workers, graded }) {
  const { FilmPage } = await import('./host.mjs');
  /** @type {import('./host.mjs').FilmPage | null} */
  let drawn = await FilmPage.open(browser, site.url, entry, { scale });
  /** @type {import('./host.mjs').FilmPage | null} */
  let pages = null;
  /** @type {string | null} */
  let folder = null;
  let closed = false;
  let queue = Promise.resolve();
  const close = async () => {
    closed = true;
    await drawn?.close().catch(() => {});
    await pages?.close().catch(() => {});
    await queue.catch(() => {});
    drawn = pages = null;
    if (folder) {
      const dirToRemove = folder;
      folder = null;
      /* Windows may briefly hold handles on .pages-* from exiting FFmpeg or Defender: retry and never mask render outcome */
      try { rmSync(dirToRemove, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); } catch { /* swept on next render */ }
    }
  };
  try {
    const film = await composeLayers(drawn, { root, entry, browser, renderer, timeline, graded });
    if (!film || !film.layers.some((l) => l.look)) { await close(); return null; }
    const alone = pages = await FilmPage.open(browser, site.url, entry, { scale, transparent: true });
    await pagesAlone(alone);
    const states = await pageStates(alone, f0, f1, rate.fps, end);
    const into = folder = mkdtempSync(join(outDir(dir, 'render'), `.pages-${process.pid}-`));
    /** @type {Map<number, Promise<string>>} */
    const made = new Map();
    /* one picture at a time: the page is at one moment */
    let warm = false;
    const picture = (/** @type {number} */ f, /** @type {number} */ state) => {
      if (!made.has(state)) {
        const file = join(into, `pages-${state}.png`);
        const drawing = queue.then(async () => {
          if (closed) throw new Error('cancelled');
          /* a page's first picture comes out a little off the rest (render.mjs): one is taken and thrown away */
          if (!warm) { await alone.seek(secondOf(Math.max(0, f - 1), rate.fps, end)); await alone.capture({ format: 'png' }); warm = true; }
          if (closed) throw new Error('cancelled');
          await alone.seek(secondOf(f, rate.fps, end));
          const buf = await alone.capture({ format: 'png' });
          if (closed) throw new Error('cancelled');
          writeFileSync(file, buf);
          return file;
        });
        queue = drawing.then(() => {}, () => {});
        made.set(state, drawing);
      }
      return /** @type {Promise<string>} */ (made.get(state));
    };
    /* a way checked alike before by this browser, on this machine, is not checked again */
    const known = JSON.stringify([CHECKS, browser.version(), renderer, process.platform, process.arch]);
    const checks = await composeChecked(drawn, film, states, f0, f1, { size, scale, rate, duration: end, picture, known });
    await drawn.close().catch(() => {});
    drawn = null;
    const runs = composeRuns(film, states, f0, f1, rate.fps, end, { grid: second, least: second, pixels: size.w * size.h, workers });
    if (!runs.some((r) => r.composed)) { await close(); return null; }
    return { film, states, runs, picture, close, checks, drawnPictures: () => made.size };
  } catch (e) {
    await close();
    throw e;
  }
}

/**
 * A plan's frames as ffmpeg composes them, raw (8-bit planar RGB, `size`), as keeps-change.mjs reads a moment: its
 * input options and the bytes. Decoded on the graphics chip where it decodes here, else on the processor.
 * @param {Plan} plan @param {Film} film
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, pictures: Map<number, string> }} how
 * @returns {Promise<{ input: string[], data: Buffer }>}
 */
export async function composeFrames(plan, film, { size, scale, rate, pictures }) {
  const chip = await hardwareDecoding();
  /** @type {unknown} */
  let failure = null;
  for (const decoding of chip.length ? [chip, []] : [[]]) {
    const { inputs, graph, tempFiles } = composeGraph(plan, film, { size, scale, rate, decoding, pictures });
    try {
      const data = await new Promise((done, fail) => {
        const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', ...inputs, '-filter_complex', `${graph};[film]format=gbrp[out]`, '-map', '[out]',
          '-frames:v', String(plan.frames), '-f', 'rawvideo', '-pix_fmt', 'gbrp', 'pipe:1'], { cwd: looksDir(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        /** @type {Buffer[]} */
        const out = [];
        let err = '';
        proc.stdout.on('data', (d) => out.push(d));
        proc.stderr.on('data', (d) => { err += d; });
        proc.on('error', fail);
        proc.on('close', (code) => (code === 0 ? done(Buffer.concat(out)) : fail(new Error(`ffmpeg: ${err.trim() || `exit ${code}`}`))));
      });
      if (/** @type {Buffer} */ (data).length !== size.w * size.h * 3 * plan.frames) throw new Error('ffmpeg: not every frame composed');
      return { input: ['-f', 'rawvideo', '-pix_fmt', 'gbrp', '-s', `${size.w}x${size.h}`, '-framerate', '30', '-i', 'pipe:0'], data: /** @type {Buffer} */ (data) };
    } catch (e) {
      failure = e;
    } finally {
      cleanTemp(tempFiles);
    }
  }
  throw failure;
}

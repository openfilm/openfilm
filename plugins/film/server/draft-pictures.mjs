// @ts-check
/**
 * Footage and stills of the film in a 剪映 or CapCut draft as the editor's own clips: the file, placed, sized, turned
 * and faded by the editor's own settings and keyframes, not a picture the browser drew of it. A draft is taken there to
 * be cut further: a photo pushed in, a picture swaying, a clip faded in stay the file they are, moved by keyframes one
 * can change, and cost the export nothing to draw.
 *
 * Where the picture is is read from the browser that draws the film (samplePicturePage): frame by frame on the draft's
 * rate, the clip's element as the host places it with its animation held at that moment, how its picture sits in its
 * box (object-fit, object-position, object-view-box) and how much of it shows. pictureMotion turns that into how the
 * file's pixels land on the picture each frame (a size, a turn and a place, nothing else) and its opacity with the
 * clip's fades; editorMotion into the editor's settings and the fewest keyframes that keep every frame within a third
 * of a pixel. Before a clip is taken, the browser's frame of it alone is compared with the file put on the picture by
 * that motion alone, by the browser too (placeMotionPage, picturesApartPage): a clip whose picture is not the same
 * stays a picture the browser draws, as every page is.
 *
 * Footage the host draws something from (its vision effects, a cutout among them, or its grade), or that its box cuts
 * where the cut shows, is a layer of its own: the part of the file that shows, drawn by the browser once as the film
 * plays it, still and whole (exports.mjs layerFilm), at the largest size it shows at and no larger than the file, and
 * cut to what of it is not clear; that layer is placed and moved by the same settings and keyframes, the sound recorded
 * with the clip in it, as in a picture drawn of a clip. Clips of one file drawn alike (`look`) that play parts of it
 * that meet share one layer (nle.mjs sharedLayers): drawn at the file's own speed over the part they play, each clip
 * playing it from its own point at its own speed, as the editor plays a file. The editor's own crop is not used: how it
 * draws one is not measured.
 *
 * The editor times a clip's keyframes on its file's clock, from the file's first frame and at the clip's speed
 * (jianying.mjs keyTime, measured in 剪映 11.9.3): keyframes here count the clip's frames on the timeline, and the
 * draft writer puts them there, so footage moved at another speed is its file too.
 *
 * A look the editor's clip can't hold leaves it a picture the browser draws: a color filter, a soft mask, round corners, a border,
 * a shadow, a blend, a skew, a turn in 3D, a picture stretched or flipped, an effect that changes as it plays; and a
 * still its box cuts where the cut shows.
 */
import { fadeGain } from '../lib/film-doc.mjs';
import { hasVideoEffects, videoEffects, VISION_PROPERTIES } from '../lib/vision-config.mjs';
import { keyframesOf } from './draft-texts.mjs';

/**
 * @typedef {{ m: number[], o: number, w: number, h: number, fit: string, position: string, view: string }} PictureFrame
 *   The clip's element at a moment: `m` from its own px to the picture's (a, b, c, d, e, f of a 2D matrix), `o` how much
 *   of it shows (its opacity and its ancestors', the clip's fades left out), its box (`w` × `h`) and how its picture sits
 *   in it (object-fit, object-position and object-view-box as computed)
 * @typedef {{ nw: number, nh: number, graded: boolean, vision: Record<string, string>, parent: number[], frames: PictureFrame[] }} PictureSample
 *   As samplePicturePage reads a clip: its file's own size (as the browser decodes it), whether the host grades it (a
 *   LUT), the vision effects' properties as computed, where the box it is laid out in is (`parent`: from that box's
 *   px to the picture's), and a frame per time asked
 * @typedef {{ x: number, y: number, w: number, h: number }} Rect
 * @typedef {{ filter: string, clipPath: string }} PictureLook
 * @typedef {{ affines: number[][], alphas: number[], source: Rect, cut: boolean, nw: number, nh: number }} PictureMotion
 *   How the file's pixels land on the picture each frame (`affines`: a, b, c, d, e, f from the file's px to the
 *   picture's) and how much of it shows then (`alphas`, the clip's fades in them); `source` the part of the file that
 *   shows (its box and its view box cut the rest); `cut` whether a cut shows on the picture, which the editor can't make
 *   without its crop
 */

/**
 * Read a clip's filter before seeking it. The host suppresses filters on off-screen clips (host.mjs filmStart).
 * Use its visible style for one synchronous style read, restoring it before paint. A transition might outlive the
 * read, so leave those clips to the ordinary frame checks. The sampled frames must still match this look.
 * @param {string} id
 */
function pictureLookPage(id) {
  const c = /** @type {any} */ (window).__filmEditor.stage.clips().find((/** @type {any} */ x) => x.id === id);
  const el = /** @type {HTMLElement | undefined} */ (c?.el);
  if (!el) return null;
  const css = getComputedStyle(el);
  const read = () => ({ filter: css.filter, clipPath: css.clipPath, maskImage: css.maskImage });
  if (el.style.visibility === 'visible') return read();
  if ([css.transitionDuration, css.transitionDelay].some((times) => times.split(',').some((v) => parseFloat(v) !== 0))) return null;
  const style = el.getAttribute('style');
  try {
    el.style.visibility = 'visible';
    return read();
  } finally {
    if (style === null) el.removeAttribute('style'); else el.setAttribute('style', style);
  }
}

/* Only identity operations and opacity have an exact equivalent in the draft's alpha control. Match the browser's
   computed values. A single non-neutral operation keeps the entire filter chain in the browser. */
const neutral = /^(?:(?:brightness|contrast|saturate)\((?:1|100%)\)|(?:grayscale|invert|sepia)\(0%?\)|blur\(0px\)|hue-rotate\(0deg\))$/;
/** @param {string} filter */
function filterOpacity(filter) {
  if (filter === 'none') return 1;
  let opacity = 1;
  for (const fn of filter.split(/\s+/)) {
    if (neutral.test(fn)) continue;
    const match = /^opacity\((\d+(?:\.\d+)?)(%?)\)$/.exec(fn);
    if (!match) return null;
    const value = Number(match[1]) / (match[2] ? 100 : 1);
    if (!(value >= 0 && value <= 1)) return null;
    opacity *= value;
  }
  return opacity;
}

/**
 * Run in the film's page (the export's probe, seeked to a moment the clip shows): footage or still clip `id`, at each of
 * `times` (seconds into the clip). Its own animations are held at those times here, as the host holds them for a frame;
 * the clip's fades are the export's to say (see pictureMotion), so the host's fade is taken off its element. `vision`:
 * the vision effects' properties, read as computed. `{ reason }`: what the editor's clip can't hold.
 * @param {{ id: string, times: number[], vision: string[], look?: PictureLook, opacity?: number }} ask
 * @returns {PictureSample | { reason: string }}
 */
export function samplePicturePage({ id, times, vision, look = { filter: 'none', clipPath: 'none' }, opacity = 1 }) {
  const c = /** @type {any} */ (window).__filmEditor.stage.clips().find((/** @type {any} */ x) => x.id === id);
  if (!c?.el) return { reason: 'it did not load' };
  /** @type {HTMLElement} */
  const el = c.el;
  const isVideo = el instanceof HTMLVideoElement;
  if (!isVideo && !(el instanceof HTMLImageElement)) return { reason: 'not footage or a still' };
  const nw = isVideo ? /** @type {HTMLVideoElement} */ (el).videoWidth : /** @type {HTMLImageElement} */ (el).naturalWidth;
  const nh = isVideo ? /** @type {HTMLVideoElement} */ (el).videoHeight : /** @type {HTMLImageElement} */ (el).naturalHeight;
  if (!(nw > 0 && nh > 0)) return { reason: 'its size is not known' };
  const style = (/** @type {Element} */ e) => /** @type {Window} */ (e.ownerDocument.defaultView).getComputedStyle(e);
  const degrees = (/** @type {string} */ v) => {
    const n = parseFloat(v);
    return v.endsWith('grad') ? n * 0.9 : v.endsWith('rad') ? (n * 180) / Math.PI : v.endsWith('turn') ? n * 360 : n;
  };
  const length = (/** @type {string} */ v, /** @type {number} */ size) => (v.endsWith('%') ? (parseFloat(v) / 100) * size : parseFloat(v));
  /* an element's own transform about its origin, in its own px (CSS Transforms 2: translate, rotate, scale, then
     transform); null in 3D (as draft-texts.mjs reads a line of words) */
  const own = (/** @type {HTMLElement} */ e) => {
    const cs = style(e);
    const [ox, oy] = cs.transformOrigin.split(' ').map(parseFloat);
    let m = new DOMMatrix().translate(ox, oy);
    if (cs.translate !== 'none') {
      const [x, y = '0px', z = '0px'] = cs.translate.split(' ');
      if (parseFloat(z) !== 0) return null;
      m = m.translate(length(x, e.offsetWidth), length(y, e.offsetHeight));
    }
    if (cs.rotate !== 'none') {
      const parts = cs.rotate.split(' ');
      const aboutZ = parts.length === 1 || parts[0] === 'z' || (parts.length === 4 && Number(parts[0]) === 0 && Number(parts[1]) === 0 && Number(parts[2]) > 0);
      if (!aboutZ) return null;
      m = m.rotate(degrees(parts[parts.length - 1]));
    }
    if (cs.scale !== 'none') {
      const [sx, sy = sx, sz = '1'] = cs.scale.split(' ');
      if (Number(sz) !== 1) return null;
      m = m.scale(Number(sx), Number(sy));
    }
    if (cs.transform !== 'none') m = m.multiply(new DOMMatrix(cs.transform));
    m = m.translate(-ox, -oy);
    return m.is2D ? m : null;
  };
  const toDocument = (/** @type {HTMLElement} */ e) => {
    let m = new DOMMatrix();
    for (let at = /** @type {HTMLElement | null} */ (e); at;) {
      const local = own(at);
      if (!local) return null;
      const parent = /** @type {HTMLElement | null} */ (at.offsetParent);
      m = new DOMMatrix().translate(at.offsetLeft + (parent?.clientLeft ?? 0), at.offsetTop + (parent?.clientTop ?? 0)).multiply(local).multiply(m);
      at = parent;
    }
    return m;
  };
  const shown = (/** @type {Element} */ e) => {
    let o = 1;
    for (let at = /** @type {Element | null} */ (e); at; at = at.parentElement) o *= Number(style(at).opacity);
    return o;
  };
  const none = (/** @type {string} */ v) => !v || v === 'none';
  const zero = (/** @type {string} */ v) => v.replace('/', ' ').split(/\s+/).filter(Boolean).every((p) => parseFloat(p) === 0);
  const clear = (/** @type {string} */ color) => /rgba\(.*,\s*0\)$/.test(color) || color === 'transparent';
  /* what the editor's clip can't draw: on the element, at each moment (an animation may bring it) */
  const lookOf = (/** @type {CSSStyleDeclaration} */ cs) => (cs.filter !== look.filter ? 'a filter' : !none(cs.backdropFilter) ? 'a backdrop filter'
    : cs.clipPath !== look.clipPath ? 'a clip path' : !none(cs.maskImage) ? 'a mask' : cs.mixBlendMode !== 'normal' ? 'a blend'
    : !zero(cs.borderRadius) ? 'round corners' : !zero(cs.borderWidth) || !zero(cs.padding) ? 'a border'
    : cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 ? 'an outline' : !none(cs.boxShadow) ? 'a shadow'
    : !clear(cs.backgroundColor) || !none(cs.backgroundImage) ? 'a background' : !seen(cs) ? 'hidden' : null);
  /* footage drawn through its vision effects is hidden by the host, its canvas shown in its place while the clip shows
     (video-effects.mjs followVideo) */
  const seen = (/** @type {CSSStyleDeclaration} */ cs) => cs.visibility === 'visible' || (el.hasAttribute('data-film-vision-source') && el.style.visibility === 'visible');
  /* around it: anything that moves, cuts or tints what holds it, which its own transform does not say */
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (at.getAnimations().length) return { reason: 'what holds it moves' };
    const cs = style(at);
    if (!none(cs.filter) || !none(cs.backdropFilter) || !none(cs.clipPath) || !none(cs.maskImage) || cs.mixBlendMode !== 'normal') return { reason: 'a look on what holds it' };
  }
  /* what reading it changes is put back after (the host's fade, its animations' times): the picture is then the
     film's at the time the probe is at, as before */
  const faded = c.faded ? [el.style.getPropertyValue('opacity'), el.style.getPropertyPriority('opacity')] : null;
  const playing = el.getAnimations().map((a) => /** @type {const} */ ([a, a.currentTime, a.playState]));
  try {
    return read();
  } finally {
    for (const [a, time, state] of playing) { if (time != null) a.currentTime = time; if (state === 'running') a.play(); }
    if (faded) {
      if (faded[0]) el.style.setProperty('opacity', faded[0], faded[1]); else el.style.removeProperty('opacity');
      c.faded = true;
    }
  }
  function read() {
    /* the host's fade, put on the element as its opacity, back to the clip's own (as the host's unfade does) */
    if (c.faded) {
      const kept = /(?:^|;)\s*opacity\s*:\s*([^;]+)/i.exec(String(c.css ?? ''))?.[1];
      if (kept) el.style.setProperty('opacity', kept.replace(/\s*!important\s*$/i, '').trim());
      else el.style.removeProperty('opacity');
      c.faded = false;
    }
    const first = style(el);
    const effects = Object.fromEntries(vision.map((k) => [k, first.getPropertyValue(k).trim()]));
    const held = el.getAnimations();
    /* what its animations change: where it is and how much shows are read frame by frame; what the host draws from it
       (its vision effects, its finish, its grade) is drawn once, still. A number of its own that keyframes move is not
       in what the browser says of them (getKeyframes), so their rules are read */
    const numbers = new Set();
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const rule of rules) if (rule instanceof CSSKeyframesRule) { if (/--[\w-]+\s*:/.test(rule.cssText)) numbers.add(rule.name); else numbers.delete(rule.name); }
    }
    if (c.color || held.some((a) => numbers.has(/** @type {CSSAnimation} */ (a).animationName))) return { reason: 'an animated effect' };
    const r6 = (/** @type {number} */ n) => { const r = Math.round(n * 1e6) / 1e6; return Object.is(r, -0) ? 0 : r; };
    /** @type {PictureFrame[]} */
    const frames = [];
    for (const t of times) {
      for (const a of held) { a.pause(); a.currentTime = t * 1000; }
      const cs = style(el);
      const reason = lookOf(cs);
      if (reason) return { reason };
      const m = toDocument(el);
      if (!m) return { reason: 'a turn in 3D' };
      const w = el.offsetWidth, h = el.offsetHeight;
      /* where the browser lays it out is where its transform says: else something here is not read */
      const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => m.transformPoint(new DOMPoint(x, y)));
      const r = el.getBoundingClientRect();
      const xs = corners.map((p) => p.x), ys = corners.map((p) => p.y);
      if (Math.abs(Math.min(...xs) - r.left) > 0.5 || Math.abs(Math.max(...xs) - r.right) > 0.5
        || Math.abs(Math.min(...ys) - r.top) > 0.5 || Math.abs(Math.max(...ys) - r.bottom) > 0.5) return { reason: 'not where its transform says' };
      frames.push({ m: [m.a, m.b, m.c, m.d, m.e, m.f].map(r6), o: r6(shown(el) * opacity), w, h, fit: cs.objectFit, position: cs.objectPosition,
        view: cs.getPropertyValue('object-view-box').trim() || 'none' });
    }
    const holder = /** @type {HTMLElement | null} */ (el.offsetParent);
    const parent = holder ? toDocument(holder)?.multiply(new DOMMatrix().translate(holder.clientLeft, holder.clientTop)) : new DOMMatrix();
    if (!parent) return { reason: 'a turn in 3D' };
    return { nw, nh, graded: Boolean(c.gradeEl || c.graded), vision: effects, parent: [parent.a, parent.b, parent.c, parent.d, parent.e, parent.f].map(r6), frames };

  }
}

/* a length of the picture, as computed: px, a share of `size` (%), or calc() of the two */
const LENGTH = /^(-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(px|%)?$/i;
/** @param {string} v @param {number} size @returns {number | null} */
export function lengthOf(v, size) {
  const s = v.trim();
  const calc = /^calc\((.*)\)$/i.exec(s);
  if (calc) {
    /* calc(a% + b px), as an edge offset computes (`right 10px` is calc(100% - 10px)) */
    let total = 0;
    for (const term of calc[1].replace(/\s+-\s+/g, ' + -').split(/\s+\+\s+/)) {
      const n = lengthOf(term.replace(/^-\s*/, '-'), size);
      if (n === null) return null;
      total += n;
    }
    return total;
  }
  const m = LENGTH.exec(s);
  if (!m || (!m[2] && Number(m[1]) !== 0)) return null;
  return m[2] === '%' ? (size * Number(m[1])) / 100 : Number(m[1]);
}

/**
 * The part of a file of `nw` × `nh` px an object-view-box shows, as computed (`inset()`, `xywh()` or `rect()`, no round
 * corners), or null when it says what is not read here.
 * @param {string} view @param {number} nw @param {number} nh @returns {Rect | null}
 */
export function viewBoxOf(view, nw, nh) {
  if (!view || view === 'none') return { x: 0, y: 0, w: nw, h: nh };
  const m = /^(inset|xywh|rect)\((.*)\)$/i.exec(view.trim());
  if (!m || /\bround\b/i.test(m[2])) return null;
  const parts = m[2].trim().split(/\s+(?![^(]*\))/);
  const kind = m[1].toLowerCase();
  if (kind === 'inset') {
    const [t, r = t, b = t, l = r] = parts;
    const top = lengthOf(t, nh), right = lengthOf(r, nw), bottom = lengthOf(b, nh), left = lengthOf(l, nw);
    if (top === null || right === null || bottom === null || left === null) return null;
    return { x: left, y: top, w: nw - left - right, h: nh - top - bottom };
  }
  if (parts.length !== 4) return null;
  const [a, b, c, d] = parts;
  if (kind === 'xywh') {
    const x = lengthOf(a, nw), y = lengthOf(b, nh), w = lengthOf(c, nw), h = lengthOf(d, nh);
    return x === null || y === null || w === null || h === null ? null : { x, y, w, h };
  }
  /* rect(top right bottom left), each from the top or left edge */
  const top = lengthOf(a, nh), right = lengthOf(b, nw), bottom = lengthOf(c, nh), left = lengthOf(d, nw);
  return top === null || right === null || bottom === null || left === null ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/** The part of `a` inside `b`, or null. @param {Rect} a @param {Rect} b @returns {Rect | null} */
const overlap = (a, b) => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};
/* within this of one another: the same edge (layout rounds to 1/64 of a px) */
const EDGE = 0.5;
const sameRect = (/** @type {Rect} */ a, /** @type {Rect} */ b) => Math.abs(a.x - b.x) <= EDGE && Math.abs(a.y - b.y) <= EDGE
  && Math.abs(a.x + a.w - b.x - b.w) <= EDGE && Math.abs(a.y + a.h - b.y - b.h) <= EDGE;

/**
 * How a clip's file lands on the picture, frame by frame (see PictureMotion), from what samplePicturePage read: its
 * picture fitted in its box as object-fit says (fill only where that is no stretch), placed as object-position says, the
 * part object-view-box keeps; its box cuts what spills out of it. `seconds`: each sample's time into the clip; `length`
 * and `fade` the clip's length and its fades on the film. `{ reason }` where the editor's clip can't be it: skewed,
 * stretched, flipped, or cut differently from frame to frame.
 * @param {PictureSample} sample @param {{ w: number, h: number }} stage
 * @param {{ seconds: readonly number[], length: number, fade: [number, number] | null }} timing
 * @returns {PictureMotion | { reason: string }}
 */
export function pictureMotion(sample, stage, { seconds, length, fade }) {
  const { nw, nh } = sample;
  /** @type {number[][]} */
  const affines = [];
  /** @type {number[]} */
  const alphas = [];
  /** @type {Rect[]} */
  const shown = [];
  let cut = false;
  for (const [i, f] of sample.frames.entries()) {
    const alpha = Math.min(1, f.o * fadeGain(seconds[i], length, fade));
    const view = viewBoxOf(f.view, nw, nh);
    if (!view || !(view.w > 0 && view.h > 0)) return { reason: 'a view box not read here' };
    const kx = f.w / view.w, ky = f.h / view.h;
    let k;
    if (f.fit === 'contain') k = Math.min(kx, ky);
    else if (f.fit === 'cover') k = Math.max(kx, ky);
    else if (f.fit === 'none') k = 1;
    else if (f.fit === 'scale-down') k = Math.min(1, kx, ky);
    else if (f.fit === 'fill' && Math.abs(kx - ky) <= Math.max(kx, ky) * 1e-4) k = kx;
    else return { reason: f.fit === 'fill' ? 'stretched to its box' : `object-fit ${f.fit}` };
    const dw = view.w * k, dh = view.h * k;
    const [px = '50%', py = '50%', ...more] = f.position.trim().split(/\s+(?![^(]*\))/);
    const ox = more.length ? null : lengthOf(px, f.w - dw), oy = more.length ? null : lengthOf(py, f.h - dh);
    if (ox === null || oy === null) return { reason: `object-position ${f.position}` };
    /* what shows: the view box's picture inside the element's box, back in the file's px */
    const drawn = overlap({ x: ox, y: oy, w: dw, h: dh }, { x: 0, y: 0, w: f.w, h: f.h });
    if (!drawn) return { reason: 'nothing of its picture in its box' };
    const shows = { x: view.x + (drawn.x - ox) / k, y: view.y + (drawn.y - oy) / k, w: drawn.w / k, h: drawn.h / k };
    /* from the file's px to the picture's: into the element (fitted and placed), then the element's own */
    const [a, b, c, d, e, g] = f.m;
    const tx = ox - view.x * k, ty = oy - view.y * k;
    const A = [a * k, b * k, c * k, d * k, a * tx + c * ty + e, b * tx + d * ty + g];
    const sx = Math.hypot(A[0], A[1]), sy = Math.hypot(A[2], A[3]);
    if (A[0] * A[3] - A[1] * A[2] <= 0) return { reason: 'flipped' };
    if (Math.abs(sx - sy) > Math.max(sx, sy) * 0.002 || Math.abs(A[0] * A[2] + A[1] * A[3]) > sx * sy * 0.002) return { reason: 'skewed or stretched' };
    affines.push(A);
    alphas.push(alpha);
    if (!(alpha > 0.002)) continue;
    shown.push(shows);
    /* a cut shows where the box (or the view box) cuts the file, unless the picture's every corner is inside what
       shows then: the picture's own edges cut it the same */
    if (!cut && !sameRect(shows, { x: 0, y: 0, w: nw, h: nh })) {
      const det = a * d - b * c;
      if (!det) return { reason: 'a picture of no size' };
      const inside = [[0, 0], [stage.w, 0], [0, stage.h], [stage.w, stage.h]].every(([x, y]) => {
        const u = (d * (x - e) - c * (y - g)) / det, v = (a * (y - g) - b * (x - e)) / det;
        return u >= drawn.x - EDGE && u <= drawn.x + drawn.w + EDGE && v >= drawn.y - EDGE && v <= drawn.y + drawn.h + EDGE;
      });
      if (!inside) cut = true;
    }
  }
  if (!shown.length) return { reason: 'it never shows' };
  /* the editor crops a clip once: a cut that shows has to be the same part of the file all along */
  if (cut && !shown.every((r) => sameRect(r, shown[0]))) return { reason: 'cut differently as it plays' };
  return { affines, alphas, source: cut ? shown[0] : { x: 0, y: 0, w: nw, h: nh }, cut, nw, nh };
}

/** @typedef {import('./draft-texts.mjs').TextKeys} PictureKeys @typedef {import('./draft-texts.mjs').TextPlace} PicturePlace */

/* within these of every frame on the picture: a third of a px where the picture's edges and corners are, a fortieth
   of a level of 255 in its opacity */
const NEAR = { px: 0.35, alpha: 0.004 };
const r6 = (/** @type {number} */ n) => { const r = Math.round(n * 1e6) / 1e6; return Object.is(r, -0) ? 0 : r; };

/**
 * A square, hard inset, in the same picture fractions as jianyingClipLook's intersecting bands. Restrict the
 * stops to percentages that fit the draft's six decimal places. A CSS box and the draft's picture must coincide.
 * @param {string} clipPath
 * @returns {import('./nle.mjs').DraftMotion['rectangle']}
 */
function insetRectangle(clipPath) {
  const parts = /^inset\(([^)]+)\)$/.exec(clipPath)?.[1].split(/\s+/);
  if (!parts || parts.length > 4 || !parts.every((p) => /^(?:\d+(?:\.\d{1,4})?%|0px)$/.test(p))) return;
  const [t, r = t, b = t, l = r] = parts.map((p) => parseFloat(p) / 100);
  const left = r6(l), top = r6(t), right = r6(1 - r), bottom = r6(1 - b);
  if (left < right && top < bottom) return { left, top, right, bottom };
}

/** A stationary, upright file filling its box exactly, with no offset, stretch, letterbox or view-box crop.
 * @param {PictureSample} sample @param {PictureMotion} motion */
function maskFits(sample, motion) {
  const first = sample.frames[0];
  return sample.frames.every((f, i) => {
    const [a, b, c, d, x, y] = motion.affines[i];
    return f.view === 'none' && f.w === first.w && f.h === first.h && f.w * sample.nh === f.h * sample.nw
      && f.m.every((value, j) => value === first.m[j]) && a > 0 && a === d && b === 0 && c === 0
      && x === f.m[4] && y === f.m[5] && Math.abs(a * sample.nw - f.m[0] * f.w) < 1e-6;
  });
}

/**
 * A clip's motion as the editor's: `layer` the part of the file the editor's clip is (`rect`, in the file's px: all of
 * it, or what a crop keeps) and how many of its own px a px of the file is there (`scale`: 1 for the file itself, less
 * for a layer drawn smaller). The editor fits its clip whole in the canvas first and scales it from there, about its
 * middle; its place is in half-canvas units, y upward; its turn degrees clockwise. The settings are what most frames
 * have, keyframes say each frame's: as few as keep the picture's every corner within a third of a px and its opacity
 * within a fortieth of a level. Keyframes count the clip's frames on the timeline, at whatever speed it plays its file
 * (the draft writer puts them on the file's clock).
 * @param {PictureMotion} motion @param {{ w: number, h: number }} stage
 * @param {{ rect: Rect, scale: number }} layer
 * @returns {{ place: PicturePlace, keys: PictureKeys[] }}
 */
export function editorMotion(motion, stage, { rect, scale }) {
  const w = rect.w * scale, h = rect.h * scale;
  const fit = Math.min(stage.w / w, stage.h / h);
  /* the layer's middle in the file's px, and how far its corners are from it on the picture, per unit of size */
  const mx = rect.x + rect.w / 2, my = rect.y + rect.h / 2;
  const reach = Math.hypot(rect.w, rect.h) / 2;
  const frames = motion.affines.map(([a, b, c, d, e, f], i) => {
    const size = Math.hypot(a, b);
    return { x: a * mx + c * my + e, y: b * mx + d * my + f, size, rotation: (Math.atan2(b, a) * 180) / Math.PI, alpha: motion.alphas[i] };
  });
  for (let i = 1; i < frames.length; i++) {
    const step = frames[i].rotation - frames[i - 1].rotation;
    if (Math.abs(step) > 180) frames[i].rotation -= Math.round(step / 360) * 360;
  }
  const largest = Math.max(...frames.map((f) => f.size));
  /* a corner is `reach` px of the file from the middle: a size or a turn a little off moves it that much more */
  const series = {
    KFTypePositionX: { values: frames.map((f) => (f.x / stage.w) * 2 - 1), tolerance: (NEAR.px / stage.w) * 2 },
    KFTypePositionY: { values: frames.map((f) => 1 - (f.y / stage.h) * 2), tolerance: (NEAR.px / stage.h) * 2 },
    /* the editor's scale: px of the picture per px of the layer, over its fit */
    KFTypeScaleX: { values: frames.map((f) => f.size / scale / fit), tolerance: NEAR.px / (reach * scale * fit) },
    KFTypeRotation: { values: frames.map((f) => f.rotation), tolerance: (NEAR.px / (reach * largest)) * (180 / Math.PI) },
    KFTypeAlpha: { values: frames.map((f) => f.alpha), tolerance: NEAR.alpha },
  };
  /** @type {PictureKeys[]} */
  const keys = [];
  for (const [property, { values, tolerance }] of Object.entries(series)) {
    if (values.every((v) => Math.abs(v - values[0]) <= tolerance)) continue;
    /* before its first keyframe and after its last the editor holds their values: one that only holds is left off */
    const kept = keyframesOf(values, tolerance);
    while (kept.length > 2 && Math.abs(values[kept[kept.length - 1]] - values[kept[kept.length - 2]]) <= tolerance) kept.pop();
    while (kept.length > 2 && Math.abs(values[kept[0]] - values[kept[1]]) <= tolerance) kept.shift();
    keys.push({ property: /** @type {PictureKeys['property']} */ (property), points: kept.map((i) => [i, r6(values[i])]) });
  }
  /* what most of its frames have: the settings (each still property's one value) */
  const most = (/** @type {keyof typeof series} */ key) => {
    const sorted = [...series[key].values].sort((x, y) => x - y);
    return r6(sorted[Math.floor(sorted.length / 2)]);
  };
  return { place: { x: most('KFTypePositionX'), y: most('KFTypePositionY'), scale: most('KFTypeScaleX'), rotation: most('KFTypeRotation'), alpha: most('KFTypeAlpha') }, keys };
}

/**
 * The frames to compare with the browser's (placeMotionPage): the middle one of those it shows most in, and, when it
 * moves, the one furthest from it on the picture of those it shows at least half as much in.
 * @param {PictureMotion} motion @returns {number[]}
 */
export function checkFrames(motion) {
  const top = Math.max(...motion.alphas);
  const best = motion.alphas.flatMap((a, i) => (a >= top - 0.01 ? [i] : []));
  const first = best[Math.floor(best.length / 2)];
  const [a0, b0, , , e0, f0] = motion.affines[first];
  let far = -1, most = 1;
  for (const [i, [a, b, , , e, f]] of motion.affines.entries()) {
    if (!(motion.alphas[i] >= top / 2)) continue;
    const apart = Math.hypot(e - e0, f - f0) + Math.hypot(a - a0, b - b0) * Math.hypot(motion.nw, motion.nh);
    if (apart > most) { most = apart; far = i; }
  }
  return far >= 0 ? [first, far] : [first];
}

/**
 * Run in the film's page, seeked to a frame of clip `id`: the clip put on the picture by its motion as the editor's,
 * by the browser itself (its colors, and what it draws from the file, as the browser shows them, which a canvas does
 * not keep): its element of the file's own size, the part `source` of it, through `transform` (from the px of the box it
 * is laid out in) at `alpha`, nothing of its own look, what the host draws for it (its vision effects, its grade) after
 * it as ever. `restore` puts it back as it was.
 * @param {{ id: string, source?: Rect, transform?: number[], alpha?: number, restore?: boolean }} ask
 * @returns {Promise<boolean>} whether it was put there
 */
export async function placeMotionPage({ id, source, transform, alpha, restore = false }) {
  const w = /** @type {any} */ (window);
  const c = w.__filmEditor.stage.clips().find((/** @type {any} */ x) => x.id === id);
  if (!c?.el) return false;
  /** @type {HTMLVideoElement | HTMLImageElement} */
  const el = c.el;
  /* what the host draws for it follows its look (video-effects.mjs followVideo): drawn right after it */
  const followers = () => {
    const found = [];
    for (let at = el.nextElementSibling; at instanceof HTMLCanvasElement; at = at.nextElementSibling) found.push(at);
    return found;
  };
  const follow = () => {
    const css = getComputedStyle(el);
    for (const canvas of followers()) for (const key of ['position', 'left', 'top', 'width', 'height', 'translate', 'rotate', 'scale', 'transform',
      'transform-origin', 'opacity', 'mix-blend-mode', 'clip-path', 'filter', 'border', 'border-radius', 'box-shadow', 'box-sizing', 'object-fit',
      'object-position', 'mask-image', 'mask-size', 'mask-position', 'mask-repeat', 'mask-composite', 'mask-mode', 'z-index', 'backface-visibility']) {
      canvas.style.setProperty(key, css.getPropertyValue(key));
    }
  };
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined))));
  if (restore) {
    const kept = w.__draftPlaced;
    if (kept?.el === el) {
      if (kept.style === null) el.removeAttribute('style'); else el.setAttribute('style', kept.style);
      for (const [canvas, style] of kept.canvases) { if (style === null) canvas.removeAttribute('style'); else canvas.setAttribute('style', style); }
    }
    w.__draftPlaced = null;
    await frames();
    return true;
  }
  if (!source || !transform) return false;
  w.__draftPlaced = { el, style: el.getAttribute('style'), canvases: followers().map((canvas) => [canvas, canvas.getAttribute('style')]) };
  const nw = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth, nh = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
  const [a, b, c2, d, e, f] = transform;
  const set = (/** @type {Record<string, string>} */ values) => { for (const [key, value] of Object.entries(values)) el.style.setProperty(key, value, 'important'); };
  set({
    position: 'absolute', left: '0px', top: '0px', right: 'auto', bottom: 'auto', margin: '0px', padding: '0px', border: '0px none', 'box-sizing': 'content-box',
    width: `${nw}px`, height: `${nh}px`, 'object-fit': 'fill', 'object-position': '0px 0px', 'object-view-box': 'none',
    'transform-origin': '0px 0px', transform: `matrix(${a}, ${b}, ${c2}, ${d}, ${e}, ${f})`, translate: 'none', rotate: 'none', scale: 'none',
    opacity: String(alpha ?? 1), 'clip-path': `inset(${source.y}px ${nw - source.x - source.w}px ${nh - source.y - source.h}px ${source.x}px)`,
    filter: 'none', 'mask-image': 'none', 'border-radius': '0px', 'box-shadow': 'none', 'mix-blend-mode': 'normal', background: 'none', outline: 'none',
  });
  follow();
  await frames();
  return true;
}

/**
 * Run in the film's page: how far the browser's picture of a clip alone (`shot`) is from its motion as the editor draws
 * it (`model`, see placeMotionPage), both PNGs of the picture, within `region` (the picture's px): their difference in
 * levels of 255, each pixel's furthest channel (its colors as shown over black, and its alpha), averaged over blocks of
 * 8 × 8 px (`most`, the furthest block apart) and over all of it (`mean`), and each color over all of it (`color`, the
 * furthest apart of the three). Null when it could not be told.
 * @param {{ shot: string, model: string, region: Rect, stage: { w: number, h: number } }} ask
 * @returns {Promise<{ most: number, mean: number, color: number } | null>}
 */
export async function picturesApartPage({ shot, model, region, stage }) {
  const bitmap = async (/** @type {string} */ png) => createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
  const [one, two] = await Promise.all([bitmap(shot), bitmap(model)]);
  if (one.width !== two.width || one.height !== two.height) return null;
  const W = one.width, H = one.height, k = W / stage.w;
  const x0 = Math.max(0, Math.floor((region.x * k) / 8) * 8), y0 = Math.max(0, Math.floor((region.y * k) / 8) * 8);
  const x1 = Math.min(W, Math.ceil((region.x + region.w) * k)), y1 = Math.min(H, Math.ceil((region.y + region.h) * k));
  if (x1 - x0 < 8 || y1 - y0 < 8) return null;
  const pixels = (/** @type {ImageBitmap} */ image) => {
    const canvas = new OffscreenCanvas(W, H);
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  };
  const p = pixels(one), q = pixels(two);
  const w = x1 - x0, h = y1 - y0, bw = Math.ceil(w / 8);
  const blocks = new Float64Array(bw * Math.ceil(h / 8)), counts = new Uint32Array(blocks.length);
  const channels = [0, 0, 0];
  let sum = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const ap = p[i + 3] / 255, aq = q[i + 3] / 255;
    let most = Math.abs(p[i + 3] - q[i + 3]);
    for (let ch = 0; ch < 3; ch++) {
      const apart = Math.abs(p[i + ch] * ap - q[i + ch] * aq);
      channels[ch] += apart;
      if (apart > most) most = apart;
    }
    sum += most;
    const block = Math.floor(y / 8) * bw + Math.floor(x / 8);
    blocks[block] += most; counts[block]++;
  }
  let most = 0;
  for (let i = 0; i < blocks.length; i++) if (counts[i]) most = Math.max(most, blocks[i] / counts[i]);
  return { most, mean: sum / (w * h), color: Math.max(...channels) / (w * h) };
}

/* how far apart the frame drawn from the motion and the browser's may be, in levels of 255 (compose.mjs's for a
   frame it composes: a block of 8 × 8 px, the whole of it, a color) */
const BLOCK_APART = 24;
const FRAME_APART = 1.8;
const COLOR_APART = 1.8;
/** Whether the frame drawn from a clip's motion is the browser's. @param {{ most: number, mean: number, color: number } | null} far */
export const alikePicture = (far) => !!far && far.most < BLOCK_APART && far.mean < FRAME_APART && far.color < COLOR_APART;

/**
 * Run in the film's page: every clip's element hidden but `shown`, or every one back (`restore`), by a rule the host's
 * own visibility does not override: set before a seek, the seek does not wait for the others' videos, which the
 * picture taken leaves out; set again after it, for what the host drew for a clip as it came on. Then two frames
 * (`settle`), so the next picture taken has it.
 * @param {{ shown: string | null, restore?: boolean, settle?: boolean }} ask
 */
export async function isolatePage({ shown, restore = false, settle = true }) {
  const w = /** @type {any} */ (window);
  if (!document.getElementById('draft-aside')) {
    const sheet = document.createElement('style');
    sheet.id = 'draft-aside';
    sheet.textContent = '[data-draft-aside] { visibility: hidden !important; }';
    document.head.append(sheet);
  }
  for (const x of w.__filmEditor.stage.clips()) {
    if (!x.el) continue;
    /* the clip's element and what the host draws for it right after it (its vision effects, its grade), and right
       before it (its bars filled, video-fill.mjs) */
    for (let at = /** @type {Element | null} */ (x.el); at && (at === x.el || at instanceof HTMLCanvasElement); at = at.nextElementSibling) {
      at.toggleAttribute('data-draft-aside', !restore && x.id !== shown);
    }
    const fill = x.el.previousElementSibling;
    if (fill instanceof HTMLCanvasElement && fill.hasAttribute('data-film-fill')) fill.toggleAttribute('data-draft-aside', !restore && x.id !== shown);
  }
  if (restore) for (const el of document.querySelectorAll('[data-draft-aside]')) el.removeAttribute('data-draft-aside');
  if (settle) await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined))));
}

/** `affine` (to the picture's px) as from the px of a box laid out by `parent` (to the picture's px). @param {number[]} parent @param {number[]} affine */
function within(parent, affine) {
  const [a, b, c, d, e, f] = parent;
  const det = a * d - b * c;
  const inv = [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
  const [p, q, r, s, t, u] = affine;
  return [inv[0] * p + inv[2] * q, inv[1] * p + inv[3] * q, inv[0] * r + inv[2] * s, inv[1] * r + inv[3] * s,
    inv[0] * t + inv[2] * u + inv[4], inv[1] * t + inv[3] * u + inv[5]];
}

/** The longest side of a layer drawn for a clip (draftPictureMotion), px. */
const LAYER_SIDE = 4096;

/** The films whose first picture was taken: the first after a page opens may be an older one (compose.mjs's warm-up). */
const warm = new WeakSet();

/**
 * Clip `id`'s footage or still as the editor's own clip, read in an export's probe (`film`, its page open): its frames
 * at `seconds` into it (on the draft's rate), its motion as the editor's settings and keyframes (editorMotion, of the
 * file of `file` px), compared with the browser's picture of it alone at the frames checkFrames picks. `{ reason }`
 * when it stays a picture the browser draws: a look or a motion the editor's clip can't hold, the vision effects or a
 * grade (drawn from the file by the browser), a cut its box makes, or a frame not the browser's.
 * Footage the browser draws more of than its file (its vision effects, a grade), a part of whose file its box cuts
 * where the cut shows, or whose file is not the shape the browser shows, is a layer of its own (`layer`): that part of
 * the file as the browser draws it, still, as large as it is ever shown, drawn by the export and moved there by the
 * same keyframes. Its `look` says what draws it besides its file and that part: its vision effects as computed, its
 * grade, and `drawnBy` (the clip's own say: its class, its LUTs, the rest of its look): layers of one file alike in
 * it can be one (nle.mjs sharedLayers).
 * @typedef {{ seek: (t: number) => Promise<unknown>, capture: () => Promise<Buffer>, page: import('playwright-core').Page }} ProbeFilm
 * @typedef {{ id: string, kind: 'video' | 'still', at: number, length: number, seconds: number[], fade: [number, number] | null,
 *   stage: { w: number, h: number }, file: { w: number, h: number }, drawnBy?: string, allowRectangle?: boolean }} MotionAsk
 * @param {ProbeFilm} film @param {MotionAsk} clip
 * @returns {Promise<import('./nle.mjs').DraftMotion | { reason: string }>}
 */
export async function draftPictureMotion(film, clip) {
  /* Skip decoding, seeking and sampling a clip whose look already requires rendering. */
  const look = await film.page.evaluate(pictureLookPage, clip.id) ?? { filter: 'none', clipPath: 'none', maskImage: 'none' };
  const opacity = filterOpacity(look.filter);
  if (opacity === null) return { reason: 'a filter' };
  if (look.maskImage !== 'none') return { reason: 'a mask' };
  const rectangle = clip.allowRectangle && clip.kind === 'video' ? insetRectangle(look.clipPath) : undefined;
  if (look.clipPath !== 'none' && !rectangle) return { reason: 'a clip path' };
  /* the clip alone while it is read and compared: what is under or over it is no part of it */
  await film.page.evaluate(isolatePage, { shown: clip.id, settle: false });
  const others = () => film.page.evaluate(isolatePage, { shown: null, restore: true, settle: false });
  /* a page that is gone can't show them: what ended the reading is what is said */
  const motion = await motionOf(film, clip, { look, opacity, rectangle }).catch(async (error) => { await others().catch(() => {}); throw error; });
  await others();
  return motion;
}

/** draftPictureMotion, every other clip hidden. @param {ProbeFilm} film @param {MotionAsk} clip
 * @param {{ look: PictureLook, opacity: number, rectangle?: import('./nle.mjs').DraftMotion['rectangle'] }} style
 * @returns {Promise<import('./nle.mjs').DraftMotion | { reason: string }>} */
async function motionOf(film, { id, kind, at, length, seconds, fade, stage, file, drawnBy }, { look, opacity, rectangle }) {
  await film.seek(at + length / 2);
  const sample = await film.page.evaluate(samplePicturePage, { id, times: seconds, vision: Object.values(VISION_PROPERTIES), look, opacity });
  if ('reason' in sample) return sample;
  const motion = pictureMotion(sample, stage, { seconds, length, fade });
  if ('reason' in motion) return motion;
  const drawn = sample.graded || hasVideoEffects(videoEffects((/** @type {string} */ k) => sample.vision[k])) || motion.cut;
  if (drawn && kind !== 'video') return { reason: 'a still cut by its box where the cut shows' };
  /* the part of the file that shows as a layer of its own: as large as it is ever shown, the file's own size at most,
     no side over LAYER_SIDE, and even, as video wants */
  const layerOf = () => {
    const largest = Math.max(...motion.affines.map(([a, b]) => Math.hypot(a, b)));
    const k = Math.min(1, largest, LAYER_SIDE / Math.max(motion.source.w, motion.source.h));
    const even = (/** @type {number} */ n) => Math.max(2, Math.round(n / 2) * 2);
    const w = even(motion.source.w * k), h = even(motion.source.h * k);
    const look = JSON.stringify([sample.vision, sample.graded, drawnBy ?? null]);
    return { layer: /** @type {import('./nle.mjs').DraftLayer} */ ({ rect: motion.source, w, h, motion, look }), scale: (w / motion.source.w + h / motion.source.h) / 2 };
  };
  /* else the file itself: its px per px of the picture the browser decodes, where it is the shape the browser shows;
     footage that is not: a layer too */
  let { layer, scale } = drawn ? layerOf() : { layer: undefined, scale: file.w / sample.nw };
  if (!layer && !(scale > 0 && Math.abs(file.h / sample.nh - scale) <= scale * 1e-3)) {
    if (kind !== 'video') return { reason: 'its file is not the shape the browser shows' };
    ({ layer, scale } = layerOf());
  }
  /* A rendered layer already carries CSS filters and clipping. Never apply them again in the editor. */
  if (layer && look.filter !== 'none') return { reason: 'a filter' };
  if (rectangle && (layer || file.w * sample.nh !== file.h * sample.nw || !maskFits(sample, motion))) return { reason: 'a clip path' };
  const editor = editorMotion(motion, stage, { rect: motion.source, scale });
  /* Compare the masked original file with the browser's frame over the entire picture, including the clear margins. */
  const source = rectangle ? { x: rectangle.left * sample.nw, y: rectangle.top * sample.nh,
    w: (rectangle.right - rectangle.left) * sample.nw, h: (rectangle.bottom - rectangle.top) * sample.nh } : motion.source;
  if (!warm.has(film)) { await film.capture(); warm.add(film); }
  /* where the probe is: a frame there is not sought again (a video sought where it is presents no new frame, and the
     host waits a second for one) */
  let here = at + length / 2;
  for (const i of checkFrames(motion)) {
    if (Math.abs(at + seconds[i] - here) > 1e-6) await film.seek(here = at + seconds[i]);
    await film.page.evaluate(isolatePage, { shown: id });
    const shot = await film.capture();
    const placed = await film.page.evaluate(placeMotionPage, { id, source, transform: within(sample.parent, motion.affines[i]), alpha: motion.alphas[i] });
    const model = placed ? await film.capture() : null;
    await film.page.evaluate(placeMotionPage, { id, restore: true });
    const [a, b, c, d, e, f] = motion.affines[i], { x, y, w, h } = motion.source;
    const corners = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([u, v]) => [a * u + c * v + e, b * u + d * v + f]);
    const left = Math.min(...corners.map((p) => p[0])), top = Math.min(...corners.map((p) => p[1]));
    const region = { x: left, y: top, w: Math.max(...corners.map((p) => p[0])) - left, h: Math.max(...corners.map((p) => p[1])) - top };
    const far = model ? await film.page.evaluate(picturesApartPage, { shot: shot.toString('base64'), model: model.toString('base64'), region, stage }) : null;
    if (!alikePicture(far)) return { reason: `not the browser's picture (${far ? `${far.mean.toFixed(2)} apart, a block ${far.most.toFixed(1)}` : 'could not compare'})` };
  }
  return layer ? { ...editor, layer } : rectangle ? { ...editor, rectangle } : editor;
}

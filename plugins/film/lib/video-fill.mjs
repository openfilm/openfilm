// @ts-check
/**
 * A clip's backdrop across the stage (SPEC.md `--of-fill`): its own picture blurred, or a color. For a plain picture,
 * cut its rectangle out of the
 * backdrop. For a transformed or masked one, let the browser composite both as one layer so its
 * actual silhouette, including soft edges, is respected at every point of a fade.
 */
import { stageFill } from './film-doc.mjs';
import { asLight } from './video-effects.mjs';
import { lutPicture } from './video-lut.mjs';

/** The canvas is drawn at this part of the stage: a picture blurred needs no more, and a 4K film stays light. */
const SCALE = 0.25;
/** How far the blur reaches at its middle strength (50), as a part of the filled surface's long side. */
export const FILL_REACH = 0.05;
const STAGE_FILL_INHERIT = ['opacity', 'mix-blend-mode', 'filter', 'z-index'];

/** @type {WeakMap<object, HTMLCanvasElement>} each clip's canvas */
const canvases = new WeakMap();
/** @type {WeakSet<HTMLImageElement>} stills waited for, drawn again as they load */
const loading = new WeakSet();
/** @type {HTMLCanvasElement | undefined} where a picture is blurred, past each side of a clip's canvas (see drawFill) */
let blurring;

/** What `--of-fill` says (stageFill); a word that is no color here is nothing. @param {string} said */
export function fillOf(said) {
  const fill = stageFill(said);
  return fill && 'color' in fill && !CSS.supports('color', fill.color) ? null : fill;
}
/** What clip `c` fills the stage behind it with; null: nothing. @param {{ el: Element }} c */
export const clipFill = (c) => (c.el ? fillOf(getComputedStyle(c.el).getPropertyValue('--of-fill')) : null);
/** Whether clip `c` fills the stage behind it. @param {{ el: Element }} c */
export const fills = (c) => clipFill(c) != null;

/** A picture's own size: a video's frame, a still's pixels; null before it has one. @param {Element} el */
function own(el) {
  if (el instanceof HTMLVideoElement) return el.readyState >= 2 && el.videoWidth ? { w: el.videoWidth, h: el.videoHeight } : null;
  if (el instanceof HTMLImageElement) return el.complete && el.naturalWidth ? { w: el.naturalWidth, h: el.naturalHeight } : null;
  return null;
}

/** Where the free room is spent on one side, as `object-position` says (`50%` the middle, `12px`, `left`…). @param {string} at @param {number} room */
function along(at, room) {
  const named = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };
  if (at in named) return room * named[/** @type {keyof typeof named} */ (at)];
  const n = parseFloat(at);
  if (!Number.isFinite(n)) return room / 2;
  return at.endsWith('%') ? room * n / 100 : n;
}

/**
 * Where a picture `pic` sits in a box `bw` × `bh` laid out as `fit` at `position`, and whether it leaves bars: null for
 * a fit that leaves none to fill (cover, fill) or a picture that fills the box.
 * @param {{ w: number, h: number }} pic @param {number} bw @param {number} bh @param {string} fit @param {string} position
 */
export function fillBars(pic, bw, bh, fit, position) {
  const box = pictureInBox(pic, bw, bh, fit, position);
  return box.w >= bw - 0.5 && box.h >= bh - 0.5 ? null : box;
}

/**
 * Where a picture `pic` lands inside a box `bw` × `bh` laid out as `fit` at `position`.
 * @param {{ w: number, h: number }} pic @param {number} bw @param {number} bh @param {string} fit @param {string} position
 */
export function pictureInBox(pic, bw, bh, fit, position) {
  if (fit !== 'contain' && fit !== 'scale-down') return { x: 0, y: 0, w: bw, h: bh };
  let k = Math.min(bw / pic.w, bh / pic.h);
  if (fit === 'scale-down') k = Math.min(1, k);
  const w = pic.w * k, h = pic.h * k;
  const [px = '50%', py = '50%'] = position.trim().split(/\s+/);
  return { x: along(px, bw - w), y: along(py, bh - h), w, h };
}

/**
 * Whether the clip is plain and axis-aligned so its own rectangle can be cut out of the blur behind it cleanly.
 * @param {{ r?: number }} placed @param {CSSStyleDeclaration} css
 */
function plainAlignedRect(placed, css) {
  // The camera applies --fx-z, --fx-rx and --fx-ry through transform, separately from CSS rotate.
  if (placed.r || css.transform.startsWith('matrix3d(')) return false;
  if (css.translate !== 'none' || css.rotate !== 'none' || css.scale !== 'none') return false;
  if (css.clipPath !== 'none' || css.maskImage !== 'none') return false;
  const radius = parseFloat(css.borderTopLeftRadius) || parseFloat(css.borderTopRightRadius)
    || parseFloat(css.borderBottomLeftRadius) || parseFloat(css.borderBottomRightRadius);
  return !(radius > 0);
}

/** @typedef {{ el: HTMLElement, node?: HTMLElement, shown?: boolean, lighter?: string }} Clip */
/** @type {WeakMap<object, HTMLElement>} */
const groups = new WeakMap();
/** @type {HTMLStyleElement | undefined} */
let groupStyle;

/** Read the authored (possibly animated) look before the group takes over compositing.
 * @param {Clip} c */
export function fillLook(c) {
  const group = groups.get(c);
  group?.removeAttribute('data-film-fill-group');
  const css = getComputedStyle(c.el);
  const look = { opacity: css.opacity, blend: css.mixBlendMode };
  group?.setAttribute('data-film-fill-group', '');
  return look;
}

/** Move the existing video without restarting playback. @param {HTMLElement} parent @param {Element} child @param {Element | null} before */
function move(parent, child, before) {
  if ('moveBefore' in parent && typeof parent.moveBefore === 'function' && child.isConnected && parent.isConnected) parent.moveBefore(child, before);
  else parent.insertBefore(child, before);
}

/** @param {Clip} c @param {HTMLCanvasElement} canvas @param {boolean} plain */
function composite(c, canvas, plain) {
  let group = groups.get(c);
  const { opacity, blend } = fillLook(c);
  if (!group && (plain || (opacity === '1' && blend === 'normal'))) return;
  if (!group) {
    // Native composition can only reproduce simple CSS selectors. Keep
    // this child rule out of films that do not need a blur group.
    groupStyle ??= document.head.appendChild(Object.assign(document.createElement('style'), {
      textContent: '[data-film-fill-group] > * { --film-fill-opacity: 1; opacity: 1 !important; mix-blend-mode: normal !important; }',
    }));
    group = document.createElement('div');
    group.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    const surface = c.el.nextElementSibling;
    canvas.before(group);
    group.append(canvas);
    move(group, c.el, null);
    if (surface?.matches('canvas[data-film-vision],canvas[data-film-lut]')) move(group, surface, null);
    groups.set(c, group);
    c.node = group;
    group.setAttribute('data-film-fill-group', '');
  }
  // The group spans the same viewport as the stage. Keep its camera when a clip turns in 3D.
  group.style.perspective = getComputedStyle(document.body).perspective;
  group.style.zIndex = canvas.style.zIndex;
  group.style.opacity = opacity;
  group.style.mixBlendMode = blend;
}

/** @param {object} c */
function ungroup(c) {
  const group = groups.get(c);
  if (!group) return;
  const parent = group.parentElement;
  if (parent) while (group.firstElementChild) move(parent, group.firstElementChild, group);
  const clip = /** @type {Clip} */ (c);
  clip.node = clip.el;
  group.remove();
  groups.delete(c);
}

/**
 * Position the stage-filling canvas right before `c.el`, covering the full stage (`sw` × `sh`) and inheriting
 * the clip's compositing look (opacity, blend mode, filter, z-index, visibility) without its box transform or crop.
 * A color (`flat`) is as it was picked, whatever filter the picture has.
 * @param {Clip} c @param {HTMLCanvasElement} canvas @param {number} sw @param {number} sh @param {boolean} flat
 */
function placeStageFill(c, canvas, sw, sh, flat) {
  const css = getComputedStyle(c.el);
  const fixed = {
    position: 'absolute', left: '0px', top: '0px', right: 'auto', bottom: 'auto', margin: '0px',
    width: `${sw}px`, height: `${sh}px`, transform: 'none', translate: 'none', rotate: 'none', scale: 'none',
    'object-fit': 'fill',
  };
  for (const [key, value] of Object.entries(fixed)) {
    if (canvas.style.getPropertyValue(key) !== value) canvas.style.setProperty(key, value);
  }
  for (const key of STAGE_FILL_INHERIT) {
    let value = css.getPropertyValue(key);
    /* a finish (finish.mjs) is the picture's own, laid out on it, not on what is behind it */
    if (key === 'filter') value = flat ? 'none' : asLight(c, value.replace(/url\("?#of-finish-\d+"?\)\s*/g, '').trim() || 'none');
    if (canvas.style.getPropertyValue(key) !== value) canvas.style.setProperty(key, value);
  }
  canvas.style.visibility = c.el.style.visibility === 'visible' ? 'visible' : 'hidden';
  if (canvas.nextElementSibling !== c.el) c.el.before(canvas);
}

/**
 * What is painted across the stage behind a picture `pic`, before any of it is: a canvas `w` × `h`, blurred so far
 * (`reach`, in its pixels) or in a color, and the picture's own place on it, left clear (two corners) when that is
 * plain and axis-aligned. Null for a picture that hides all of it.
 * @param {{ blur: number } | { color: string }} fill @param {{ w: number, h: number }} pic
 * @param {{ x: number, y: number, w: number, h: number, r?: number }} placed @param {CSSStyleDeclaration} css The clip's.
 * @param {{ w: number, h: number }} stage
 */
export function fillPlan(fill, pic, placed, css, { w: sw, h: sh }) {
  const inner = pictureInBox(pic, placed.w, placed.h, css.objectFit, css.objectPosition);
  const x = placed.x + inner.x, y = placed.y + inner.y, plain = plainAlignedRect(placed, css);
  if (plain && x <= 0.5 && y <= 0.5 && x + inner.w >= sw - 0.5 && y + inner.h >= sh - 0.5) return null;
  const w = Math.max(1, Math.round(sw * SCALE)), h = Math.max(1, Math.round(sh * SCALE));
  const clear = [Math.max(0, Math.ceil(x * SCALE)), Math.max(0, Math.ceil(y * SCALE)),
    Math.min(w, Math.floor((x + inner.w) * SCALE)), Math.min(h, Math.floor((y + inner.h) * SCALE))];
  return { w, h, plain, clear: plain && clear[2] > clear[0] && clear[3] > clear[1] ? clear : null,
    ...('color' in fill ? { color: fill.color } : { reach: Math.max(sw, sh) * FILL_REACH * SCALE * fill.blur / 50 }) };
}

/** What clip `c` has behind it as its CSS is now, for who composes the film without this page (metal-layers.mjs): its plan,
 * a color as a canvas writes it. @param {{ el: Element, nw: number, nh: number, placed: { x: number, y: number, w: number, h: number, r?: number } }} c
 * @param {{ w: number, h: number }} stage */
export function fillNow(c, stage) {
  const fill = clipFill(c), plan = fill && fillPlan(fill, { w: c.nw, h: c.nh }, c.placed, getComputedStyle(c.el), stage);
  if (!plan || !('color' in plan)) return plan;
  const g = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
  g.fillStyle = plan.color;
  return { ...plan, color: String(g.fillStyle) };
}

/**
 * Clip `c`'s exposed background filled with its own picture blurred, or a color, on a canvas under it. The
 * fill covers the whole stage (`stage.w` × `stage.h`) so a clip in a smaller or aspect-matched box still fills the
 * stage behind it without manually stretching the clip box.
 * @param {{ el: HTMLVideoElement | HTMLImageElement, id: string, shown?: boolean, placed?: { x: number, y: number, w: number, h: number, r?: number } }} c
 * @param {{ w: number, h: number }} stage
 */
export function drawFill(c, stage) {
  const fill = clipFill(c);
  if (!fill) { clearFill(c); return; }
  const el = c.el;
  const pic = own(el);
  if (!pic && el instanceof HTMLImageElement && !loading.has(el)) {
    loading.add(el);
    el.addEventListener('load', () => { loading.delete(el); if (c.shown) drawFill(c, stage); }, { once: true });
  }
  const bw = el.offsetWidth, bh = el.offsetHeight;
  const { w: sw, h: sh } = stage;
  if (!pic || sw <= 0 || sh <= 0 || bw <= 0 || bh <= 0) { hideFill(c); return; }
  const plan = fillPlan(fill, pic, c.placed ?? { x: 0, y: 0, w: bw, h: bh, r: 0 }, getComputedStyle(el), stage);
  if (!plan) { clearFill(c); return; }
  const { w, h, clear, plain } = plan;
  let canvas = canvases.get(c);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.setAttribute('data-film-fill', c.id);
    canvas.style.pointerEvents = 'none';
    canvases.set(c, canvas);
  }
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  g.clearRect(0, 0, w, h);
  if ('color' in plan) {
    g.fillStyle = plan.color;
    g.fillRect(0, 0, w, h);
  } else {
    const { reach } = plan;
    /* blurred on a canvas larger by three times the blur's reach each side, covered by the picture: a blur fades to
       clear at its canvas's edges, there, and the middle copied is whole to the stage's edges */
    const pad = Math.ceil(3 * reach), ow = w + 2 * pad, oh = h + 2 * pad;
    blurring ??= document.createElement('canvas');
    if (blurring.width !== ow || blurring.height !== oh) { blurring.width = ow; blurring.height = oh; }
    const b = /** @type {CanvasRenderingContext2D} */ (blurring.getContext('2d'));
    const cover = Math.max(ow / pic.w, oh / pic.h);
    const dw = pic.w * cover, dh = pic.h * cover;
    b.clearRect(0, 0, ow, oh);
    b.filter = reach > 0 ? `blur(${reach}px)` : 'none';
    /* as it is graded, where that is drawn in the page */
    b.drawImage(lutPicture(c) ?? el, (ow - dw) / 2, (oh - dh) / 2, dw, dh);
    b.filter = 'none';
    g.drawImage(blurring, -pad, -pad);
  }
  /* the clip's picture there alone */
  if (clear) g.clearRect(clear[0], clear[1], clear[2] - clear[0], clear[3] - clear[1]);
  placeStageFill(c, canvas, sw, sh, 'color' in fill);
  composite(c, canvas, plain);
}

/** Clip `c` off screen: its canvas hidden. @param {object} c */
export function hideFill(c) {
  const canvas = canvases.get(c);
  if (canvas) canvas.style.visibility = 'hidden';
}

/** Whether clip `c` shows a canvas of its bars now. @param {object} c */
export function fillShown(c) {
  return canvases.get(c)?.style.visibility === 'visible';
}

/** Clip `c` no longer filled (its fill taken off, or the clip gone): its canvas gone. @param {object} c */
export function clearFill(c) {
  canvases.get(c)?.remove();
  canvases.delete(c);
  ungroup(c);
}

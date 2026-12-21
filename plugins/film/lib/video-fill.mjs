// @ts-check
/**
 * A clip whose bars are filled with its own picture blurred (`--of-fill: blur`, SPEC.md; #674, as CapCut's 背景模糊):
 * the clip is drawn contained in its box as ever, and a canvas just before it in its track, in the same box with the
 * same look (followVideo, filling the box), paints the same picture scaled to cover the box and blurred, in the bars
 * alone. The picture itself stays the clip's own (not under it twice, so a fade or a blend of the clip is one of the two
 * together), and an export draws it as the preview does: the faster ways of exporting leave a clip with an `--of-`
 * property to the page (compose.mjs, direct.mjs, metal-layers.mjs).
 */
import { followVideo } from './video-effects.mjs';

/** The canvas is drawn at this part of the stage: a picture blurred needs no more, and a 4K film stays light. */
const SCALE = 0.25;
/** How far the blur reaches, as a part of the filled surface's long side. */
export const FILL_REACH = 0.05;
const STAGE_FILL_INHERIT = ['opacity', 'mix-blend-mode', 'filter', 'z-index', 'backface-visibility'];

/** @type {WeakMap<object, HTMLCanvasElement>} each clip's canvas */
const canvases = new WeakMap();
/** @type {WeakSet<HTMLImageElement>} stills waited for, drawn again as they load */
const loading = new WeakSet();
/** @type {HTMLCanvasElement | undefined} where a picture is blurred, past each side of a clip's canvas (see drawFill) */
let blurring;

/** Whether clip `c` fills its bars with its picture blurred (`--of-fill: blur`). @param {{ el: Element }} c */
export function fillsBlurred(c) {
  return Boolean(c.el) && getComputedStyle(c.el).getPropertyValue('--of-fill').trim() === 'blur';
}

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
  if (fit !== 'contain' && fit !== 'scale-down') return null;
  let k = Math.min(bw / pic.w, bh / pic.h);
  if (fit === 'scale-down') k = Math.min(1, k);
  const w = pic.w * k, h = pic.h * k;
  if (w >= bw - 0.5 && h >= bh - 0.5) return null;
  const [px = '50%', py = '50%'] = position.trim().split(/\s+/);
  return { x: along(px, bw - w), y: along(py, bh - h), w, h };
}

/**
 * Where a picture `pic` lands inside a box `bw` × `bh` laid out as `fit` at `position`.
 * @param {{ w: number, h: number }} pic @param {number} bw @param {number} bh @param {string} fit @param {string} position
 */
function pictureInBox(pic, bw, bh, fit, position) {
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
  if (Math.abs(placed.r ?? 0) >= 0.01) return false;
  if (css.translate !== 'none' || css.rotate !== 'none' || css.scale !== 'none') return false;
  if (css.clipPath !== 'none' || css.maskImage !== 'none') return false;
  const radius = parseFloat(css.borderTopLeftRadius) || parseFloat(css.borderTopRightRadius)
    || parseFloat(css.borderBottomLeftRadius) || parseFloat(css.borderBottomRightRadius);
  return !(radius > 0);
}

/**
 * Position the blurred stage-filling canvas right before `c.el`, covering the full stage (`sw` × `sh`) and inheriting
 * the clip's compositing look (opacity, blend mode, filter, z-index, visibility) without its box transform or crop.
 * @param {{ el: HTMLElement, shown?: boolean }} c @param {HTMLCanvasElement} canvas @param {number} sw @param {number} sh
 */
function placeStageFill(c, canvas, sw, sh) {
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
    const value = css.getPropertyValue(key);
    if (canvas.style.getPropertyValue(key) !== value) canvas.style.setProperty(key, value);
  }
  canvas.style.visibility = c.shown && c.el.style.visibility === 'visible' ? 'visible' : 'hidden';
  if (canvas.nextElementSibling !== c.el) c.el.before(canvas);
}

/**
 * Clip `c`'s exposed background filled with its own picture blurred, on a canvas under it. When `stage` is given, the
 * fill covers the whole stage (`stage.w` × `stage.h`) so a clip in a smaller or aspect-matched box still fills the
 * stage behind it without manually stretching the clip box.
 * @param {{ el: HTMLVideoElement | HTMLImageElement, id: string, shown?: boolean, placed?: { x: number, y: number, w: number, h: number, r?: number } }} c
 * @param {{ w: number, h: number }} [stage]
 */
export function drawFill(c, stage) {
  if (!fillsBlurred(c)) { clearFill(c); return; }
  const el = c.el;
  const pic = own(el);
  if (!pic && el instanceof HTMLImageElement && !loading.has(el)) {
    loading.add(el);
    el.addEventListener('load', () => { loading.delete(el); if (c.shown) drawFill(c, stage); }, { once: true });
  }
  const bw = el.offsetWidth, bh = el.offsetHeight;
  const sw = stage && stage.w > 0 ? stage.w : bw;
  const sh = stage && stage.h > 0 ? stage.h : bh;
  if (!pic || sw <= 0 || sh <= 0 || bw <= 0 || bh <= 0) { hideFill(c); return; }
  const css = getComputedStyle(el);
  const placed = c.placed ?? { x: 0, y: 0, w: bw, h: bh, r: 0 };
  const inner = pictureInBox(pic, placed.w, placed.h, css.objectFit, css.objectPosition);
  const picRect = { x: placed.x + inner.x, y: placed.y + inner.y, w: inner.w, h: inner.h };
  const plain = plainAlignedRect(placed, css);
  const coversStage = plain
    && picRect.x <= 0.5 && picRect.y <= 0.5
    && picRect.x + picRect.w >= sw - 0.5 && picRect.y + picRect.h >= sh - 0.5;
  if (coversStage) { hideFill(c); return; }
  let canvas = canvases.get(c);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.setAttribute('data-film-fill', c.id);
    canvas.style.pointerEvents = 'none';
    canvases.set(c, canvas);
  }
  const w = Math.max(1, Math.round(sw * SCALE)), h = Math.max(1, Math.round(sh * SCALE));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const reach = Math.max(sw, sh) * FILL_REACH * SCALE;
  /* blurred on a canvas larger by three times the blur's reach each side, covered by the picture: a blur fades to
     clear at its canvas's edges, there, and the middle copied is whole to the stage's edges */
  const pad = Math.ceil(3 * reach), ow = w + 2 * pad, oh = h + 2 * pad;
  blurring ??= document.createElement('canvas');
  if (blurring.width !== ow || blurring.height !== oh) { blurring.width = ow; blurring.height = oh; }
  const b = /** @type {CanvasRenderingContext2D} */ (blurring.getContext('2d'));
  const cover = Math.max(ow / pic.w, oh / pic.h);
  const dw = pic.w * cover, dh = pic.h * cover;
  b.clearRect(0, 0, ow, oh);
  b.filter = `blur(${reach}px)`;
  b.drawImage(el, (ow - dw) / 2, (oh - dh) / 2, dw, dh);
  b.filter = 'none';
  g.clearRect(0, 0, w, h);
  g.drawImage(blurring, -pad, -pad);
  /* the picture's own place left clear (when plain and axis-aligned): the clip's picture there alone */
  if (plain) {
    const x0 = Math.max(0, Math.ceil(picRect.x * SCALE)), y0 = Math.max(0, Math.ceil(picRect.y * SCALE));
    const x1 = Math.min(w, Math.floor((picRect.x + picRect.w) * SCALE)), y1 = Math.min(h, Math.floor((picRect.y + picRect.h) * SCALE));
    if (x1 > x0 && y1 > y0) g.clearRect(x0, y0, x1 - x0, y1 - y0);
  }
  if (stage && stage.w > 0 && stage.h > 0) placeStageFill(c, canvas, sw, sh);
  else followVideo(c, canvas, { before: true, fill: true });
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
}

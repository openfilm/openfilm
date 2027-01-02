// @ts-check
/**
 * A picture's finish (SPEC.md §1): sharper (`--of-sharpen`), crisper or softer in its larger shapes (`--of-clarity`),
 * grainy (`--of-grain`), and darker or lighter toward its corners (`--of-vignette`). One SVG filter a clip, after its
 * grade and before its own CSS filter, drawn by the browser: a preview and an export show the same.
 *
 * Sizes go by the stage's long side, so a film made at twice the size looks the same. The grain's pattern goes by the
 * film's time, 24 patterns a second: the same moment always has the same grain.
 *
 * Each layer of a clip's color has a finish of its own (`--of-sharpen-2`…), one after another in the order of the layers.
 * That of a layer that works in a part of the picture alone (layer-place.mjs) is a filter of its own, drawn with the
 * layer (video-lut.mjs), before the others'.
 */
import { FINISH, inLayer } from './film-doc.mjs';
import { pictureInBox } from './video-fill.mjs';
import { localSteps, readLocalColor } from './local-color.mjs';

/** @typedef {{ sharpen: number, clarity: number, grain: number, vignette: number }} Finish */
/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */
/** @typedef {{ el: HTMLElement, id: string, kind: string, css?: string, moves?: boolean, w: number, h: number, nw: number, nh: number, placed?: { w: number, h: number }, finishes?: readonly number[] }} Clip `finishes`: the layers of its color whose finish is one filter on it, in their order (left out: the first) */

const NAMES = /** @type {(keyof Finish)[]} */ (Object.keys(FINISH));
/** What names a finish, in a style, the film's rules or its keyframes. */
export const FINISHED = /--of-(?:sharpen|clarity|grain|vignette|local)\b/;

/** The stage's long side the sizes below are for. */
const LONG = 1920;
/**
 * How far sharpening and clarity look (px); at its most, how much each adds of what a point differs from around it
 * (`gain`), and how far that goes (`limit`, a part of white): a texture comes out, a strong edge gets no bright rim.
 * `spread`: how finely the difference is kept between the filter's steps. Below 0 clarity takes the difference away.
 */
const SHARPEN = { reach: 1.4, gain: 2.6, limit: 0.16, spread: 1.5 };
const CLARITY = { reach: 14, gain: 1.25, limit: 0.075, spread: 2 }, SOFT = { reach: 14, gain: -0.8, limit: 0.22, spread: 2 };
/** The grain: its waves a px, patterns a second, and how far it is stretched about grey at its most. */
const GRAIN = { waves: 0.72, rate: 24, most: 2.2 };
/** How much of the corners a vignette covers at its most, dark or light, and where between the middle and a corner it starts. */
const VIGNETTE = { dark: 0.92, light: 0.75, from: 0.28 };

/** @type {WeakMap<object, { id: string, svg: SVGSVGElement, key: string, noise: Element[], seed: number, read: string, value: Finish[] }>} */
const states = new WeakMap();
let made = 0;

const num = (/** @type {number} */ x) => String(Math.round(x * 1e4) / 1e4);

/** The finish a clip's look says now, of one of its color's layers; null when it has none. @param {CSSStyleDeclaration} css @param {number} [layer] @returns {Finish | null} */
export function finishOf(css, layer = 1) {
  const out = /** @type {Finish} */ ({});
  let any = false;
  for (const name of NAMES) {
    const { min, max } = FINISH[name];
    const v = Number(css.getPropertyValue(`--of-${inLayer(name, layer)}`));
    out[name] = Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v)) * 1000) / 1000 : 0;
    if (out[name]) any = true;
  }
  return any ? out : null;
}

/** The part of a `w` × `h` box a crop (`clip-path: inset()`, as computed) leaves. @param {string} clipPath @param {number} w @param {number} h @returns {Rect} */
function cropped(clipPath, w, h) {
  const said = /^inset\(([^()]*?)(?:\s+round\b[^()]*)?\)$/.exec(clipPath)?.[1]?.trim().split(/\s+/);
  if (!said?.length) return { x: 0, y: 0, w, h };
  const [top, right = top, bottom = top, left = right] = said;
  const px = (/** @type {string} */ v, /** @type {number} */ of) => { const n = parseFloat(v); return Number.isFinite(n) ? (v.endsWith('%') ? of * n / 100 : n) : 0; };
  const x = px(left, w), y = px(top, h);
  return { x, y, w: Math.max(0, w - x - px(right, w)), h: Math.max(0, h - y - px(bottom, h)) };
}

/** Where a clip's picture shows in its own box, its bars and what is cropped away left out. @param {Clip} c @param {CSSStyleDeclaration} css @returns {Rect} */
function pictureRect(c, css) {
  const pic = c.kind === 'page' || !(c.nw > 0 && c.nh > 0) ? { x: 0, y: 0, w: c.w, h: c.h }
    : pictureInBox({ w: c.nw, h: c.nh }, c.w, c.h, css.objectFit, css.objectPosition);
  const crop = cropped(css.clipPath, c.w, c.h);
  const x = Math.max(pic.x, crop.x), y = Math.max(pic.y, crop.y);
  return { x, y, w: Math.max(1, Math.min(pic.x + pic.w, crop.x + crop.w) - x), h: Math.max(1, Math.min(pic.y + pic.h, crop.y + crop.h) - y) };
}

let cornerPicture = '';
/**
 * The vignette's shape, a picture see-through in the middle and whole in its corners. A picture of its own, in the
 * filter's own text: a filter on a video does not draw an element of the page it refers to, and this one is there at once.
 */
function corners() {
  if (cornerPicture) return cornerPicture;
  const n = 256, canvas = Object.assign(document.createElement('canvas'), { width: n, height: n });
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const picture = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.hypot((x + 0.5) / n - 0.5, (y + 0.5) / n - 0.5) / Math.SQRT1_2;
    const k = Math.min(1, Math.max(0, (r - VIGNETTE.from) / (1 - VIGNETTE.from)));
    picture.data[(y * n + x) * 4 + 3] = Math.round(255 * k * k * (3 - 2 * k));
  }
  g.putImageData(picture, 0, 0);
  return (cornerPicture = canvas.toDataURL('image/png'));
}

/** The filter that draws `all`, one after another. `u`: a px of LONG in the clip's own px. @param {string} id @param {Finish | readonly Finish[]} all @param {number} u @param {Rect} rect @param {number} seed @param {string} [selection] */
export function finishMarkup(id, all, u, rect, seed, selection = '') {
  /** @type {string[]} */
  const steps = [];
  if (selection) steps.push(selection);
  let from = selection ? 'local' : 'SourceGraphic';
  let n = 0;
  const mix = (/** @type {string} */ a, /** @type {string} */ b, /** @type {number[]} */ [k2, k3, k4]) => {
    const out = `m${n++}`;
    steps.push(`<feComposite in="${a}" in2="${b}" operator="arithmetic" k1="0" k2="${num(k2)}" k3="${num(k3)}" k4="${num(k4)}" result="${out}"/>`);
    return out;
  };
  /* a step's picture made whole (every pixel opaque, in the color of what shows there; `not`, its negative) so that
     adding and taking away works on colors alone; the picture's own edge is put back after */
  const opaque = (/** @type {string} */ from, not = false) => {
    const out = `o${n++}`, [k, o] = not ? [-1, 1] : [1, 0];
    steps.push(`<feColorMatrix in="${from}" result="${out}" values="${k} 0 0 0 ${o} 0 ${k} 0 0 ${o} 0 0 ${k} 0 ${o} 0 0 0 0 1"/>`);
    return out;
  };
  const within = (/** @type {string} */ from) => { const out = `w${n++}`; steps.push(`<feComposite in="${from}" in2="SourceAlpha" operator="in" result="${out}"/>`); return out; };
  /* how the picture differs from itself blurred over `reach` (about grey, `spread` times), bent so that it stops at the
     limit, and put on the picture */
  const detail = (/** @type {number} */ amount, /** @type {typeof SHARPEN} */ { reach, gain, limit, spread }) => {
    const blur = `b${n++}`, bent = `t${n++}`, most = limit * Math.sqrt(amount);
    steps.push(`<feGaussianBlur in="${from}" stdDeviation="${num(reach * u)}" result="${blur}"/>`);
    const around = opaque(blur, true), whole = opaque(from);
    const apart = mix(whole, around, [spread, spread, 0.5 - spread]);
    const table = Array.from({ length: 65 }, (_, i) => num(0.5 + Math.tanh((i / 64 - 0.5) / spread * gain * amount / most) / 2)).join(' ');
    steps.push(`<feComponentTransfer in="${apart}" result="${bent}">${['R', 'G', 'B'].map((ch) => `<feFunc${ch} type="table" tableValues="${table}"/>`).join('')}</feComponentTransfer>`);
    from = within(mix(whole, bent, [1, 2 * most, -most]));
  };
  for (const v of /** @type {readonly Finish[]} */ ([all].flat())) {
    if (v.clarity > 0) detail(v.clarity, CLARITY);
    if (v.clarity < 0) detail(-v.clarity, SOFT);
    if (v.sharpen) detail(v.sharpen, SHARPEN);
    if (v.vignette) {
      const dark = v.vignette > 0, most = Math.abs(v.vignette) * (dark ? VIGNETTE.dark : VIGNETTE.light), c = dark ? 0 : 1;
      const box = `x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.w)}" height="${num(rect.h)}"`;
      steps.push(`<feImage href="${corners()}" ${box} preserveAspectRatio="none" result="v${n}"/>`);
      steps.push(`<feColorMatrix in="v${n}" values="0 0 0 0 ${c} 0 0 0 0 ${c} 0 0 0 0 ${c} 0 0 0 ${num(most)} 0" result="vc${n}"/>`);
      steps.push(`<feComposite in="vc${n}" in2="SourceAlpha" operator="in" result="vi${n}"/><feComposite in="vi${n}" in2="${from}" operator="over" result="vo${n}"/>`);
      from = `vo${n++}`;
    }
    if (v.grain) {
      const k = v.grain * GRAIN.most, off = 0.5 - k / 2, row = `${num(k)} 0 0 0 ${num(off)}`;
      steps.push(`<feTurbulence type="fractalNoise" baseFrequency="${num(GRAIN.waves / u)}" numOctaves="2" seed="${seed}" data-grain="" result="n${n}"/>`);
      steps.push(`<feColorMatrix in="n${n}" values="${row} ${row} ${row} 0 0 0 0 1" result="g${n}"/>`);
      const g = `g${n++}`, whole = opaque(from), gb = `gb${n++}`;
      steps.push(`<feBlend in="${g}" in2="${whole}" mode="overlay" result="${gb}"/>`);
      from = within(gb);
    }
  }
  return `<filter id="${id}" x="0" y="0" width="1" height="1" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">${steps.join('')}</filter>`;
}

/**
 * Clip `c`'s finish as it is at `t`: its filter made, changed or taken off. Whether the clip's filters are other ones
 * now (finishFilter), for the caller to put on.
 * @param {Clip} c @param {{ w: number, h: number }} stage @param {number} t @param {boolean} [off] @param {number|null} [split]
 */
export function drawFinish(c, stage, t, off = false, split = null) {
  let state = states.get(c);
  const read = `${c.css ?? ''}\0${c.el.className}\0${c.finishes ?? ''}`;
  const css = getComputedStyle(c.el);
  const v = state && !c.moves && state.read === read ? state.value : (c.finishes ?? [1]).flatMap((n) => finishOf(css, n) ?? []);
  const keyColor = off ? null : readLocalColor(css.getPropertyValue('--of-local'));
  const active = keyColor && (keyColor.shift || keyColor.saturation || keyColor.lightness) ? keyColor : null;
  if (!v.length && !active) return clearFinish(c);
  const fresh = !state;
  if (!state) {
    state = { id: `of-finish-${++made}`, svg: aside(), key: '', noise: [], seed: -1, read, value: v };
    states.set(c, state);
  }
  state.read = read;
  state.value = v;
  const local = c.kind === 'page' && c.placed && c.placed.w > 0 ? c.nw / c.placed.w : 1;
  const u = Math.max(stage.w, stage.h) / LONG * local;
  const rect = v.some((f) => f.vignette) ? pictureRect(c, css) : { x: 0, y: 0, w: 1, h: 1 };
  const box = active && c.nw > 0 && c.nh > 0 ? pictureInBox({ w: c.nw, h: c.nh }, c.w, c.h, css.objectFit, css.objectPosition)
    : { x: 0, y: 0, w: c.w, h: c.h };
  const seed = v.some((f) => f.grain) ? seedAt(t) : 0;
  const key = JSON.stringify([v, num(u), rect, active, active && box, active && split]);
  if (state.key !== key) {
    state.key = key;
    state.svg.innerHTML = finishMarkup(state.id, v, u, rect, seed, active ? localSteps(active, box, split) : '');
    state.noise = [...state.svg.querySelectorAll('[data-grain]')];
  } else if (state.seed !== seed) for (const noise of state.noise) noise.setAttribute('seed', String(seed));
  state.seed = seed;
  return fresh;
}
const seedAt = (/** @type {number} */ t) => Math.floor(t * GRAIN.rate + 1e-4) % 9973;
/** An element that holds a filter, beside the film's body, which holds its tracks alone (metal-layers.mjs reads them). */
function aside() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position: absolute; width: 0; height: 0; overflow: hidden; pointer-events: none';
  document.documentElement.append(svg);
  return svg;
}

/** @type {WeakMap<object, Map<number, { id: string, svg: SVGSVGElement, key: string }>>} the filters of layers with a place, by their numbers */
const placed = new WeakMap();
/**
 * The finish of clip `c`'s layer `layer`, which has a place in its picture, as a filter to draw that picture through:
 * its name, and what it draws in a few words; null when the layer has none. `w`, `h`: the picture it is drawn on, `wide`
 * how wide that shows on the stage.
 * @param {Clip} c @param {number} layer @param {{ w: number, h: number }} stage @param {number} t @param {{ w: number, h: number, wide: number }} picture @returns {{ filter: string, key: string } | null}
 */
export function layerFinish(c, layer, stage, t, { w, h, wide }) {
  const v = finishOf(getComputedStyle(c.el), layer), its = placed.get(c) ?? new Map();
  let state = its.get(layer);
  if (!v) { state?.svg.remove(); its.delete(layer); return null; }
  const u = (Math.max(stage.w, stage.h) / LONG) * (w / Math.max(1, wide));
  const key = JSON.stringify([v, num(u), w, h, v.grain ? seedAt(t) : 0]);
  if (!state) { state = { id: `of-finish-${++made}`, svg: aside(), key: '' }; its.set(layer, state); placed.set(c, its); }
  if (state.key !== key) { state.key = key; state.svg.innerHTML = finishMarkup(state.id, v, u, { x: 0, y: 0, w, h }, v.grain ? seedAt(t) : 0); }
  return { filter: `url(#${state.id})`, key };
}

/** Clip `c`'s finish as a CSS filter; empty when it has none. @param {object} c */
export const finishFilter = (c) => { const state = states.get(c); return state ? `url(#${state.id})` : ''; };

/** Clip `c`'s finish taken off (it has none now, or it is gone). Whether it had one. @param {Partial<Clip>} c */
export function clearFinish(c) {
  if (!c.finishes?.length || !c.el?.isConnected) { for (const { svg } of placed.get(c)?.values() ?? []) svg.remove(); placed.delete(c); }
  const state = states.get(c);
  if (!state) return false;
  state.svg.remove();
  states.delete(c);
  return true;
}

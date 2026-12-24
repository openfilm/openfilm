// @ts-check
/**
 * A mask as plain CSS: `mask-image` layers any browser draws, nothing of our own, no new attribute.
 * What the inspector's Mask section and the mask's handles on the picture read and write, for a whole clip (its
 * `style`) and a layer inside a page (its override's `style`) alike, and what the page draws a mask that moves by
 * (mask-motion.mjs).
 *
 * Positions and sizes are % of the box (across and down). Feather and a rectangle's radius are % of the box's shorter
 * side: the same softness across and down, whatever the box's proportions. Below, "units" are px of the box scaled so
 * that its shorter side is 100 — the geometry gradients need (a gradient line's length depends on the proportions).
 *
 * How each shape is written:
 *
 *   linear   `linear-gradient(<rotate>deg, #000 a%, transparent b%)`: the line through (x, y) turned `rotate`, the
 *            picture showing on the side the gradient starts (below it, unturned); a → b is the feather across it.
 *   mirror   `linear-gradient(<rotate>deg, transparent a%, #000 b%, #000 c%, transparent d%)`: a band `h` wide.
 *   ellipse  `radial-gradient(ellipse <w/2>% <h/2>% at x% y%, #000 i%, transparent o%)`: i → o is the feather about
 *            its edge (100%). A radial gradient cannot be turned, so a turned ellipse is written as the SVG below.
 *   rect     two bands as mirror's, across (`rotate + 90deg`) and down (`rotate + 180deg`), intersected
 *            (`mask-composite: intersect`): turned by their angles, feathered by their stops. Gradients cannot round
 *            a corner, so a rect with a radius is written as the SVG below.
 *   star, heart, pen, a rect with a radius, an ellipse that is turned
 *            `url("data:image/svg+xml,…")`: an inline SVG of the shape over the box (viewBox in the box's proportions,
 *            preserveAspectRatio='none' to fill it, so turning does not skew), placed by its `transform`. Its feather
 *            is an feGaussianBlur. `pen` is a shape drawn by hand: one closed path of points (mask-path.mjs), the
 *            numbers in its `d` from −1 to 1 across and down the shape's own size, as the star's and the heart's are.
 *
 * Invert: the gradients swap black and transparent. The rect's two bands and an SVG cannot (the outside of two bands
 * is not two outsides): a full `linear-gradient(#000, #000)` layer goes above them with `mask-composite: exclude` —
 * whole XOR shape is the outside of the shape.
 *
 * Not `clip-path`: a crop is the clip's `clip-path: inset()` (clip-look), and a box has one clip-path. Crop and mask
 * stack instead: the crop cuts the box, the mask is drawn in the whole (uncropped) box, both hide.
 *
 * With faded edges (Effects, also `mask-image`: fadeCss below) the fade's gradients come first and the mask's
 * layers after, every layer intersecting the ones below it (mask layers composite from the bottom up), so each hides
 * what it hides. `mask-composite` is then one `intersect`, or a list when an inverted shape needs its `exclude`.
 *
 * A stroke along the mask's edge is drawn by a filter, since a mask only hides (see "a stroke along the edge" below).
 *
 * Anything else in `mask-image` (written by hand, or by an agent) is a custom mask: shown as such, never rewritten,
 * the raw CSS (Advanced) has it.
 */

import { isMaskPath } from './mask-path.mjs';

/** @typedef {'linear' | 'mirror' | 'ellipse' | 'rect' | 'star' | 'heart' | 'pen'} MaskShape */
/** @type {readonly MaskShape[]} */
export const MASK_SHAPES = ['linear', 'mirror', 'ellipse', 'rect', 'star', 'heart', 'pen'];

/**
 * `path`: a pen's own, the `d` of its shape (mask-path.mjs); no other shape has one.
 * @typedef {{ shape: MaskShape, x: number, y: number, w: number, h: number, rotate: number, feather: number, radius: number, invert: boolean, path?: string }} Mask
 */

/** @typedef {{ w: number, h: number }} MaskBox The box the mask is drawn in (any unit: only its proportions count). */

/** Which parameters a shape has: the panel and the handles show only these. */
export const MASK_FIELDS = /** @type {Record<MaskShape, { size: 'box' | 'band' | null; rotate: boolean; feather: boolean; radius: boolean }>} */ ({
  linear: { size: null, rotate: true, feather: true, radius: false },
  mirror: { size: 'band', rotate: true, feather: true, radius: false },
  ellipse: { size: 'box', rotate: true, feather: true, radius: false },
  rect: { size: 'box', rotate: true, feather: true, radius: true },
  star: { size: 'box', rotate: true, feather: true, radius: false },
  heart: { size: 'box', rotate: true, feather: true, radius: false },
  pen: { size: 'box', rotate: true, feather: true, radius: false },
});

/** @typedef {{ image: string, op: 'intersect' | 'exclude' | 'add' }} MaskLayer One `mask-image` layer and how it composites with the layers below it. */

/* ───────────── numbers ───────────── */

const round = (/** @type {number} */ n, d = 2) => {
  const k = 10 ** d;
  const v = Math.round(n * k) / k;
  return Object.is(v, -0) ? 0 : v;
};
const fmt = (/** @type {number} */ n, d = 2) => String(round(n, d));
const clamp = (/** @type {number} */ n, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, n));
/** 0..360 (a gradient's angle as written). */
const deg360 = (/** @type {number} */ a) => { const v = round((((a % 360) + 360) % 360)); return v === 360 ? 0 : v; };
/** −180..180 (the angle as the panel shows it). */
const deg180 = (/** @type {number} */ a) => { const v = round(((((a + 180) % 360) + 360) % 360) - 180); return v === -180 ? 180 : v; };
const sameAngle = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(deg180(a - b)) < 0.05;

/**
 * The box in units: its shorter side 100.
 * @param {MaskBox | null} [box] @returns {{ W: number; H: number }}
 */
function unitsOf(box) {
  const w = box && box.w > 0 ? box.w : 100;
  const h = box && box.h > 0 ? box.h : 100;
  const k = 100 / Math.min(w, h);
  return { W: w * k, H: h * k };
}

/** @typedef {{ W: number; H: number }} U */
/** A gradient angle's direction on screen (0deg up, 90deg right). */
const dirOf = (/** @type {number} */ deg) => { const r = (deg * Math.PI) / 180; return { x: Math.sin(r), y: -Math.cos(r) }; };
/** How long a gradient line at `deg` is across the box (CSS: it reaches the far corners). */
const lineLength = (/** @type {U} */ u, /** @type {number} */ deg) => { const d = dirOf(deg); return Math.abs(u.W * d.x) + Math.abs(u.H * d.y); };
/** How far along that line a point (units) lies, from its start. */
const along = (/** @type {U} */ u, /** @type {number} */ deg, /** @type {number} */ px, /** @type {number} */ py) => {
  const d = dirOf(deg);
  return (px - u.W / 2) * d.x + (py - u.H / 2) * d.y + lineLength(u, deg) / 2;
};
/** The point on the line through the box's center at `deg`, `t` from the line's start. */
const pointAlong = (/** @type {U} */ u, /** @type {number} */ deg, /** @type {number} */ t) => {
  const d = dirOf(deg);
  const s = t - lineLength(u, deg) / 2;
  return { x: u.W / 2 + s * d.x, y: u.H / 2 + s * d.y };
};

/* ───────────── CSS words ───────────── */

const BLACK = '#000';
const CLEAR = 'transparent';
const CLEAR_RE = String.raw`(?:transparent|rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\))`;
const SOLID_RE = String.raw`(?:#000(?:000)?|black|rgb\(\s*0\s*,\s*0\s*,\s*0\s*\))`;
const COLOR = `(${CLEAR_RE}|${SOLID_RE})`;
const NUM = String.raw`(-?\d*\.?\d+(?:e-?\d+)?)`;
const PCT = `${NUM}%`;
const isSolid = (/** @type {string} */ c) => new RegExp(`^${SOLID_RE}$`, 'i').test(c.trim());
/** The full layer an inverted shape is excluded from. */
const FULL = `linear-gradient(${BLACK}, ${BLACK})`;
const FULL_RE = new RegExp(String.raw`^linear-gradient\(\s*(?:(?:180deg|to bottom)\s*,\s*)?${SOLID_RE}\s*,\s*${SOLID_RE}\s*\)$`, 'i');

/**
 * `mask-image`'s layers, split at the top-level commas (a color's or a url's own kept whole).
 * @param {string | undefined} v @returns {string[]}
 */
export function maskLayersOf(v) {
  const s = (v ?? '').trim();
  if (!s || s === 'none') return [];
  /** @type {string[]} */
  const out = [];
  let depth = 0;
  let quote = '';
  let from = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) { out.push(s.slice(from, i).trim()); from = i + 1; }
  }
  out.push(s.slice(from).trim());
  return out;
}

/**
 * Each layer's `mask-composite` (the list repeats to the number of layers, as CSS does).
 * @param {string | undefined} v @param {number} n @returns {string[]}
 */
function opsOf(v, n) {
  const list = (v ?? '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
  const ops = list.length ? list : ['add'];
  return Array.from({ length: n }, (_, i) => ops[i % ops.length]);
}

/* ───────────── gradients ───────────── */

/** A gradient's stops at `at` (units along a line `L` long), as `color pos%`. */
const stops = (/** @type {string[]} */ colors, /** @type {number[]} */ at, /** @type {number} */ L) => colors.map((c, i) => `${c} ${fmt((at[i] / L) * 100)}%`).join(', ');

/**
 * A band `hw` either side of the point (units), at `deg`, its edges feathered over `f`.
 * @param {U} u
 * @param {number} deg
 * @param {number} px
 * @param {number} py
 * @param {number} hw
 * @param {number} f
 * @param {boolean} invert
 * @returns {string}
 */
function bandCss(u, deg, px, py, hw, f, invert) {
  const L = lineLength(u, deg);
  const t = along(u, deg, px, py);
  const colors = invert ? [BLACK, CLEAR, CLEAR, BLACK] : [CLEAR, BLACK, BLACK, CLEAR];
  return `linear-gradient(${fmt(deg360(deg))}deg, ${stops(colors, [t - hw - f / 2, t - hw + f / 2, t + hw - f / 2, t + hw + f / 2], L)})`;
}

/** @typedef {{ deg: number; colors: string[]; at: number[] }} Linear */

/**
 * A linear gradient of 2 or 4 positioned stops in black and transparent, or null.
 * @param {string} g @returns {Linear | null}
 */
function linearOf(g) {
  const m = /^linear-gradient\(\s*(.*)\)$/is.exec(g.trim());
  if (!m) return null;
  const parts = maskLayersOf(m[1]);
  let deg = 180;
  const first = parts[0] ?? '';
  const angle = new RegExp(`^${NUM}(deg|turn)$|^0$`, 'i').exec(first);
  if (angle) { deg = angle[2]?.toLowerCase() === 'turn' ? Number(angle[1]) * 360 : Number(angle[1] ?? 0); parts.shift(); }
  else if (/^to\s/i.test(first)) return null;
  if (parts.length !== 2 && parts.length !== 4) return null;
  /** @type {string[]} */
  const colors = [];
  /** @type {number[]} */
  const at = [];
  for (const p of parts) {
    const s = new RegExp(`^${COLOR}\\s+${PCT}$`, 'i').exec(p);
    if (!s) return null;
    colors.push(isSolid(s[1]) ? BLACK : CLEAR);
    at.push(Number(s[2]));
  }
  for (let i = 1; i < at.length; i += 1) if (at[i] < at[i - 1] - 1e-6) return null;
  return { deg, colors, at };
}

/**
 * A band (as bandCss writes it): its middle and half width along the line from its start, and its feather (units).
 * @param {U} u
 * @param {Linear} g
 * @returns {{ t: number; hw: number; f: number; invert: boolean } | null}
 */
function bandOf(u, g) {
  if (g.at.length !== 4) return null;
  const pattern = g.colors.join(' ');
  const invert = pattern === `${BLACK} ${CLEAR} ${CLEAR} ${BLACK}`;
  if (!invert && pattern !== `${CLEAR} ${BLACK} ${BLACK} ${CLEAR}`) return null;
  const L = lineLength(u, g.deg);
  const [s1, s2, s3, s4] = /** @type {[number, number, number, number]} */ (g.at.map((p) => (p / 100) * L));
  return { t: (s1 + s2 + s3 + s4) / 4, hw: (s3 + s4 - s1 - s2) / 4, f: (s2 - s1 + s4 - s3) / 2, invert };
}

/* ───────────── SVG ───────────── */

/** A five-pointed star, its points on a circle of 1 about 0, 0, the top one up. */
export const STAR_D = (() => {
  /** @type {string[]} */
  const pts = [];
  for (let k = 0; k < 10; k += 1) {
    const a = ((-90 + k * 36) * Math.PI) / 180;
    const r = k % 2 ? 0.382 : 1;
    pts.push(`${fmt(r * Math.cos(a), 3)} ${fmt(r * Math.sin(a), 3)}`);
  }
  return `M${pts.join('L')}Z`;
})();
/** A heart inside −1..1 both ways, its tip down. */
export const HEART_D = 'M0 1C-.55 .62 -1 .22 -1 -.32C-1 -.72 -.72 -1 -.45 -1C-.22 -1 -.06 -.86 0 -.68C.06 -.86 .22 -1 .45 -1C.72 -1 1 -.72 1 -.32C1 .22 .55 .62 0 1Z';
/** What a shape drawn by its path has in its `d`; null: it is no such shape, or a pen without one. */
export const pathOf = (/** @type {Mask} */ m) => (m.shape === 'star' ? STAR_D : m.shape === 'heart' ? HEART_D : m.shape === 'pen' ? m.path ?? null : null);
/** The blur that feathers an SVG shape: its standard deviation is the feather over this. */
const BLUR_PER_FEATHER = 3;
/** That blur, `f` units of feather; '' for none. */
const blurOf = (/** @type {number} */ f) => (f > 0 ? `<filter id='f' x='-1' y='-1' width='3' height='3'><feGaussianBlur stdDeviation='${fmt(f / BLUR_PER_FEATHER, 3)}'/></filter>` : '');

/** An SVG in a data URL: only what a URL or the attribute around it cannot hold is escaped. */
const svgData = (/** @type {string} */ svg) => `data:image/svg+xml,${svg.replace(/[%#<>"]/g, (c) => encodeURIComponent(c))}`;
/** `url("data:image/svg+xml,…")`. */
const svgUrl = (/** @type {string} */ svg) => `url("${svgData(svg)}")`;

/** @param {U} u @param {string} body @returns {string} */
function svgOf(u, body) {
  return svgUrl(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${fmt(u.W)} ${fmt(u.H)}' preserveAspectRatio='none'>${body}</svg>`);
}

/**
 * The SVG a `url(data:image/svg+xml,…)` layer holds, or null.
 * @param {string} layer @returns {string | null}
 */
function svgText(layer) {
  const m = /^url\(\s*(["']?)data:image\/svg\+xml(?:;charset=utf-?8|;utf8)?,(.*)\1\s*\)$/is.exec(layer.trim());
  if (!m) return null;
  try { return decodeURIComponent(m[2]); } catch { return null; }
}

const Q = `['"]`;
const SVG_RE = new RegExp(String.raw`^<svg xmlns=${Q}http://www\.w3\.org/2000/svg${Q} viewBox=${Q}0 0 ${NUM} ${NUM}${Q} preserveAspectRatio=${Q}none${Q}>(.*)</svg>$`, 's');
const PATH_RE = new RegExp(String.raw`^<path transform=${Q}translate\(${NUM} ${NUM}\) rotate\(${NUM}\) scale\(${NUM} ${NUM}\)${Q} d=${Q}([^'"]*)${Q}\s*/>$`);
const BLUR_RE = String.raw`<filter id=${Q}f${Q} x=${Q}-1${Q} y=${Q}-1${Q} width=${Q}3${Q} height=${Q}3${Q}><feGaussianBlur stdDeviation=${Q}${NUM}${Q}\s*/></filter>`;
/** A feathered shape: the blur on a group around it, so that how the shape is sized does not stretch it. */
const SOFT_RE = new RegExp(String.raw`^${BLUR_RE}<g filter=${Q}url\(#f\)${Q}>(.*)</g>$`, 's');
const ELLIPSE_RE = new RegExp(String.raw`^<ellipse transform=${Q}translate\(${NUM} ${NUM}\) rotate\(${NUM}\)${Q} rx=${Q}${NUM}${Q} ry=${Q}${NUM}${Q}\s*/>$`);
const RECT_RE = new RegExp(
  String.raw`^(?:${BLUR_RE})?`
  + String.raw`<rect transform=${Q}translate\(${NUM} ${NUM}\) rotate\(${NUM}\)${Q} x=${Q}${NUM}${Q} y=${Q}${NUM}${Q} width=${Q}${NUM}${Q} height=${Q}${NUM}${Q} rx=${Q}${NUM}${Q}( filter=${Q}url\(#f\)${Q})?\s*/>$`,
);

/**
 * A star, a heart, a pen's shape, a round rect or a turned ellipse from its SVG layer (not inverted: that is the layer
 * above).
 * @param {string} layer @returns {Mask | null}
 */
function svgShapeOf(layer) {
  const svg = svgText(layer);
  const m = svg ? SVG_RE.exec(svg.trim()) : null;
  if (!m) return null;
  const W = Number(m[1]);
  const H = Number(m[2]);
  if (!(W > 0 && H > 0)) return null;
  const body = m[3].trim();
  const pct = (/** @type {number} */ n, /** @type {number} */ of) => round((n / of) * 100);
  const short = Math.min(W, H) / 100;
  const soft = SOFT_RE.exec(body);
  const feather = soft ? round((Number(soft[1]) * BLUR_PER_FEATHER) / short) : 0;
  const drawn = soft ? soft[2].trim() : body;
  const p = PATH_RE.exec(drawn);
  if (p) {
    const shape = p[6] === STAR_D ? 'star' : p[6] === HEART_D ? 'heart' : isMaskPath(p[6]) ? 'pen' : null;
    if (!shape) return null;
    const [cx, cy, r, sx, sy] = /** @type {[number, number, number, number, number]} */ (p.slice(1, 6).map(Number));
    return {
      shape, x: pct(cx, W), y: pct(cy, H), w: pct(sx * 2, W), h: pct(sy * 2, H), rotate: deg180(r), feather, radius: 0, invert: false,
      ...(shape === 'pen' ? { path: p[6] } : {}),
    };
  }
  const e = ELLIPSE_RE.exec(drawn);
  if (e) {
    const [cx, cy, r, rx, ry] = /** @type {[number, number, number, number, number]} */ (e.slice(1, 6).map(Number));
    return { shape: 'ellipse', x: pct(cx, W), y: pct(cy, H), w: pct(rx * 2, W), h: pct(ry * 2, H), rotate: deg180(r), feather, radius: 0, invert: false };
  }
  const r = RECT_RE.exec(body);
  if (r) {
    const blur = r[1] != null ? Number(r[1]) : 0;
    /* the blur and the attribute that uses it come together */
    if ((r[1] != null) !== (r[10] != null)) return null;
    const [cx, cy, rot, x, y, w, h, rx] = /** @type {[number, number, number, number, number, number, number, number]} */ (r.slice(2, 10).map(Number));
    if (Math.abs(x + w / 2) > 0.02 || Math.abs(y + h / 2) > 0.02) return null;
    return {
      shape: 'rect', x: pct(cx, W), y: pct(cy, H), w: pct(w, W), h: pct(h, H), rotate: deg180(rot),
      feather: round((blur * BLUR_PER_FEATHER) / short), radius: round(rx / short), invert: false,
    };
  }
  return null;
}

/* ───────────── a shape, written and read ───────────── */

/**
 * A mask with its numbers in range: sizes at least 0.5 %, feather 0..100, a rect's radius at most half its shorter
 * side; what the shape has not (MASK_FIELDS) is 0.
 * @param {Mask} m @param {MaskBox | null} [box] @returns {Mask}
 */
export function clampMask(m, box) {
  const u = unitsOf(box);
  const fields = MASK_FIELDS[m.shape];
  const w = fields.size === 'box' ? clamp(m.w, 0.5, 1000) : 0;
  const h = fields.size ? clamp(m.h, 0.5, 1000) : 0;
  const half = Math.min((w / 100) * u.W, (h / 100) * u.H) / 2;
  return {
    ...m,
    x: clamp(m.x, -500, 600),
    y: clamp(m.y, -500, 600),
    w,
    h,
    rotate: fields.rotate ? deg180(m.rotate) : 0,
    feather: fields.feather ? clamp(m.feather, 0, 100) : 0,
    radius: fields.radius ? clamp(m.radius, 0, round(half)) : 0,
  };
}

/**
 * A new mask of `shape`, from what the last one was (its place, size and turn kept where they mean the same). A pen's
 * shape is drawn, not made up: until it is, it is the ellipse.
 * @param {MaskShape} shape
 * @param {MaskBox | null} [box]
 * @param {Mask | null} [from]
 * @returns {Mask}
 */
export function maskDefault(shape, box, from) {
  const u = unitsOf(box);
  /* a shape is half the shorter side, the same across and down on the picture */
  const square = { w: round((50 / u.W) * 100), h: round((50 / u.H) * 100) };
  const sized = from && MASK_FIELDS[from.shape].size === 'box';
  /** @type {Mask} */
  const base = {
    shape,
    x: from?.x ?? 50,
    y: from?.y ?? 50,
    w: sized ? from.w : square.w,
    h: sized ? from.h : square.h,
    rotate: from && MASK_FIELDS[from.shape].rotate ? from.rotate : 0,
    /* a hard edge until the person feathers it */
    feather: from && MASK_FIELDS[from.shape].feather ? from.feather : 0,
    radius: from?.radius ?? 0,
    invert: from?.invert ?? false,
  };
  if (shape === 'mirror') base.h = from?.shape === 'mirror' ? from.h : 30;
  if (shape === 'pen') { if (from?.path) base.path = from.path; else base.shape = 'ellipse'; }
  return clampMask(base, box);
}

/**
 * The layers that draw a mask, top first (see the file head for each shape's).
 * @param {Mask} mask @param {MaskBox | null} [box] @returns {MaskLayer[]}
 */
export function shapeLayers(mask, box) {
  const u = unitsOf(box);
  const m = mask;
  const px = (m.x / 100) * u.W;
  const py = (m.y / 100) * u.H;
  const layer = (/** @type {string} */ image) => /** @type {MaskLayer} */ ({ image, op: 'intersect' });
  const inverted = (/** @type {MaskLayer[]} */ list) => (m.invert ? [/** @type {MaskLayer} */ ({ image: FULL, op: 'exclude' }), ...list] : list);
  /** A shape's own SVG element, feathered as far as `most` units allow. */
  const drawn = (/** @type {string} */ element, /** @type {number} */ most) => {
    const blur = blurOf(Math.min(m.feather, most));
    return inverted([layer(svgOf(u, blur ? `${blur}<g filter='url(#f)'>${element}</g>` : element))]);
  };
  switch (m.shape) {
    case 'linear': {
      const deg = m.rotate;
      const L = lineLength(u, deg);
      const t = along(u, deg, px, py);
      const f = Math.max(0, m.feather);
      const colors = m.invert ? [CLEAR, BLACK] : [BLACK, CLEAR];
      return [layer(`linear-gradient(${fmt(deg360(deg))}deg, ${stops(colors, [t - f / 2, t + f / 2], L)})`)];
    }
    case 'mirror': {
      const band = Math.max(0, m.h);
      return [layer(bandCss(u, m.rotate, px, py, band / 2, Math.min(m.feather, band), m.invert))];
    }
    case 'ellipse': {
      const rx = m.w / 2;
      const ry = m.h / 2;
      if (m.rotate) {
        const [rxu, ryu] = [(rx / 100) * u.W, (ry / 100) * u.H];
        return drawn(`<ellipse transform='translate(${fmt(px)} ${fmt(py)}) rotate(${fmt(m.rotate)})' rx='${fmt(rxu, 3)}' ry='${fmt(ryu, 3)}'/>`, rxu + ryu);
      }
      /* the feather about the edge, as a share of the ray: in units, by the ellipse's mean radius */
      const mean = ((rx / 100) * u.W + (ry / 100) * u.H) / 2;
      const k = mean > 0 ? (Math.min(m.feather, 2 * mean) / 2 / mean) * 100 : 0;
      const colors = m.invert ? [CLEAR, BLACK] : [BLACK, CLEAR];
      return [layer(`radial-gradient(ellipse ${fmt(rx)}% ${fmt(ry)}% at ${fmt(m.x)}% ${fmt(m.y)}%, ${colors[0]} ${fmt(100 - k)}%, ${colors[1]} ${fmt(100 + k)}%)`)];
    }
    case 'rect': {
      const wu = (m.w / 100) * u.W;
      const hu = (m.h / 100) * u.H;
      if (m.radius > 0) {
        const r = Math.min(m.radius, wu / 2, hu / 2);
        const f = Math.min(m.feather, wu, hu);
        const blur = blurOf(f);
        return inverted([layer(svgOf(u, `${blur}<rect transform='translate(${fmt(px)} ${fmt(py)}) rotate(${fmt(m.rotate)})' x='${fmt(-wu / 2, 3)}' y='${fmt(-hu / 2, 3)}' width='${fmt(wu, 3)}' height='${fmt(hu, 3)}' rx='${fmt(r)}'${f > 0 ? " filter='url(#f)'" : ''}/>`))]);
      }
      const f = Math.min(m.feather, wu, hu);
      return inverted([
        layer(bandCss(u, m.rotate + 90, px, py, wu / 2, f, false)),
        layer(bandCss(u, m.rotate + 180, px, py, hu / 2, f, false)),
      ]);
    }
    default: {
      const sx = ((m.w / 100) * u.W) / 2;
      const sy = ((m.h / 100) * u.H) / 2;
      return drawn(`<path transform='translate(${fmt(px)} ${fmt(py)}) rotate(${fmt(m.rotate)}) scale(${fmt(sx, 3)} ${fmt(sy, 3)})' d='${pathOf(m) ?? HEART_D}'/>`, 2 * (sx + sy));
    }
  }
}

/**
 * The mask some layers draw (all of them, as shapeLayers writes them), or null. `ops`: each layer's composite.
 * @param {string[]} layers @param {string[]} ops @param {U} u @returns {Mask | null}
 */
function shapeOfLayers(layers, ops, u) {
  const n = layers.length;
  const pct = (/** @type {number} */ n, /** @type {number} */ of) => round((n / of) * 100);
  /* an inverted rect or SVG: the whole, excluded */
  if (n >= 2 && FULL_RE.test(layers[0]) && ops[0] === 'exclude') {
    const inner = shapeOfLayers(layers.slice(1), ops.slice(1), u);
    /* (an ellipse not turned is a gradient, which swaps its own stops) */
    return inner && (inner.shape === 'rect' || pathOf(inner) != null || (inner.shape === 'ellipse' && inner.rotate)) && !inner.invert ? { ...inner, invert: true } : null;
  }
  if (n === 2) {
    if (ops[0] !== 'intersect') return null;
    const a = linearOf(layers[0]);
    const b = linearOf(layers[1]);
    const ba = a && bandOf(u, a);
    const bb = b && bandOf(u, b);
    if (!a || !b || !ba || !bb || ba.invert || bb.invert || !sameAngle(b.deg, a.deg + 90)) return null;
    /* the center: where the two bands' middles cross */
    const pa = pointAlong(u, a.deg, ba.t);
    const pb = pointAlong(u, b.deg, bb.t);
    const da = dirOf(a.deg);
    const db = dirOf(b.deg);
    const sa = (pa.x - u.W / 2) * da.x + (pa.y - u.H / 2) * da.y;
    const sb = (pb.x - u.W / 2) * db.x + (pb.y - u.H / 2) * db.y;
    const cx = u.W / 2 + sa * da.x + sb * db.x;
    const cy = u.H / 2 + sa * da.y + sb * db.y;
    return {
      shape: 'rect', x: pct(cx, u.W), y: pct(cy, u.H), w: pct(ba.hw * 2, u.W), h: pct(bb.hw * 2, u.H),
      rotate: deg180(a.deg - 90), feather: round((ba.f + bb.f) / 2), radius: 0, invert: false,
    };
  }
  if (n !== 1) return null;
  const g = layers[0];
  const svg = svgShapeOf(g);
  if (svg) return svg;
  const radial = new RegExp(String.raw`^radial-gradient\(\s*(?:ellipse\s+)?${PCT}\s+${PCT}\s+at\s+${PCT}\s+${PCT}\s*,\s*${COLOR}\s+${PCT}\s*,\s*${COLOR}\s+${PCT}\s*\)$`, 'i').exec(g.trim());
  if (radial) {
    const [rx, ry, x, y] = /** @type {[number, number, number, number]} */ (radial.slice(1, 5).map(Number));
    const i = Number(radial[6]);
    const o = Number(radial[8]);
    const invert = !isSolid(radial[5]);
    if (isSolid(radial[5]) === isSolid(radial[7]) || o < i) return null;
    /* the edge is the middle of the feather; the feather in units by the written ellipse's mean radius */
    const edge = (i + o) / 200;
    const mean = ((rx / 100) * u.W + (ry / 100) * u.H) / 2;
    return {
      shape: 'ellipse', x: round(x), y: round(y), w: round(rx * 2 * edge), h: round(ry * 2 * edge),
      rotate: 0, feather: round(((o - i) / 100) * mean), radius: 0, invert,
    };
  }
  const lin = linearOf(g);
  if (!lin) return null;
  const L = lineLength(u, lin.deg);
  if (lin.at.length === 2) {
    if (lin.colors[0] === lin.colors[1]) return null;
    const [a, b] = /** @type {[number, number]} */ (lin.at.map((p) => (p / 100) * L));
    const p = pointAlong(u, lin.deg, (a + b) / 2);
    return {
      shape: 'linear', x: pct(p.x, u.W), y: pct(p.y, u.H), w: 0, h: 0,
      rotate: deg180(lin.deg), feather: round(b - a), radius: 0, invert: lin.colors[0] === CLEAR,
    };
  }
  const band = bandOf(u, lin);
  if (!band) return null;
  const p = pointAlong(u, lin.deg, band.t);
  return {
    shape: 'mirror', x: pct(p.x, u.W), y: pct(p.y, u.H), w: 0, h: round(band.hw * 2),
    rotate: deg180(lin.deg), feather: round(band.f), radius: 0, invert: band.invert,
  };
}

/* ───────────── fade edges: mask-image ───────────── */

/** @typedef {'top' | 'right' | 'bottom' | 'left'} FadeSide */
/** @typedef {{ sides: Record<FadeSide, boolean>; size: number }} Fade Edges faded out, each over `size` % of the box. */

/** @type {Fade} */
export const FADE_DEFAULT = { sides: { top: false, right: false, bottom: false, left: true }, size: 15 };

const FADE_CLEAR = String.raw`(?:transparent|rgba\(0,\s*0,\s*0,\s*0\))`;
const FADE_SOLID = String.raw`(?:#000(?:000)?|black|rgb\(0,\s*0,\s*0\))`;
const FADE_PCT = String.raw`(-?\d*\.?\d+)%`;

/**
 * One gradient of a fade: which edges along one axis, over how much.
 * @param {string} g
 * @returns {{ from: FadeSide; to: FadeSide; a: boolean; b: boolean; size: number } | null}
 */
function fadeAxis(g) {
  let m = new RegExp(String.raw`^linear-gradient\(\s*to (right|bottom),\s*${FADE_CLEAR}(?: 0%?)?,\s*${FADE_SOLID} ${FADE_PCT},\s*${FADE_SOLID} ${FADE_PCT},\s*${FADE_CLEAR}(?: 100%)?\s*\)$`, 'i').exec(g);
  if (m) {
    const size = Number(m[2]);
    if (Math.abs(100 - Number(m[3]) - size) > 0.01) return null;
    return m[1] === 'right' ? { from: 'left', to: 'right', a: true, b: true, size } : { from: 'top', to: 'bottom', a: true, b: true, size };
  }
  m = new RegExp(String.raw`^linear-gradient\(\s*to (right|left|bottom|top),\s*${FADE_CLEAR}(?: 0%?)?,\s*${FADE_SOLID} ${FADE_PCT}\s*\)$`, 'i').exec(g);
  if (!m) return null;
  const size = Number(m[2]);
  const dir = m[1].toLowerCase();
  /* `to right` fades the left edge in */
  if (dir === 'right') return { from: 'left', to: 'right', a: true, b: false, size };
  if (dir === 'left') return { from: 'left', to: 'right', a: false, b: true, size };
  if (dir === 'bottom') return { from: 'top', to: 'bottom', a: true, b: false, size };
  return { from: 'top', to: 'bottom', a: false, b: true, size };
}

/**
 * The edges a `mask-image` fades out, as fadeCss writes it (one gradient an axis; two intersected by
 * `mask-composite: intersect`): undefined when there is no mask, null when it is another mask.
 * @param {string | undefined} maskImage
 * @param {string} [maskComposite]
 * @returns {Fade | null | undefined}
 */
export function fadeOf(maskImage, maskComposite) {
  const s = (maskImage ?? '').trim();
  if (!s || s === 'none') return undefined;
  const gradients = s.split(/,\s*(?=linear-gradient\()/i);
  if (gradients.length > 2) return null;
  if (gradients.length === 2 && (maskComposite ?? '').trim().toLowerCase() !== 'intersect') return null;
  /** @type {Record<FadeSide, boolean>} */
  const sides = { top: false, right: false, bottom: false, left: false };
  let size = 0;
  for (const g of gradients) {
    const axis = fadeAxis(g.trim());
    if (!axis || (size && Math.abs(axis.size - size) > 0.01) || sides[axis.from] || sides[axis.to]) return null;
    size = axis.size;
    sides[axis.from] = axis.a;
    sides[axis.to] = axis.b;
  }
  return { sides, size };
}

/**
 * The `mask-image` (and `mask-composite`, with edges on both axes) that fades `fade`'s edges; nulls: none.
 * @param {Fade | null} fade
 * @returns {{ 'mask-image': string | null; 'mask-composite': string | null }}
 */
export function fadeCss(fade) {
  const size = fade ? Math.max(0.5, Math.min(50, round(fade.size, 1))) : 0;
  const axis = (/** @type {boolean} */ a, /** @type {boolean} */ b, /** @type {string} */ toA, /** @type {string} */ toB) => {
    if (a && b) return `linear-gradient(to ${toB}, transparent, #000 ${size}%, #000 ${round(100 - size, 1)}%, transparent)`;
    if (a) return `linear-gradient(to ${toB}, transparent, #000 ${size}%)`;
    if (b) return `linear-gradient(to ${toA}, transparent, #000 ${size}%)`;
    return null;
  };
  const list = fade ? [
    axis(fade.sides.left, fade.sides.right, 'left', 'right'),
    axis(fade.sides.top, fade.sides.bottom, 'top', 'bottom'),
  ].filter((g) => g != null) : [];
  return {
    'mask-image': list.length ? list.join(', ') : null,
    'mask-composite': list.length > 1 ? 'intersect' : null,
  };
}

/* ───────────── the whole mask-image: faded edges and a shape ───────────── */

/** @typedef {{ fade: Fade | undefined | null, shape: Mask | undefined | null, fadeLayers: string[], shapeLayers: MaskLayer[] }} MaskStack What a `mask-image` (with its `mask-composite`) holds: faded edges (fadeCss's), then one shape. Each is undefined when there is none; both null when the layers are not that (a custom mask). The layers come back as written, so one of the two can be rewritten and the other kept exactly. */

/**
 * @param {string | undefined} maskImage
 * @param {string | undefined} maskComposite
 * @param {MaskBox | null} [box]
 * @returns {MaskStack}
 */
export function maskStackOf(maskImage, maskComposite, box) {
  const layers = maskLayersOf(maskImage);
  const n = layers.length;
  if (!n) return { fade: undefined, shape: undefined, fadeLayers: [], shapeLayers: [] };
  const ops = opsOf(maskComposite, n);
  const u = unitsOf(box);
  /* a shape is the last one to three layers; what is above it has to be faded edges, intersected */
  for (const len of [3, 2, 1]) {
    if (len > n) continue;
    const shape = shapeOfLayers(layers.slice(n - len), ops.slice(n - len), u);
    if (!shape) continue;
    /* a stroke's outer part, added right above the shape, goes with it */
    const from = n - len - 1 >= 0 && ops[n - len - 1] === 'add' && strokeLayer(layers[n - len - 1]) ? n - len - 1 : n - len;
    const head = layers.slice(0, from);
    if (head.length && ops.slice(0, head.length).some((op) => op !== 'intersect')) continue;
    const fade = head.length ? fadeOf(head.join(', '), 'intersect') : undefined;
    if (fade === null) continue;
    return {
      fade,
      shape,
      fadeLayers: head,
      shapeLayers: layers.slice(from).map((image, i) => {
        const op = ops[from + i];
        return { image, op: op === 'exclude' ? 'exclude' : op === 'add' ? 'add' : 'intersect' };
      }),
    };
  }
  const fade = fadeOf(maskImage, maskComposite);
  if (fade) return { fade, shape: undefined, fadeLayers: layers, shapeLayers: [] };
  return { fade: null, shape: null, fadeLayers: [], shapeLayers: [] };
}

/**
 * `mask-image` and `mask-composite` for faded edges' layers over a shape's; nulls: no mask.
 * @param {readonly string[]} fadeLayers
 * @param {readonly MaskLayer[]} shape
 * @returns {{ 'mask-image': string | null; 'mask-composite': string | null }}
 */
export function maskStackCss(fadeLayers, shape) {
  /** @type {MaskLayer[]} */
  const all = [...fadeLayers.map((image) => ({ image, op: /** @type {const} */ ('intersect') })), ...shape];
  if (!all.length) return { 'mask-image': null, 'mask-composite': null };
  /* the bottom layer's operator is never used (nothing is under it): one `intersect` says it unless one excludes */
  const ops = all.map((l, i) => (i === all.length - 1 ? 'intersect' : l.op));
  return {
    'mask-image': all.map((l) => l.image).join(', '),
    'mask-composite': all.length < 2 ? null : ops.every((op) => op === 'intersect') ? 'intersect' : ops.join(', '),
  };
}

/**
 * The mask a `mask-image` has: undefined for none, null for a custom one.
 * @param {string | undefined} maskImage
 * @param {string | undefined} maskComposite
 * @param {MaskBox | null} [box]
 * @returns {Mask | undefined | null}
 */
export function maskOf(maskImage, maskComposite, box) {
  return maskStackOf(maskImage, maskComposite, box).shape;
}

/**
 * The faded edges a `mask-image` has (with a mask under them or not): undefined for none, null when not readable.
 * @param {string | undefined} maskImage
 * @param {string | undefined} maskComposite
 * @returns {Fade | undefined | null}
 */
export function fadeIn(maskImage, maskComposite) {
  return maskStackOf(maskImage, maskComposite).fade;
}

/**
 * The properties with the faded edges set (null: taken off), the shape kept as written; null when it is a custom mask.
 * @param {string | undefined} maskImage
 * @param {string | undefined} maskComposite
 * @param {Fade | null} fade
 * @returns {{ 'mask-image': string | null; 'mask-composite': string | null } | null}
 */
export function withFade(maskImage, maskComposite, fade) {
  const now = maskStackOf(maskImage, maskComposite);
  if (now.fade === null) return null;
  return maskStackCss(maskLayersOf(fadeCss(fade)['mask-image'] ?? undefined), now.shapeLayers);
}

/**
 * Whether the Mask section and the faded edges say all of `prop: value` (else the raw CSS shows it as written).
 * @param {string} prop
 * @param {string} value
 * @param {(p: string) => string | undefined} all
 * @returns {boolean}
 */
export function maskOwned(prop, value, all) {
  if (prop === 'mask-image') return maskStackOf(value, all('mask-composite')).shape !== null && maskLayersOf(value).length > 0;
  if (prop === 'mask-composite') return maskStackOf(all('mask-image'), value).shape !== null && maskLayersOf(all('mask-image')).length > 0;
  return false;
}

/* ───────────── a filter's functions ───────────── */

/**
 * A filter's functions (`brightness(1.1)`, `drop-shadow(0 8px 24px rgba(0, 0, 0, .45))`), or null when it is not a list of them.
 * @param {string | undefined} v @returns {{ name: string; args: string }[] | null}
 */
export function filterParts(v) {
  const s = (v ?? '').trim();
  if (!s || s === 'none') return [];
  /** @type {{ name: string; args: string }[]} */
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i += 1;
    if (i >= s.length) break;
    const m = /^([a-z-]+)\(/i.exec(s.slice(i));
    if (!m) return null;
    let depth = 0;
    let j = i + m[1].length;
    for (; j < s.length; j += 1) {
      if (s[j] === '(') depth += 1;
      else if (s[j] === ')') { depth -= 1; if (depth === 0) break; }
    }
    if (depth !== 0) return null;
    out.push({ name: m[1].toLowerCase(), args: s.slice(i + m[1].length + 1, j).trim() });
    i = j + 1;
  }
  return out;
}

/** The id of the SVG filter that draws a mask's stroke (see below): `url("data:…#openfilm-mask-stroke")`. */
export const MASK_STROKE_ID = 'openfilm-mask-stroke';
/**
 * Whether a filter function is a mask's stroke: the panel's own (an SVG in a data URL, with its id), kept last so no
 * adjustment tints it. A filter of the page's own, `url(#…)`, is not.
 */
export const isMaskStroke = (/** @type {{ name: string; args: string }} */ p) => p.name === 'url'
  && /^["']?data:image\/svg\+xml,/.test(p.args) && new RegExp(`#${MASK_STROKE_ID}["']?$`).test(p.args);

/* ───────────── a stroke along the edge ───────────── */

/*
 * A stroke `width` wide (% of the box's shorter side, as the feather) along the shape's edge (the middle of its
 * feather): inside it, across it or outside it — the side the picture shows on being the inside, so an inverted
 * shape's inside is around it.
 *
 * A mask only hides, and nothing else in a box's own CSS paints over its picture, so the stroke is an SVG filter,
 * `url("data:image/svg+xml,…#openfilm-mask-stroke")`, last in `filter`, laying an image of the stroke over the
 * picture. The image is an SVG in the box's proportions, as the mask's own (its viewBox in units,
 * `preserveAspectRatio='none'`), placed over the whole box (`primitiveUnits='objectBoundingBox'`), so the stroke
 * scales with the box as the mask does. It is base64: the only way Chromium loads an image inside a filter that is
 * itself a data URL. WebKit loads no such filter: there no stroke is drawn, and the mask layer below lets the picture
 * show past the edge as far as the stroke would reach.
 *
 * A filter is drawn before the mask, which then hides what is past the edge: the stroke's outer part is let through
 * by one more mask layer, added right above the shape's layers (`mask-composite: add`). The filter draws that part
 * opaque and the layer in the stroke's color, so a see-through color shows nothing of the picture.
 * Both images say what they draw on their root, `data-stroke='<position> <width> <color>'`: what is read back.
 */

/** @typedef {'inside' | 'center' | 'outside'} MaskStrokePosition */
/** @type {readonly MaskStrokePosition[]} */
export const MASK_STROKE_POSITIONS = ['inside', 'center', 'outside'];

/** @typedef {{ width: number, color: string, position: MaskStrokePosition }} MaskStroke */

/** A color as an SVG attribute can hold it (no quote, no markup), else white. */
const safeColor = (/** @type {string} */ c) => (/^[#\w(),.%\s-]+$/.test(c.trim()) ? c.trim() : '#ffffff');

/**
 * The color without its transparency: hex or rgb() / rgba(); anything else is taken as it is.
 * @param {string} color @returns {string}
 */
function opaqueOf(color) {
  const c = color.trim();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(c);
  if (hex) {
    const h = hex[1];
    return h.length === 4 ? `#${h.slice(0, 3)}` : h.length === 8 ? `#${h.slice(0, 6)}` : c;
  }
  const rgb = /^rgba?\(\s*([^,\s]+)[,\s]+([^,\s]+)[,\s]+([^,\s/)]+)/i.exec(c);
  return rgb ? `rgb(${rgb[1]}, ${rgb[2]}, ${rgb[3]})` : c;
}

/**
 * The shape as one SVG element, `id='s'`, in units: what the stroke follows. A line's side or a band is a polygon far past the box.
 * @param {Mask} m @param {U} u @returns {string}
 */
function shapeElement(m, u) {
  const px = (m.x / 100) * u.W;
  const py = (m.y / 100) * u.H;
  switch (m.shape) {
    case 'linear':
    case 'mirror': {
      /* along the gradient's line (d) and across it (e); the picture shows before the line, or within the band */
      const d = dirOf(m.rotate);
      const e = { x: -d.y, y: d.x };
      const far = 10 * (u.W + u.H);
      const [a, b] = m.shape === 'linear' ? [-far, 0] : [-m.h / 2, m.h / 2];
      const at = (/** @type {number} */ s, /** @type {number} */ k) => `${fmt(px + d.x * s + e.x * k)},${fmt(py + d.y * s + e.y * k)}`;
      return `<polygon id='s' points='${at(a, -far)} ${at(b, -far)} ${at(b, far)} ${at(a, far)}'/>`;
    }
    case 'ellipse':
      return `<ellipse id='s' cx='${fmt(px)}' cy='${fmt(py)}' rx='${fmt(((m.w / 2) / 100) * u.W)}' ry='${fmt(((m.h / 2) / 100) * u.H)}'${m.rotate ? ` transform='rotate(${fmt(m.rotate)} ${fmt(px)} ${fmt(py)})'` : ''}/>`;
    case 'rect': {
      const wu = (m.w / 100) * u.W;
      const hu = (m.h / 100) * u.H;
      const r = Math.min(m.radius, wu / 2, hu / 2);
      return `<rect id='s' transform='translate(${fmt(px)} ${fmt(py)}) rotate(${fmt(m.rotate)})' x='${fmt(-wu / 2, 3)}' y='${fmt(-hu / 2, 3)}' width='${fmt(wu, 3)}' height='${fmt(hu, 3)}'${r > 0 ? ` rx='${fmt(r)}'` : ''}/>`;
    }
    default: {
      /* the path placed in units here, not by a transform: a stroke scaled across and down unevenly would not be even */
      const sx = ((m.w / 100) * u.W) / 2;
      const sy = ((m.h / 100) * u.H) / 2;
      const a = (m.rotate * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      /** @type {number | null} */
      let held = null;
      let d = '';
      for (const tok of (pathOf(m) ?? HEART_D).match(/[a-z]|-?\d*\.?\d+/gi) ?? []) {
        if (/[a-z]/i.test(tok)) { d += tok; continue; }
        if (held == null) { held = Number(tok); continue; }
        const x = held * sx;
        const y = Number(tok) * sy;
        held = null;
        d += `${/[\d]$/.test(d) ? ' ' : ''}${fmt(px + x * cos - y * sin)} ${fmt(py + x * sin + y * cos)}`;
      }
      return `<path id='s' d='${d}'/>`;
    }
  }
}

/**
 * How far the stroke reaches in from the edge and out past it (units).
 * @param {MaskStroke} s @returns {[inner: number, outer: number]}
 */
function strokeReach(s) {
  const w = Math.max(0, s.width);
  return s.position === 'inside' ? [w, 0] : s.position === 'outside' ? [0, w] : [w / 2, w / 2];
}

/**
 * The stroke as an SVG over the box: both parts for the filter (the outer one opaque), or the outer part, in its
 * color, for the mask layer. Each part is a stroke twice its reach on the edge, cut to its side in the filter.
 * @param {Mask} m @param {MaskStroke} s @param {U} u @param {boolean} outerOnly @returns {string}
 */
function strokeSvg(m, s, u, outerOnly) {
  const [inner, outer] = strokeReach(s);
  const color = safeColor(s.color);
  const inside = "clip-path='url(#i)'";
  const outside = "mask='url(#o)'";
  const [innerSide, outerSide] = m.invert ? [outside, inside] : [inside, outside];
  const part = (/** @type {number} */ reach, /** @type {string} */ paint, /** @type {string} */ side, more = '') => `<use href='#s' fill='none' stroke='${paint}' stroke-width='${fmt(reach * 2)}'${side ? ` ${side}` : ''}${more}/>`;
  const both = !outerOnly && inner > 0 && outer > 0;
  /* the two parts meet at the edge, each smoothed there: added (not one over the other), no seam shows between them */
  const parts = (!outerOnly && inner > 0 ? part(inner, color, innerSide) : '')
    /* the mask's layer is added to the shape's, which shows all inside: it goes across the edge, so the two overlap */
    + (outer > 0 ? part(outer, outerOnly ? color : opaqueOf(color), outerOnly ? '' : outerSide, both ? " style='mix-blend-mode:plus-lighter'" : '') : '');
  const [x, y, w, h] = [-u.W, -u.H, 3 * u.W, 3 * u.H].map((n) => fmt(n));
  const defs = shapeElement(m, u)
    + (parts.includes('#i') ? "<clipPath id='i'><use href='#s'/></clipPath>" : '')
    + (parts.includes('#o') ? `<mask id='o' maskUnits='userSpaceOnUse' x='${x}' y='${y}' width='${w}' height='${h}'><rect x='${x}' y='${y}' width='${w}' height='${h}' fill='#fff'/><use href='#s'/></mask>` : '');
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${fmt(u.W)} ${fmt(u.H)}' preserveAspectRatio='none' data-stroke='${s.position} ${fmt(Math.max(0, s.width))} ${color}'><defs>${defs}</defs>${parts}</svg>`;
}

/**
 * The filter function that draws the stroke (the last in `filter`).
 * @param {Mask} m @param {MaskStroke} s @param {U} u @returns {string}
 */
function strokeFilter(m, s, u) {
  const image = `data:image/svg+xml;base64,${btoa(strokeSvg(m, s, u, false))}`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg'><filter id='${MASK_STROKE_ID}' x='0' y='0' width='1' height='1' primitiveUnits='objectBoundingBox' color-interpolation-filters='sRGB'>`
    + `<feImage href='${image}' x='0' y='0' width='1' height='1' preserveAspectRatio='none'/><feComposite in2='SourceGraphic'/></filter></svg>`;
  return `url("${svgData(svg)}#${MASK_STROKE_ID}")`;
}

const STROKE_RE = /\sdata-stroke='(inside|center|outside) (\d*\.?\d+) ([^']+)'/;

/**
 * Whether a mask layer is a stroke's outer part (as strokeSvg writes it).
 * @param {string} layer @returns {boolean}
 */
function strokeLayer(layer) {
  const svg = svgText(layer);
  return Boolean(svg && STROKE_RE.test(svg));
}

/**
 * The mask's stroke, from `filter`: undefined when there is none, null when there is one that cannot be read.
 * @param {string | undefined} filter @returns {MaskStroke | null | undefined}
 */
export function maskStrokeOf(filter) {
  const part = filterParts(filter)?.find(isMaskStroke);
  if (!part) return undefined;
  const url = /^(["']?)data:image\/svg\+xml,(.*)#[\w-]+\1$/s.exec(part.args);
  let svg = '';
  try { svg = url ? decodeURIComponent(url[2]) : ''; } catch { return null; }
  const image = /href='data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)'/.exec(svg);
  let inner = '';
  try { inner = image ? atob(image[1]) : ''; } catch { return null; }
  const m = STROKE_RE.exec(inner);
  return m ? { position: /** @type {MaskStrokePosition} */ (m[1]), width: Number(m[2]), color: m[3] } : null;
}

/**
 * Everything a mask writes, from the properties as they are (`read`): `mask-image` and `mask-composite` with the shape
 * set (null: taken off) and the faded edges kept as written, and — when there is a stroke, or was — `filter` with the
 * stroke drawn for that shape last, its other functions kept. `stroke`: the stroke to set (null: none); undefined keeps
 * the one there is. Null when it is a custom mask. A filter the panel cannot read gets no stroke.
 * @param {(prop: string) => string | undefined} read
 * @param {Mask | null} mask
 * @param {MaskBox | null} [box]
 * @param {MaskStroke | null} [stroke]
 * @returns {Record<'mask-image' | 'mask-composite', string | null> & { filter?: string | null } | null}
 */
export function maskCss(read, mask, box, stroke) {
  const now = maskStackOf(read('mask-image'), read('mask-composite'), box);
  if (now.shape === null) return null;
  const u = unitsOf(box);
  const m = mask ? clampMask(mask, box) : null;
  const filter = read('filter');
  const parts = filterParts(filter);
  const was = parts?.find(isMaskStroke);
  const want = stroke === undefined ? maskStrokeOf(filter) ?? null : stroke;
  const s = m && want && want.width > 0 && parts ? want : null;
  const layers = m ? shapeLayers(m, box) : [];
  if (m && s && strokeReach(s)[1] > 0) layers.unshift({ image: svgUrl(strokeSvg(m, s, u, true)), op: 'add' });
  /** @type {Record<'mask-image' | 'mask-composite', string | null> & { filter?: string | null }} */
  const css = maskStackCss(now.fadeLayers, layers);
  if (parts && (was || s)) {
    const kept = parts.filter((p) => !isMaskStroke(p)).map((p) => `${p.name}(${p.args})`);
    if (m && s) kept.push(strokeFilter(m, s, u));
    css.filter = kept.length ? kept.join(' ') : null;
  }
  return css;
}

// @ts-check
// What the Mac's compositor needs to know of a clip that is more than footage filling its box (metal-looks.swift): a
// photo, a turned or mirrored box, a part of the picture, round corners, a stroke, shadows, a blur. Read from the
// computed CSS of the film's own page (metal-layers.mjs), worked out here in delivery pixels. A value with no
// counterpart in that shader throws, and the browser draws the clip.

/** @typedef {{ still?: boolean, natural: [number, number], box: [number, number], matrix: number[], fit: string,
 *   position: string, opacity: number, blend: string, filter: string, view?: string, clip?: string, mask?: string,
 *   meets?: string, tile?: string[], radius?: string[], shadow?: string, border?: Stroke | null, outline?: Stroke & { offset: number } | null, deep?: boolean }} Looks
 *   As the browser computes each; `meets` is its mask-composite, `tile` its mask-size, mask-position and mask-repeat; `deep` is
 *   a box turned out of the stage, which only looks narrower.
 * @typedef {{ w: number, h: number, plain: boolean, clear: number[] | null, reach?: number, color?: string, stage: [number, number],
 *   filter: string }} Behind What a clip fills the stage behind it with (video-fill.mjs fillPlan), and its filter.
 * @typedef {{ width: number, color: string }} Stroke
 * @typedef {[number, number, number, number]} Rect Two corners. */

/** The shader's rows of four numbers, in its order: the named ones, then its shadows', a cut's, its masks' and the effects'. */
const ROWS = /** @type {const} */ (['turn', 'at', 'picture', 'crop', 'source', 'style', 'bounds', 'inside', 'core', 'rx', 'ry', 'line', 'lineInk', 'masks']);
const SHADOWS = 3, CUT = 16, MASKS = 4, EFFECTS = 8;
/** How many numbers one look is. */
export const LOOK = 4 * ROWS.length + 8 * SHADOWS + CUT + 12 * MASKS + 4 * EFFECTS;

const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light',
  'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
const FILTERS = ['contrast', 'brightness', 'saturate', 'sepia', 'hue-rotate', 'grayscale', 'invert'];
const BLUR = 8, DROP_SHADOW = 9;
const MEETS = ['add', 'subtract', 'intersect', 'exclude'];

const unsupported = (/** @type {string} */ what) => new Error('unsupported ' + what);
/** Apart at each `by` that no brackets hold. @param {string} css @param {string} by */
function apart(css, by) {
  const found = [''];
  let depth = 0;
  for (const c of css) {
    depth += c === '(' ? 1 : c === ')' ? -1 : 0;
    if (c === by && !depth) found.push(''); else found[found.length - 1] += c;
  }
  return found.map(s => s.trim()).filter(Boolean);
}
const words = (/** @type {string} */ css) => apart(css, ' ');
const layers = (/** @type {string} */ css) => apart(css, ',');

/** A computed length as a share of `size` and pixels: `50%`, `12px`, `calc(50% + 12px)`. @param {string} value */
function parts(value) {
  const m = /^(?:(-?[\d.]+)%|(-?[\d.]+)px|calc\((-?[\d.]+)% ([+-]) ([\d.]+)px\)|0)$/.exec(value);
  if (!m) throw unsupported('length ' + value);
  if (m[1]) return { share: Number(m[1]) / 100, px: 0 };
  if (m[2]) return { share: 0, px: Number(m[2]) };
  if (m[3]) return { share: Number(m[3]) / 100, px: (m[4] === '-' ? -1 : 1) * Number(m[5]) };
  return { share: 0, px: 0 };
}

/** Where a picture of `own` size is painted in a box, as object-fit and object-position lay it out: x, y, width, height.
 * @param {[number, number]} own @param {[number, number]} box @param {string} fit @param {string} position */
export function fitted([ow, oh], [w, h], fit, position) {
  const places = words(position);
  if (places.length !== 2) throw unsupported('object-position');
  const at = places.map(parts);
  let pw = w, ph = h;
  if (fit !== 'fill') {
    const least = Math.min(w / ow, h / oh);
    const k = fit === 'cover' ? Math.max(w / ow, h / oh) : fit === 'contain' ? least : fit === 'none' ? 1 : fit === 'scale-down' ? Math.min(1, least) : NaN;
    if (!(k > 0)) throw unsupported('object-fit ' + fit);
    pw = ow * k;
    ph = oh * k;
  }
  return [(w - pw) * at[0].share + at[0].px, (h - ph) * at[1].share + at[1].px, pw, ph];
}

const px = (/** @type {string} */ v) => {
  const m = /^(-?[\d.]+)px$/.exec(v);
  if (!m) throw unsupported('length ' + v);
  return Number(m[1]);
};

/** A computed color as the shader lays it down: premultiplied. @param {string} css */
function ink(css) {
  const hex = /^#(..)(..)(..)$/.exec(css);
  if (hex) return [...hex.slice(1).map(v => parseInt(v, 16) / 255), 1];
  const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(css);
  if (!m) throw unsupported('color ' + css);
  const a = Number(m[4] ?? 1);
  return [...m.slice(1, 4).map(v => Number(v) / 255 * a), a];
}

/** The radii of a box's corners from the top left round, across and down, smaller together where two would meet.
 * @param {string[]} css @param {number} w @param {number} h */
function corners(css, w, h) {
  const r = css.map(v => {
    const [x, y = x] = v.split(' ').map(parts);
    return [x.share * w + x.px, y.share * h + y.px];
  });
  if (r.length !== 4 || !r.every(([x, y]) => x >= 0 && y >= 0)) throw unsupported('radius');
  const most = Math.max(1, (r[0][0] + r[1][0]) / w, (r[3][0] + r[2][0]) / w, (r[0][1] + r[3][1]) / h, (r[1][1] + r[2][1]) / h);
  return r.map(([x, y]) => x && y ? [x / most, y / most] : [0, 0]);
}

/** What a clip-path leaves of a box, in the box's own px: the shader's shape for it, its numbers and how far it reaches.
 * @param {string} css @param {number} w @param {number} h
 * @returns {{ shape: number, rect: number[], radii?: number[][], reach: Rect } | null} */
function cut(css, w, h) {
  if (css === 'none') return null;
  const m = /^(inset|circle|ellipse|polygon)\((.*)\)$/.exec(css);
  if (!m) throw unsupported('clip-path');
  if (m[1] === 'inset') {
    const [sides, round] = m[2].split(' round ');
    const [top, right = top, bottom = top, left = right] = words(sides);
    /** @type {Rect} */
    const rect = [along(left, w), along(top, h), w - along(right, w), h - along(bottom, h)];
    if (!(rect[2] > rect[0] && rect[3] > rect[1])) return { shape: 1, rect: [0, 0, 0, 0], reach: [0, 0, 0, 0] };
    if (!round) return { shape: 2, rect, reach: rect };
    const [across, down = across] = round.split(' / ').map(v => { const [a, b = a, c = a, d = b] = words(v); return [a, b, c, d]; });
    return { shape: 2, rect, radii: corners(across.map((v, i) => v + ' ' + down[i]), rect[2] - rect[0], rect[3] - rect[1]), reach: rect };
  }
  if (m[1] === 'polygon') {
    const [rule, ...rest] = layers(m[2]), odd = rule === 'evenodd';
    const points = (odd ? rest : [rule, ...rest]).map(p => { const [x, y] = words(p); return [along(x, w), along(y, h)]; });
    if (points.length < 3 || points.length > 8) throw unsupported('polygon');
    if (points.length === 3) points.push(points[2]);
    const [xs, ys] = [0, 1].map(i => points.map(p => p[i]));
    return { shape: points.length + (odd ? 8 : 0), rect: points.flat(), reach: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  }
  const [sizes, place = '50% 50%'] = m[2].startsWith('at ') ? ['', m[2].slice(3)] : m[2].split(' at ');
  const [cx, cy] = words(place).map((v, i) => along(v, i ? h : w));
  const near = [Math.min(Math.abs(cx), Math.abs(w - cx)), Math.min(Math.abs(cy), Math.abs(h - cy))];
  const far = [Math.max(Math.abs(cx), Math.abs(w - cx)), Math.max(Math.abs(cy), Math.abs(h - cy))];
  const circle = m[1] === 'circle';
  const [rx, ry = rx] = words(sizes || (circle ? 'closest-side' : 'closest-side closest-side')).map((v, i) =>
    v === 'closest-side' ? (circle ? Math.min(...near) : near[i]) : v === 'farthest-side' ? (circle ? Math.max(...far) : far[i])
      : along(v, circle ? Math.hypot(w, h) / Math.SQRT2 : i ? h : w));
  return { shape: 3, rect: [cx, cy, rx, ry], reach: [cx - rx, cy - ry, cx + rx, cy + ry] };
}

const along = (/** @type {string} */ v, /** @type {number} */ size) => { const p = parts(v); return p.share * size + p.px; };

/** The part of a picture an object-view-box fits to the box, in the picture's own px: corner and size.
 * @param {string} css @param {[number, number]} natural */
function viewed(css, [w, h]) {
  if (css === 'none') return [0, 0, w, h];
  const m = /^(inset|xywh|rect)\(([^()]*)\)$/.exec(css);
  if (!m || / round /.test(m[2])) throw unsupported('object-view-box');
  const [a, b = a, c = a, d = b] = words(m[2]);
  const box = m[1] === 'xywh' ? [along(a, w), along(b, h), along(c, w), along(d, h)]
    : m[1] === 'rect' ? [along(d, w), along(a, h), along(b, w) - along(d, w), along(c, h) - along(a, h)]
      : [along(d, w), along(a, h), w - along(d, w) - along(b, w), h - along(a, h) - along(c, h)];
  if (!(box[2] > 0 && box[3] > 0)) throw unsupported('object-view-box');
  return box;
}

/** Where a mask's image lies over a box, which it has to cover by itself: x, y, width, height.
 * @param {string} size @param {string} position @param {number} w @param {number} h */
function tiled(size, position, w, h) {
  const [across, down = 'auto'] = words(size), at = words(position).map(parts), own = [across, down].map((v, i) => v === 'auto' ? [w, h][i] : along(v, [w, h][i]));
  const from = own.map((v, i) => ([w, h][i] - v) * at[i].share + at[i].px);
  if (at.length !== 2 || own.some((v, i) => from[i] > 1e-3 || from[i] + v < [w, h][i] - 1e-3)) throw unsupported('mask-size');
  return [...from, ...own];
}

/** A mask of gradients over a box: what each layer is, and the shader's rows for them.
 * @param {string} css @param {string} meets @param {string[]} tile @param {number} bw @param {number} bh @param {number} frame how far inside
 * the box the shader's begins @param {number[]} unit its pixels to one px, across and down */
function masks(css, meets, tile, bw, bh, frame, unit) {
  const images = css === 'none' ? [] : layers(css), ways = layers(meets).map(v => MEETS.indexOf(v)), [sizes, places] = tile.map(layers);
  if (images.length > MASKS || ways.includes(-1) || /round|space/.test(tile[2] ?? '')) throw unsupported('mask');
  /** @type {number[]} */
  const kinds = [];
  /** @type {number[]} */
  const rows = [];
  images.forEach((image, i) => {
    const m = /^(linear|radial)-gradient\((.*)\)$/.exec(image);
    if (!m) throw unsupported('mask');
    const [left, top, w, h] = tiled(sizes[i % sizes.length], places[i % places.length], bw, bh);
    const said = layers(m[2]), about = /^(?:rgba?|transparent)/.test(said[0]) ? '' : String(said.shift());
    /** @type {number[]} */
    let place;
    let length; // of one from its start to its end, in px
    if (m[1] === 'linear') {
      const turn = /^(-?[\d.]+)deg$/.exec(about)?.[1] ?? { '': 180, 'to bottom': 180, 'to top': 0, 'to left': 270, 'to right': 90 }[about];
      if (turn === undefined) throw unsupported('gradient ' + about);
      const x = Math.sin(Number(turn) * Math.PI / 180), y = -Math.cos(Number(turn) * Math.PI / 180);
      length = Math.abs(w * x) + Math.abs(h * y);
      place = [x / length / unit[0], y / length / unit[1], 0.5 - ((left + w / 2 - frame) * x + (top + h / 2 - frame) * y) / length, 0];
    } else {
      const [size, centre = '50% 50%'] = about.startsWith('at ') ? ['', about.slice(3)] : about.split(' at ');
      const [cx, cy] = words(centre).map((v, k) => along(v, k ? h : w));
      const near = [Math.min(cx, w - cx), Math.min(cy, h - cy)], far = [Math.max(cx, w - cx), Math.max(cy, h - cy)];
      const round = /^circle\b/.test(size), how = size.replace(/^(?:circle|ellipse) ?/, '') || 'farthest-corner';
      const r = how === 'closest-side' ? (round ? [Math.min(...near), Math.min(...near)] : near)
        : how === 'farthest-side' ? (round ? [Math.max(...far), Math.max(...far)] : far)
          : how === 'farthest-corner' ? (round ? [Math.hypot(...far), Math.hypot(...far)] : far.map(v => v * Math.SQRT2))
            : words(how).map((v, k) => along(v, k ? h : w));
      if (r.length === 1) r.push(r[0]);
      if (!(r[0] > 0 && r[1] > 0)) throw unsupported('gradient');
      length = r[0];
      place = [(left + cx - frame) * unit[0], (top + cy - frame) * unit[1], 1 / (r[0] * unit[0]), 1 / (r[1] * unit[1])];
    }
    const stops = said.map(one => {
      const s = /^(rgba?\([^)]*\))(?: (-?[\d.]+)(%|px))?$/.exec(one);
      if (!s) throw unsupported('gradient stop');
      return { alpha: ink(s[1])[3], at: s[2] === undefined ? NaN : s[3] === '%' ? Number(s[2]) / 100 : Number(s[2]) / length };
    });
    if (stops.length < 2 || stops.length > 4) throw unsupported('gradient');
    // Those said without a place lie evenly between the ones that have one, and none lies before the one it follows.
    if (Number.isNaN(stops[0].at)) stops[0].at = 0;
    if (Number.isNaN(stops[stops.length - 1].at)) stops[stops.length - 1].at = 1;
    for (let k = 1, most = stops[0].at; k < stops.length; k++) if (!Number.isNaN(stops[k].at)) most = stops[k].at = Math.max(most, stops[k].at);
    for (let k = 1; k < stops.length; k++) if (Number.isNaN(stops[k].at)) {
      const next = stops.findIndex((s, n) => n > k && !Number.isNaN(s.at));
      stops[k].at = stops[k - 1].at + (stops[next].at - stops[k - 1].at) / (next - k + 1);
    }
    while (stops.length < 4) stops.push(stops[stops.length - 1]);
    kinds.push((m[1] === 'linear' ? 1 : 2) + 4 * ways[i % ways.length]);
    rows.push(...place, ...stops.map(s => s.at), ...stops.map(s => s.alpha));
  });
  return { kinds: filled(kinds, MASKS), rows: filled(rows, 12 * MASKS) };
}

/** A box's shadows, the first of them on top; those cast inside it lie under the picture. @param {string} css */
function shadows(css) {
  return (css === 'none' ? [] : layers(css)).map(one => {
    const m = /^(rgba?\([^)]*\)) (\S+) (\S+) (\S+) (\S+)( inset)?$/.exec(one);
    if (!m) throw unsupported('box-shadow');
    return { ink: ink(m[1]), x: px(m[2]), y: px(m[3]), blur: px(m[4]) / 2, spread: px(m[5]), inset: !!m[6] };
  }).filter(s => s.ink[3] > 0);
}

/** A filter as rows of four, and how far beyond itself it draws a picture. @param {string} css
 * @param {(x: number, y: number) => number[]} turned an offset in the box, on the stage
 * @param {number} scale the stage's pixels to one of the box's px; NaN where that is not one number */
function effects(css, turned, scale) {
  /** @type {number[]} */
  const rows = [];
  let reach = 0;
  for (const op of css === 'none' ? [] : words(css)) {
    const shadow = /^drop-shadow\((rgba?\([^)]*\)) (\S+) (\S+) (\S+)\)$/.exec(op), blur = /^blur\((\S+)\)$/.exec(op);
    if (shadow) {
      const [x, y] = turned(px(shadow[2]), px(shadow[3])), sigma = px(shadow[4]) * scale, color = ink(shadow[1]);
      rows.push(DROP_SHADOW, x, y, sigma, ...color);
      reach += Math.ceil(Math.max(Math.abs(x), Math.abs(y)) + 3 * sigma + 2);
      continue;
    }
    if (blur) {
      const sigma = px(blur[1]) * scale;
      if (sigma === 0) continue;
      rows.push(BLUR, sigma, 0, 0);
      reach += Math.ceil(3 * sigma + 2);
      continue;
    }
    const m = /^([a-z-]+)\((-?(?:\d*\.)?\d+)(deg)?\)$/.exec(op);
    const id = m && FILTERS.indexOf(m[1]) + 1;
    if (!m || !id || (id === 5) !== !!m[3]) throw unsupported('filter');
    const v = Number(m[2]), a = v * Math.PI / 180;
    rows.push(id, v, id === 5 ? Math.cos(a) : 0, id === 5 ? Math.sin(a) : 0);
  }
  if (rows.length > 4 * EFFECTS || !Number.isFinite(reach)) throw unsupported('filter');
  return { rows: filled(rows, 4 * EFFECTS), reach };
}

/** To a whole one, a half up, as the browser's layout does; what a sum of fractions leaves out of a half is still one. */
const whole = (/** @type {number} */ v) => Math.floor(v + 0.501);
/** @param {number[]} values @param {number} length */
const filled = (values, length) => values.concat(Array(length - values.length).fill(0));
/** @param {number[]} a @param {number[]} b */
const shared = (a, b) => a.map((v, i) => i < 2 ? Math.max(v, b[i]) : Math.min(v, b[i]));
/** @param {number[]} a @param {number} by */
const grown = (a, by) => a.map((v, i) => i < 2 ? v - by : v + by);

/** One clip at one frame, as the numbers of the shader's Look; null when nothing of it is to be seen.
 * @param {Looks} layer @param {number} raster delivery pixels to one of the stage's @param {[number, number]} delivery its size
 * @returns {number[] | null} */
export function metalLook(layer, raster, delivery) {
  const { matrix: [a, b, c, d], natural, still, opacity, border, outline } = layer;
  let { matrix: [, , , , e, f], box: [w, h] } = layer;
  const sx = Math.hypot(a, b), sy = Math.hypot(c, d);
  if (!(w > 0 && h > 0 && natural[0] > 0 && natural[1] > 0)) throw unsupported('size');
  if (!(sx * w * raster > 0.01 && sy * h * raster > 0.01) || !(opacity > 0)) return null;
  // Turned, mirrored and sized, each side its own way, but never slanted: distances in the box are then the picture's.
  if (Math.abs(a * c + b * d) > 1e-4 * sx * sy) throw unsupported('slant');
  const straight = Math.abs(b) <= 1e-6 * sx && Math.abs(c) <= 1e-6 * sy;
  const turn = straight ? [Math.sign(a), 0, 0, Math.sign(d)] : [a / sx, b / sx, c / sy, d / sy];
  const [xx, xy, yx, yy] = turn;
  const blend = BLENDS.indexOf(layer.blend);
  if (blend < 0) throw unsupported('blend');
  const cutting = cut(layer.clip ?? 'none', w, h);
  const mask = masks(layer.mask ?? 'none', layer.meets ?? 'add', layer.tile ?? ['auto', '0% 0%'], w, h, border?.width ?? 0, [sx * raster, sy * raster]);
  let radii = corners(layer.radius ?? ['0px', '0px', '0px', '0px'], w, h);
  // A border takes its room from the picture: the picture's box is what it leaves, and it a stroke around that.
  const frame = border?.width ?? 0;
  if (frame) {
    if (outline || !(w > 2 * frame && h > 2 * frame) || radii.some(r => r.some(v => v > 0 && v <= frame))) throw unsupported('border');
    radii = radii.map(r => r.map(v => Math.max(0, v - frame)));
    [e, f, w, h] = [e + (a + c) * frame, f + (b + d) * frame, w - 2 * frame, h - 2 * frame];
  }
  const round = radii.some(r => r[0] > 0);
  const unit = [sx * raster, sy * raster], origin = [e * raster, f * raster], box = [w, h];
  const edge = [0, 1].map(i => whole(box[i]) * unit[i]);
  // Inside its box the browser puts a picture on whole pixels of the page: a photo's two corners, footage's corner
  // and size.
  const view = viewed(layer.view ?? 'none', natural);
  const kept = fitted([view[2], view[3]], [w, h], layer.fit, layer.position), k = [kept[2] / view[2], kept[3] / view[3]];
  const laid = [kept[0] - view[0] * k[0], kept[1] - view[1] * k[1], natural[0] * k[0], natural[1] * k[1]];
  const from = [0, 1].map(i => whole(laid[i]));
  const size = [0, 1].map(i => still ? whole(laid[i] + laid[i + 2]) - from[i] : whole(laid[i + 2]));
  if (!(size[0] > 0 && size[1] > 0)) return null;
  const picture = [0, 1, 2, 3].map(i => (i < 2 ? from[i] : size[i - 2]) * unit[i % 2]);
  const crop = [0, 0, ...edge];
  // A smaller photo comes from between two of its halvings, the sharper one favored; one cut by its box from the
  // photo itself. Both are the browser's ways.
  const hidden = [0, 1].some(i => from[i] < 0 || from[i] + size[i] > whole(box[i]));
  const lod = still && !hidden ? Math.max(0, Math.log2(Math.max(natural[0] / picture[2], natural[1] / picture[3])) - 0.475) : 0;
  if (straight && !still) for (const i of [0, 1]) {
    // Footage is a surface of its own to the browser, whose corner it puts on a whole pixel of the stage. Its box
    // cuts it there, keeping every pixel it touches.
    const along = i ? yy : xx, side = round ? edge[i] : box[i] * unit[i];
    const near = origin[i] + Math.min(0, along * side), far = near + side;
    const corner = origin[i] + Math.min(along * picture[i], along * (picture[i] + picture[i + 2]));
    if (!layer.deep) picture[i] += (Math.floor(corner + 0.5) - corner) * along;
    const ends = [Math.floor(near + 1e-3), Math.ceil(far - 1e-3)].map(v => (v - origin[i]) * along);
    crop[i] = Math.min(...ends);
    crop[i + 2] = Math.max(...ends);
  }
  if (!straight && !still) for (const i of [0, 1]) {
    // Turned footage is drawn upright first, at its size, and put on whole pixels there.
    picture[i] = Math.floor(picture[i] + 0.5);
    if (hidden && !round) crop[i + 2] = Math.ceil(crop[i + 2] - 1e-3);
  }
  const [ox, oy] = origin;

  // How far what it paints reaches: the picture, a stroke around it, shadows behind it.
  const paint = [...crop];
  const reach = (/** @type {number[]} */ r) => r.forEach((v, i) => { paint[i] = (i < 2 ? Math.min : Math.max)(paint[i], v); });
  const ring = frame ? { from: 0, to: frame, color: border?.color ?? '' }
    : outline ? { from: whole(outline.offset), to: whole(outline.offset) + Math.floor(outline.width), color: outline.color } : null;
  const line = ring ? [ring.from * unit[0], ring.from * unit[1], ring.to * unit[0], ring.to * unit[1]] : [0, 0, 0, 0];
  if (ring) reach([-line[2], -line[3], edge[0] + line[2], edge[1] + line[3]]);
  const cast = shadows(layer.shadow ?? 'none');
  if (still && cast.some(s => s.inset)) throw unsupported('inner shadow');
  const behind = cast.filter(s => !s.inset);
  const even = Math.abs(sx - sy) <= 1e-4 * sx ? unit[0] : NaN;
  if (behind.length > SHADOWS || (behind.length && !(even > 0))) throw unsupported('box-shadow');
  const shade = behind.flatMap(s => {
    const [x, y, blur, spread] = [s.x, s.y, s.blur, s.spread + frame].map(v => v * even), out = spread + 3 * blur;
    reach([x - out, y - out, edge[0] + x + out, edge[1] + y + out]);
    return [x, y, blur, spread, ...s.ink];
  });
  const filter = effects(layer.filter, (x, y) => [xx * x * unit[0] + yx * y * unit[1], xy * x * unit[0] + yy * y * unit[1]], even);

  /** The whole pixels of the stage that a part of the box touches. @param {number[]} part @param {number} [margin] and how many round them */
  const onStage = ([l, t, r, b], margin = 1) => {
    const points = [[l, t], [r, t], [l, b], [r, b]].map(([x, y]) => [ox + xx * x + yx * y, oy + xy * x + yy * y]);
    const ends = [0, 1].map(i => points.map(p => p[i]));
    return [...ends.map(v => Math.floor(Math.min(...v) + 1e-3) - margin), ...ends.map(v => Math.ceil(Math.max(...v) - 1e-3) + margin)];
  };
  const shape = cutting && {
    kind: cutting.shape,
    rect: cutting.rect.map((v, i) => (cutting.shape === 3 && i > 1 ? v : v - frame) * unit[i % 2]),
    radii: [0, 1].flatMap(i => cutting.radii?.map(r => r[i] * unit[i]) ?? []),
    reach: cutting.reach.map((v, i) => (v - frame) * unit[i % 2]),
  };
  if (shape && cutting?.shape === 2 && !cutting.radii && straight && !still) {
    // Straight sides cut footage as its box does: they keep every pixel they touch.
    const ends = [0, 1].map(i => {
      const along = i ? yy : xx, at = [shape.rect[i], shape.rect[i + 2]].map(v => origin[i] + along * v).sort((p, q) => p - q);
      return [Math.floor(at[0] + 1e-3), Math.ceil(at[1] - 1e-3)].map(v => (v - origin[i]) * along).sort((p, q) => p - q);
    });
    shape.rect = [ends[0][0], ends[1][0], ends[0][1], ends[1][1]];
    shape.kind = 1;
  }
  const all = grown(onStage(paint), filter.reach);
  let bounds = shared(all, [0, 0, ...delivery]);
  if (shape) bounds = shared(bounds, onStage(shape.reach));
  if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) return null;
  const inside = filter.reach ? shared(all, grown(bounds, filter.reach)) : bounds, core = shared(onStage(paint, 0), inside);
  if (core[2] <= core[0] || core[3] <= core[1]) return null;

  /** @type {Record<typeof ROWS[number], number[]>} */
  const rows = {
    turn,
    at: [-(xx * ox + xy * oy), -(yx * ox + yy * oy), ...edge],
    picture,
    crop,
    source: [still ? 1 : 0, lod, straight && !still ? 1 : 0, 0],
    style: [Math.min(1, opacity), blend, shape?.kind ?? 0, (round ? 1 : 0) + (frame ? 2 : 0)],
    bounds,
    inside,
    core,
    rx: radii.map(r => r[0] * unit[0]),
    ry: radii.map(r => r[1] * unit[1]),
    line,
    lineInk: ring ? ink(ring.color) : [0, 0, 0, 0],
    masks: mask.kinds,
  };
  const values = [...ROWS.flatMap(name => rows[name]), ...filled(shade, 8 * SHADOWS),
    ...filled(shape ? [...shape.rect, ...shape.radii] : [], CUT), ...mask.rows, ...filter.rows];
  if (values.length !== LOOK || !values.every(Number.isFinite)) throw unsupported('look');
  return values;
}

/** What a clip has behind it, as the shader draws it: a small picture over the stage, `blur`red or of one `ink`, `clear`
 * where the clip lies plainly on it, and the look that lays it down. A clip that covers it any other way shows through
 * `together` with it: at that opacity, by that blend. Null when nothing of it is to be seen.
 * @param {Behind} behind @param {{ opacity: number, blend: string }} clip @param {number} raster @param {[number, number]} delivery
 * @returns {{ size: [number, number], look: number[], blur?: number, ink?: number[], clear?: number[], together?: [number, number] } | null} */
export function metalBehind({ w, h, plain, clear, reach = 0, color, stage, filter }, { opacity, blend }, raster, delivery) {
  const grouped = !plain && (opacity < 1 || blend !== 'normal');
  if (!(opacity > 0)) return null;
  const look = metalLook({ still: true, natural: [w, h], box: stage, matrix: [1, 0, 0, 1, 0, 0], fit: 'fill', position: '50% 50%',
    opacity: grouped ? 1 : opacity, blend: grouped ? 'normal' : blend, filter: color ? 'none' : filter }, raster, delivery);
  if (!look || !BLENDS.includes(blend)) throw unsupported('fill');
  return { size: [w, h], look, ...(color ? { ink: ink(color) } : { blur: reach }), ...(clear ? { clear } : {}), ...(grouped ? { together: [opacity, BLENDS.indexOf(blend)] } : {}) };
}

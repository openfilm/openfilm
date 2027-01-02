// @ts-check
/**
 * A grade some of whose layers work in a part of the picture alone (SPEC.md `--of-place`). One table cannot say it: what a
 * color becomes goes by where it is. So the grade is taken apart at those layers, a table for each part, and a point of
 * the picture goes through them one after another, through a layer with a place for as much as the place has there:
 *
 *   c = T0(picture)              what comes before the first layer with a place, the footage's input with it
 *   c = mix(c, T1(c), place)     that layer
 *   c = T2(c)                    the layers over it that work everywhere, if any, up to the next one with a place
 *   …                            and at the end what is left, the output and what comes after it: the screen's color
 *
 * Between the tables a color is kept as the ordinary picture's value that would be as light (its input run on greys,
 * backwards, a channel at a time), not in the working space itself: so the first and the last table bend hardly anything
 * and a table says them closely. `lo` and `hi`: the part of that each table spans.
 *
 * One more table is the grade without those layers, from the picture to the screen at once (`base`): where no place is,
 * the picture is as it would be without them, to the last digit; elsewhere it is that and what the parts say the layers
 * add to it, so that the little three tables one after another are off by falls out.
 *
 * Pure: no files, no DOM; the page's worker and Node use it.
 */
import { roleOf } from './chain.mjs';
import { isOff } from './edit.mjs';
import { keyOf, keyWeight } from './key.mjs';
import { changeOf, gradeAt, movingGrade } from './moving.mjs';
import { intoWorking, leftOut, outOfWorking } from './page-grade.mjs';

/** @typedef {{ name: string, url?: string, own?: number, placed?: number, text: string | null }} PlacedFile a file of the grade (chain.mjs movingChain's `then`, with its text) */
/** @typedef {{ place: number | null, lo: number[], hi: number[] }} PlacedStage one table of it: the number of the layer whose place it goes by (null: everywhere) */
/** @typedef {{ size: number, data: Float32Array<ArrayBuffer>, stages: PlacedStage[], view: boolean }} PlacedGrade `data`: the tables one after another, each `size`³ points, `base` after them; `view`: the last says how much each color counts for, not a color, and there is no base */

/** How finely a table's span is chosen (so that a slider dragged does not have every table after it made anew), and how much wider it is while the color moves: a moment between two tables may be a little outside either. */
const SPAN = 16, ROOM = 0.06;
const POINTS = 2048;

/** Between the working space and the value of an ordinary picture as light as that. @param {((v: Float64Array) => void) | null} into the input, on a triple */
function shaperOf(into) {
  if (!into) return { enc: (/** @type {number} */ c) => c, dec: (/** @type {number} */ e) => e };
  const at = new Float64Array(POINTS + 1), v = new Float64Array(3);
  for (let i = 0; i <= POINTS; i++) { v[0] = v[1] = v[2] = i / POINTS; into(v); at[i] = Math.max(v[1], i ? at[i - 1] + 1e-7 : -Infinity); }
  /* past black and white it goes on as steeply as it got there */
  const low = (at[1] - at[0]) * POINTS, high = (at[POINTS] - at[POINTS - 1]) * POINTS;
  return {
    dec(/** @type {number} */ e) {
      if (e <= 0) return at[0] + e * low;
      if (e >= 1) return at[POINTS] + (e - 1) * high;
      const x = e * POINTS, i = Math.min(POINTS - 1, Math.floor(x));
      return at[i] + (at[i + 1] - at[i]) * (x - i);
    },
    enc(/** @type {number} */ c) {
      if (!(c > at[0])) return (c - at[0]) / low;
      if (c >= at[POINTS]) return 1 + (c - at[POINTS]) / high;
      let lo = 0, hi = POINTS;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at[mid] <= c) lo = mid; else hi = mid; }
      return (lo + (c - at[lo]) / (at[hi] - at[lo])) / POINTS;
    },
  };
}

/** Tables made last, of what does not move: the input and the output are the same while a layer between them is changed. @type {Map<string, Float32Array>} */
const kept = new Map();
const KEPT = 12;

/**
 * A grade with layers that have a place, to be baked at any of its moments. `picture`: a still's (what the screen shows
 * already: no input and output, page-grade.mjs). `view`: a layer's number, for how much each color counts for in it in
 * place of the picture (an editor showing what it works on).
 * @param {readonly PlacedFile[]} files @param {{ size?: number, picture?: boolean, view?: number | null }} [how]
 * @returns {{ size: number, at: (now: import('./moving.mjs').ColorNow) => PlacedGrade }}
 */
export function placedGrade(files, { size = 33, picture = false, view = null } = {}) {
  let used = picture ? files.filter((f) => !leftOut(f.name)) : [...files];
  const seen = view == null ? -1 : used.findIndex((f) => f.placed === view);
  if (seen >= 0) used = used.slice(0, seen + 1);
  /* put out, a layer with a place is no part of it */
  used = used.filter((f, i) => i === seen || f.placed == null || !isOff(f.text));
  const input = !picture && used[0] && roleOf(used[0].url ?? used[0].name) === 'input' ? changeOf(gradeAt([used[0]], {})[0]) : null;
  const three = [0, 0, 0];
  const into = picture ? (/** @type {Float64Array} */ v) => { intoWorking(v[0], v[1], v[2], three); v[0] = three[0]; v[1] = three[1]; v[2] = three[2]; } : input;
  const { enc, dec } = shaperOf(into);
  const moves = used.some((f) => f.own != null);
  /** The files of each part. @type {{ place: number | null, files: PlacedFile[] }[]} */
  const parts = [{ place: null, files: [] }];
  for (const f of used) {
    if (f.placed != null) parts.push({ place: f.placed, files: [f] });
    else if (parts.length > 1 && parts[parts.length - 1].place != null) parts.push({ place: null, files: [f] });
    else parts[parts.length - 1].files.push(f);
  }
  /* the last one is the screen's color, whatever is in it */
  if (seen < 0 && (parts.length === 1 || parts[parts.length - 1].place != null)) parts.push({ place: null, files: [] });
  const last = parts.length - 1;

  /** Part `i` as a table over `lo`–`hi`, its colors kept as they are between tables. */
  const bake = (/** @type {number} */ i, /** @type {number[]} */ lo, /** @type {number[]} */ hi, /** @type {import('./moving.mjs').ColorNow} */ now) => {
    const part = parts[i], still = !part.files.some((f) => f.own != null);
    const name = still ? JSON.stringify([size, picture, i === 0, i === last, seen >= 0, parts.length === 1, lo, hi, used[0]?.text, part.files.map((f) => [f.name, f.text])]) : '';
    const had = name ? kept.get(name) : null;
    if (had) { kept.delete(name); kept.set(name, had); return had; }
    const viewed = seen >= 0 && i === last, key = viewed ? keyOf(part.files[0].text) : null, weight = key ? keyWeight(key) : null;
    /** @type {((v: Float64Array) => void)[]} */
    const run = [];
    if (i === 0 && picture && into) run.push(into);
    let working = true;
    if (!viewed) {
      for (const step of gradeAt(part.files, now)) {
        const change = changeOf(step);
        if (!change) continue;
        /* what is made for the screen, on a still: on the picture as shown */
        if (picture && working && !step.layer) { run.push(outOfWorking); working = false; }
        run.push(change);
      }
      if (picture && i === last && working) run.push(outOfWorking);
    }
    const data = new Float32Array(size ** 3 * 3), v = new Float64Array(3);
    const axis = [0, 1, 2].map((c) => Float64Array.from({ length: size }, (_, k) => { const e = lo[c] + ((hi[c] - lo[c]) * k) / (size - 1); return i === 0 ? e : dec(e); }));
    let n = 0;
    for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
      v[0] = axis[0][r]; v[1] = axis[1][g]; v[2] = axis[2][b];
      if (viewed) { const k = weight ? weight(v[0], v[1], v[2]) : 1; data[n++] = k; data[n++] = k; data[n++] = k; continue; }
      for (const change of run) change(v);
      for (let c = 0; c < 3; c++) data[n++] = i < last || seen >= 0 ? enc(v[c]) : picture ? Math.min(1, Math.max(0, v[c])) : v[c];
    }
    if (name) { kept.set(name, data); if (kept.size > KEPT) kept.delete(/** @type {string} */ (kept.keys().next().value)); }
    return data;
  };

  /* without the layers that have a place */
  const plain = files.filter((f) => f.placed == null), base = seen < 0 ? movingGrade(plain, { size, picture, hsl: false }) : null;
  const plainName = plain.some((f) => f.own != null) ? '' : JSON.stringify(['base', size, picture, plain.map((f) => [f.name, f.text])]);
  const baseAt = (/** @type {import('./moving.mjs').ColorNow} */ now) => {
    const had = kept.get(plainName);
    if (had) { kept.delete(plainName); kept.set(plainName, had); return had; }
    const made = /** @type {NonNullable<typeof base>} */ (base).at(now);
    if (plainName) kept.set(plainName, made);
    return made;
  };

  return {
    size,
    at(now) {
      let lo = [0, 0, 0], hi = [1, 1, 1];
      /** @type {PlacedStage[]} */
      const stages = [];
      const data = new Float32Array(size ** 3 * 3 * (parts.length + (base ? 1 : 0)));
      parts.forEach((part, i) => {
        const table = bake(i, lo, hi, now);
        data.set(table, i * size ** 3 * 3);
        stages.push({ place: part.place, lo, hi });
        if (i === last) return;
        /* what may come to the next one: what this gives, and what it was where this has none of the picture */
        const least = part.place == null ? [Infinity, Infinity, Infinity] : [...lo], most = part.place == null ? [-Infinity, -Infinity, -Infinity] : [...hi];
        for (let n = 0; n < table.length; n++) { const c = n % 3; if (table[n] < least[c]) least[c] = table[n]; if (table[n] > most[c]) most[c] = table[n]; }
        const room = moves ? ROOM : 0;
        lo = least.map((v) => Math.floor((v - room) * SPAN) / SPAN);
        hi = most.map((v, c) => Math.max(lo[c] + 1 / SPAN, Math.ceil((v + room) * SPAN) / SPAN));
      });
      if (base) data.set(baseAt(now), parts.length * size ** 3 * 3);
      return { size, data, stages, view: seen >= 0 };
    },
  };
}

/**
 * A color of the picture through such a grade, as the page's own drawing has it (video-lut.mjs): `places`, how much of
 * each layer's place is there, by its number.
 * @param {PlacedGrade} grade @param {readonly number[]} rgb @param {Record<number, number>} places @returns {number[]}
 */
export function throughPlaced({ size, data, stages, view }, rgb, places) {
  const look = (/** @type {readonly number[]} */ at, /** @type {number} */ i, /** @type {readonly number[]} */ lo, /** @type {readonly number[]} */ hi) => {
    const x = at.map((v, c) => Math.min(1, Math.max(0, (v - lo[c]) / (hi[c] - lo[c]))) * (size - 1));
    const from = x.map((v) => Math.min(size - 2, Math.floor(v))), k = x.map((v, c) => v - from[c]);
    const out = [0, 0, 0];
    for (let n = 0; n < 8; n++) {
      const w = [0, 1, 2].reduce((m, c) => m * ((n >> c) & 1 ? k[c] : 1 - k[c]), 1);
      const p = 3 * (i * size ** 3 + (from[0] + (n & 1)) + size * (from[1] + ((n >> 1) & 1) + size * (from[2] + ((n >> 2) & 1))));
      for (let c = 0; c < 3; c++) out[c] += w * data[p + c];
    }
    return out;
  };
  const through = (/** @type {Record<number, number>} */ much) => stages.reduce((at, { place, lo, hi }, i) => {
    const out = look(at, i, lo, hi), m = place == null ? 1 : much[place] ?? 0;
    return view && i === stages.length - 1 ? out.map((v) => v * m) : at.map((v, c) => v + (out[c] - v) * m);
  }, [...rgb]);
  if (view) return through(places);
  const base = look(rgb, stages.length, [0, 0, 0], [1, 1, 1]);
  if (!stages.some(({ place }) => place != null && places[place])) return base;
  const none = through({});
  return through(places).map((v, c) => base[c] + v - none[c]);
}

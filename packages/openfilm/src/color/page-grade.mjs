// @ts-check
/**
 * A grade on a picture the browser draws: a page clip or a still graded by `--of-lut` (SPEC.md). Its picture is what
 * the screen shows already (sRGB), so the grade's input and output (`in-*`, `out-*`: a camera's footage into ACEScct
 * and ACEScct to the screen, chain.mjs) are not applied: its layers work in ACEScct as on a video, reached from the
 * picture by the sRGB curve and ACEScct's own (no change of primaries), and back; what comes after an output (a
 * filter, a LUT made for the screen) works on the picture as shown, as on a video.
 *
 * Drawn as an SVG filter (filterMarkup), the same in a preview and an export, both drawn by the browser: what a grade
 * does is put in steps, each a curve on each channel (feComponentTransfer, a table of 256) or a mix of the channels
 * (feColorMatrix), and the steps of OpenFilm's own operations are exact (a grading layer's sliders, wheels and curves,
 * a balance, a filter: curves per channel, and a saturation between them). One that mixes the channels otherwise (hue
 * curves, a 3D LUT, a film output) cannot be drawn so: it is left out, and said (`skipped`). A still that has one is
 * drawn through its whole grade baked into a cube instead (pictureCube; the film's video-lut.mjs).
 *
 * The tables are 8-bit on the chip, so a curve's output between two mixes is stretched over its own range first and
 * the mix after it takes it back: a table keeps its 256 steps for the values it gives.
 */
import { parseColorTransform } from './ctf.mjs';
import { compile } from './ops.mjs';
import { HSL_COLORS, hslOf } from './adjust.mjs';
import { roleOf } from './chain.mjs';

/** @typedef {import('./ctf.mjs').ColorOp} ColorOp */
/** @typedef {(v: Float64Array) => void} Step a change of an RGB triple, in place */
/** @typedef {{ kind: 'curve', f: Step } | { kind: 'mix', m: number[] }} Atom a curve on each channel, or a 3 × 4 mix (rows r, g, b: three weights and an offset) */
/** @typedef {{ kind: 'table', tables: [number[], number[], number[]] } | { kind: 'mix', m: number[] }} Stage a step of the filter: 256 values a channel (0–1 in, 0–1 out), or a mix of the channels (3 × 4) */

/** How many values a table has: one for each 8-bit input, so the browser's own table reads them with nothing between. */
export const TABLE = 256;

const LUMA = [0.2126, 0.7152, 0.0722];
const MAX = Number.MAX_VALUE;

/* the picture's values into ACEScct, and back */
const fromSrgb = (/** @type {number} */ v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (/** @type {number} */ v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const toCct = (/** @type {number} */ x) => (x <= 0.0078125 ? 10.5402377416545 * x + 0.0729055341958355 : (Math.log2(x) + 9.72) / 17.52);
const fromCct = (/** @type {number} */ y) => (y <= 0.155251141552511 ? (y - 0.0729055341958355) / 10.5402377416545 : 2 ** (y * 17.52 - 9.72));
const clamp01 = (/** @type {number} */ v) => (v > 0 ? (v < 1 ? v : 1) : 0);

/** A picture's values (as shown, sRGB) in ACEScct, where a grade's layers work on it: its own measure of a grade's working space. @param {number} r @param {number} g @param {number} b @param {number[] | Float64Array} out */
export const intoWorking = (r, g, b, out) => { out[0] = toCct(fromSrgb(clamp01(r))); out[1] = toCct(fromSrgb(clamp01(g))); out[2] = toCct(fromSrgb(clamp01(b))); };

/** An RGB triple of a grade's working space (ACEScct) back as the screen shows it, in place. @param {Float64Array | number[]} v */
export const outOfWorking = (v) => { for (let c = 0; c < 3; c++) v[c] = toSrgb(Math.max(0, fromCct(v[c]))); };

/** @type {Atom} */
const INTO = { kind: 'curve', f: (v) => { for (let c = 0; c < 3; c++) v[c] = toCct(fromSrgb(clamp01(v[c]))); } };
/** @type {Atom} */
const OUT_OF = { kind: 'curve', f: outOfWorking };

/** A saturation with Rec.709 luma (OCIO's) as a mix. @param {number} s @returns {Atom} */
const saturation = (s) => ({
  kind: 'mix',
  m: [0, 1, 2].flatMap((row) => [...LUMA.map((w, col) => (1 - s) * w + (row === col ? s : 0)), 0]),
});
/** A clamp of each channel. @param {number} lo @param {number} hi @returns {Atom} */
const clamp = (lo, hi) => ({ kind: 'curve', f: (v) => { for (let c = 0; c < 3; c++) v[c] = Math.min(Math.max(v[c], lo), hi); } });
/** An op as one curve on each channel (its own step). @param {ColorOp} op @returns {Atom} */
const curveOf = (op) => {
  const run = compile([op]);
  const out = [0, 0, 0];
  return { kind: 'curve', f: (v) => { run(v[0], v[1], v[2], out); v[0] = out[0]; v[1] = out[1]; v[2] = out[2]; } };
};

/** Whether an op changes each channel by itself alone: tried on values far apart. @param {ColorOp} op */
function onEachChannel(op) {
  const run = compile([op]);
  const a = [0, 0, 0], b = [0, 0, 0];
  const tries = [[0.1, 0.5, 0.9], [0.9, 0.2, 0.4], [0.3, 0.8, 0.05], [0.6, 0.6, 0.6], [0.02, 0.97, 0.5]];
  for (const [r, g, bl] of tries) {
    run(r, g, bl, a);
    for (const [c, x] of [[0, r], [1, g], [2, bl]]) {
      run(x, x, x, b);
      if (Math.abs(a[c] - b[c]) > 1e-6) return false;
    }
  }
  return true;
}

/**
 * An op as curves and mixes, in order; null when it mixes the channels in a way these cannot draw.
 * @param {ColorOp} op @returns {Atom[] | null}
 */
function atomsOf(op) {
  if (op.type === 'keyed') return null;
  if (op.type === 'matrix') {
    const m = /** @type {number[]} */ (op.matrix), o = /** @type {number[]} */ (op.offset);
    return [{ kind: 'mix', m: [m[0], m[1], m[2], o[0], m[3], m[4], m[5], o[1], m[6], m[7], m[8], o[2]] }];
  }
  if (op.type === 'gradingPrimary' && op.saturation !== 1) {
    /* each channel moved, then the saturation, then the clamp (and the other way round when inverse) */
    const each = curveOf({ ...op, saturation: 1, clampBlack: -MAX, clampWhite: MAX });
    const lo = /** @type {number} */ (op.clampBlack), hi = /** @type {number} */ (op.clampWhite);
    if (op.inverse) return [clamp(lo, hi), saturation(1 / (op.saturation || 1)), each];
    return [each, saturation(/** @type {number} */ (op.saturation)), clamp(lo, hi)];
  }
  if (op.type === 'cdl' && op.saturation !== 1) {
    const clamps = op.style === 'Fwd' || op.style === 'Rev';
    const each = curveOf({ ...op, saturation: 1 });
    const sat = /** @type {number} */ (op.saturation);
    if (op.style === 'Rev' || op.style === 'RevNoClamp') {
      return [...(clamps ? [clamp(0, 1)] : []), saturation(1 / Math.max(Math.fround(sat), Math.fround(1e-2))), each];
    }
    return [each, saturation(sat), ...(clamps ? [clamp(0, 1)] : [])];
  }
  return onEachChannel(op) ? [curveOf(op)] : null;
}

/** Whether a grade's file is left out on a page or a still (a footage's input, an output): it need not be read. @param {string} name */
export const leftOut = (name) => { const role = roleOf(name); return role === 'input' || role === 'output'; };

/** A file of a grade: its path (or url) and its text, or what is in it read already. @typedef {{ name: string, text: string } | { name: string, ops: ColorOp[] }} GradeFile */

/**
 * What a page's or a still's grade does, in order: its files' operations, and where the picture goes into the grade's
 * working space and out of it. @param {readonly GradeFile[]} files
 * @returns {({ atom: Atom } | { op: ColorOp, name: string })[]}
 */
function walk(files, cct = false) {
  /** @type {({ atom: Atom } | { op: ColorOp, name: string })[]} */
  const out = [];
  let inCct = cct;
  for (const file of files) {
    const { name } = file;
    if (leftOut(name)) continue;
    const ops = 'ops' in file ? file.ops : parseColorTransform(file.text, name);
    /* a layer works in ACEScct, what is made for the screen on the picture as shown */
    if ((roleOf(name) === 'layer') !== inCct && ops.length) { out.push({ atom: inCct ? OUT_OF : INTO }); inCct = !inCct; }
    for (const op of ops) out.push({ op, name });
  }
  if (inCct !== cct) out.push({ atom: inCct ? OUT_OF : INTO });
  return out;
}

/**
 * A still's whole grade baked into a cube: `size`³ RGB triples of what each color of the picture becomes, red fastest
 * (`.cube` order), every operation of its files in it. @param {readonly GradeFile[]} files @param {number} size
 */
export function pictureCube(files, size) {
  return bakePicture(files, size, false);
}

/** The same chain on a screen or ACEScct grid. @param {readonly GradeFile[]} files @param {number} size @param {boolean} cct */
function bakePicture(files, size, cct) {
  /** @type {Step[]} */
  const steps = [];
  /** @type {ColorOp[]} */
  let run = [];
  const close = () => {
    if (!run.length) return;
    const f = compile(run), out = [0, 0, 0];
    steps.push((v) => { f(v[0], v[1], v[2], out); v[0] = out[0]; v[1] = out[1]; v[2] = out[2]; });
    run = [];
  };
  for (const it of walk(files, cct)) {
    if ('op' in it) { run.push(it.op); continue; }
    close();
    steps.push(/** @type {{ f: Step }} */ (it.atom).f);
  }
  close();
  const [lo, hi] = cct ? PICTURE_CCT_RANGE : [0, 1];
  const axis = Array.from({ length: size }, (_, i) => lo + (hi - lo) * i / (size - 1));
  const data = new Float32Array(size ** 3 * 3), v = new Float64Array(3);
  let at = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    v[0] = axis[r]; v[1] = axis[g]; v[2] = axis[b];
    for (const step of steps) step(v);
    for (let c = 0; c < 3; c++) data[at++] = cct ? v[c] : clamp01(v[c]);
  }
  return { size, data };
}

/**
 * The steps of a page's or a still's grade: `files` its `--of-lut` files in order, each its path (or url) and text.
 * Null when it changes nothing; `skipped`, the names of the operations left out (none drawn so), with the files.
 * @param {readonly GradeFile[]} files
 * @returns {{ stages: Stage[], skipped: string[] } | null}
 */
export function pageStages(files) {
  /** @type {Atom[]} */
  const atoms = [];
  /** @type {string[]} */
  const skipped = [];
  for (const it of walk(files)) {
    if ('atom' in it) { atoms.push(it.atom); continue; }
    const a = atomsOf(it.op);
    if (a) atoms.push(...a);
    else skipped.push(`${it.name.split('/').pop()}: ${it.op.type}`);
  }
  atoms.push(clamp(0, 1));
  const stages = stagesOf(atoms);
  const plain = stages.length === 1 && stages[0].kind === 'table' && stages[0].tables.every((t) => t.every((v, i) => Math.abs(v - i / (TABLE - 1)) < 0.5 / 255));
  return plain && !skipped.length ? null : { stages: plain ? [] : stages, skipped };
}

/** The ACEScct range of sRGB's 0–1 input codes: the domain `pageLut`'s 3D LUT grid spans evenly. */
export const PICTURE_CCT_RANGE = Object.freeze([toCct(fromSrgb(0)), toCct(fromSrgb(1))]);

/** Use one grid for the whole move, including moments where a keyframed HSL band is neutral.
 * @param {readonly { name: string, text: string | null }[]} files @param {readonly string[]} [parts] */
export function stillHasHsl(files, parts = []) {
  if (parts.some((part) => HSL_COLORS.some((color) => part.startsWith(`${color}-`)))) return true;
  return files.some(({ name, text }) => !leftOut(name) && /\.(ctf|clf)$/i.test(name) &&
    Object.values(hslOf(text) ?? {}).some((band) => band.hue || band.saturation || band.lightness));
}

/**
 * A still with HSL uses a grid evenly spaced in ACEScct to resolve narrow bands in dark colors. The entire chain,
 * including screen LUTs, is baked once. Both the shader and CPU read this grid in ACEScct and return sRGB.
 * @param {readonly GradeFile[]} files @param {number} [size]
 */
export function pageLut(files, size = 65) {
  if (!Number.isInteger(size) || size < 2) throw new Error(`pageLut: size ${size} is not an integer of 2 or more`);
  return { ...bakePicture(files, size, true), domain: /** @type {const} */ ('cct'), range: [...PICTURE_CCT_RANGE] };
}

/**
 * `pageLut` looked up as the canvas's shader does: sRGB→ACEScct, CLAMP_TO_EDGE trilinear lookup, ACEScct→sRGB and held
 * to 0–1. Used by the CPU fallback on a canvas and by tests against `compile` directly.
 * @param {{ size: number, data: Float32Array, range?: readonly number[] }} lut @param {number} r @param {number} g @param {number} b @param {number[] | Float32Array} out
 */
export function samplePictureLut(lut, r, g, b, out) {
  const { size, data, range } = lut;
  const lo = range?.[0] ?? 0, span = (range?.[1] ?? 1) - lo;
  const pos = [r, g, b].map((x) => {
    const cct = range ? toCct(fromSrgb(clamp01(x))) : x;
    const t = clamp01((cct - lo) / span) * ((size - 1) / size) + 0.5 / size;
    return t * size - 0.5;
  });
  const ix = Math.max(0, Math.min(size - 2, Math.floor(pos[0]))), iy = Math.max(0, Math.min(size - 2, Math.floor(pos[1]))), iz = Math.max(0, Math.min(size - 2, Math.floor(pos[2])));
  const fx = clamp01(pos[0] - ix), fy = clamp01(pos[1] - iy), fz = clamp01(pos[2] - iz);
  for (let c = 0; c < 3; c++) {
    const A = (/** @type {number} */ a, /** @type {number} */ bb, /** @type {number} */ cc) => data[(cc * size * size + bb * size + a) * 3 + c];
    const c00 = A(ix, iy, iz) * (1 - fx) + A(ix + 1, iy, iz) * fx, c10 = A(ix, iy + 1, iz) * (1 - fx) + A(ix + 1, iy + 1, iz) * fx;
    const c01 = A(ix, iy, iz + 1) * (1 - fx) + A(ix + 1, iy, iz + 1) * fx, c11 = A(ix, iy + 1, iz + 1) * (1 - fx) + A(ix + 1, iy + 1, iz + 1) * fx;
    const y = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
    out[c] = range ? clamp01(toSrgb(Math.max(0, fromCct(y)))) : clamp01(y);
  }
  return out;
}

/** Two mixes as one: `b` after `a`. @param {number[]} a @param {number[]} b */
function mixAfter(a, b) {
  const out = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      let s = c === 3 ? b[r * 4 + 3] : 0;
      for (let k = 0; k < 3; k++) s += b[r * 4 + k] * a[k * 4 + c];
      out.push(s);
    }
  }
  return out;
}

/**
 * Atoms as stages: the curves between two mixes made one table each (its output stretched over its own range, the mix
 * after it taking that back, and the table after a mix reading the mix's range), the mixes between two curves one.
 * Starts and ends with a table. @param {Atom[]} atoms @returns {Stage[]}
 */
function stagesOf(atoms) {
  /** @type {({ kind: 'curve', f: Step } | { kind: 'mix', m: number[] })[]} */
  const runs = [];
  for (const a of atoms) {
    const last = runs.at(-1);
    if (a.kind === 'curve') {
      if (last?.kind === 'curve') { const prev = last.f; const next = a.f; last.f = (v) => { prev(v); next(v); }; }
      else runs.push({ kind: 'curve', f: a.f });
    } else if (last?.kind === 'mix') last.m = mixAfter(last.m, a.m);
    else runs.push({ kind: 'mix', m: [...a.m] });
  }
  if (runs[0]?.kind !== 'curve') runs.unshift({ kind: 'curve', f: () => {} });
  if (runs.at(-1)?.kind !== 'curve') { const held = /** @type {{ f: Step }} */ (clamp(0, 1)); runs.push({ kind: 'curve', f: held.f }); }
  /* each table reads 0–1: the first the picture, the others a mix's output over [lo, hi] a channel */
  /** @type {[number, number][]} */
  let inRange = [[0, 1], [0, 1], [0, 1]];
  /** @type {Stage[]} */
  const stages = [];
  const v = new Float64Array(3);
  for (let i = 0; i < runs.length; i += 2) {
    const run = /** @type {{ f: Step }} */ (runs[i]);
    const last = i === runs.length - 1;
    /* the curve's values a channel, read at the 256 inputs */
    const raw = [0, 1, 2].map((c) => {
      const [lo, hi] = inRange[c];
      return Array.from({ length: TABLE }, (_, k) => { const x = lo + (hi - lo) * k / (TABLE - 1); v[0] = v[1] = v[2] = x; run.f(v); return v[c]; });
    });
    /* stretched over its own range (the last is the picture: 0–1 as it is) */
    /** @type {[number, number][]} */
    const outRange = raw.map((t) => { if (last) return [0, 1]; const lo = Math.min(...t), hi = Math.max(...t); return [lo, hi - lo < 1e-6 ? lo + 1e-6 : hi]; });
    stages.push({ kind: 'table', tables: /** @type {[number[], number[], number[]]} */ (raw.map((t, c) => t.map((x) => clamp01((x - outRange[c][0]) / (outRange[c][1] - outRange[c][0]))))) });
    if (last) break;
    /* the mix after it: from the table's stretched values, to the next table's range */
    const m = /** @type {{ m: number[] }} */ (runs[i + 1]).m;
    const unstretch = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => (r === c ? outRange[c][1] - outRange[c][0] : 0)).concat(outRange[r][0]));
    const mixed = mixAfter(unstretch, m);
    /* where the mix can go, a channel: its least and most over the corners of what comes in, less where the curve
       after it no longer changes */
    const after = /** @type {{ f: Step }} */ (runs[i + 2]).f;
    /** @type {[number, number][]} */
    const next = [0, 1, 2].map((r) => {
      let lo = mixed[r * 4 + 3], hi = lo;
      for (let c = 0; c < 3; c++) { const w = mixed[r * 4 + c]; lo += Math.min(0, w); hi += Math.max(0, w); }
      return /** @type {[number, number]} */ (flatTrimmed(after, r, lo, hi));
    });
    const stretch = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => (r === c ? 1 / (next[r][1] - next[r][0]) : 0)).concat(-next[r][0] / (next[r][1] - next[r][0])));
    stages.push({ kind: 'mix', m: mixAfter(mixed, stretch) });
    inRange = next;
  }
  return stages;
}

/**
 * The part of [lo, hi] where curve `f` changes channel `c`: past it, the curve gives the same as at its end (it is
 * clamped there), so a table spends its 256 steps where they show; values beyond are held to its ends, which give the
 * same. @param {Step} f @param {number} c @param {number} lo @param {number} hi
 */
function flatTrimmed(f, c, lo, hi) {
  const N = 4096;
  const v = new Float64Array(3);
  const at = (/** @type {number} */ k) => { v[0] = v[1] = v[2] = lo + (hi - lo) * k / N; f(v); return v[c]; };
  const ys = Array.from({ length: N + 1 }, (_, k) => at(k));
  let a = 0, b = N;
  while (a < N && Math.abs(ys[a + 1] - ys[0]) < 1e-7) a++;
  while (b > a && Math.abs(ys[b - 1] - ys[N]) < 1e-7) b--;
  const from = lo + (hi - lo) * a / N, to = lo + (hi - lo) * b / N;
  return to - from < 1e-6 ? [from, from + 1e-6] : [from, to];
}

/**
 * The stages as one function on an RGB triple (0–1), as the browser draws them: a table read between its values, a
 * mix, each step's output held to 0–1. `quantize`: each table's input and output in 8 bits, as on the chip.
 * @param {readonly Stage[]} stages @param {{ quantize?: boolean }} [how]
 * @returns {(r: number, g: number, b: number, out: number[] | Float32Array | Float64Array) => void}
 */
export function stagesFunction(stages, { quantize = false } = {}) {
  const q = quantize ? (/** @type {number} */ x) => Math.round(clamp01(x) * 255) / 255 : clamp01;
  const v = [0, 0, 0];
  return (r, g, b, out) => {
    v[0] = r; v[1] = g; v[2] = b;
    for (const s of stages) {
      if (s.kind === 'table') {
        for (let c = 0; c < 3; c++) {
          const t = s.tables[c], x = q(v[c]) * (TABLE - 1), k = Math.min(TABLE - 2, Math.floor(x)), f = x - k;
          v[c] = q(t[k] * (1 - f) + t[k + 1] * f);
        }
      } else {
        const [a, bb, c] = v, m = s.m;
        for (let row = 0; row < 3; row++) v[row] = clamp01(m[row * 4] * a + m[row * 4 + 1] * bb + m[row * 4 + 2] * c + m[row * 4 + 3]);
      }
    }
    out[0] = v[0]; out[1] = v[1]; out[2] = v[2];
  };
}

const num = (/** @type {number} */ x) => String(Math.round(x * 1e5) / 1e5);

/**
 * The SVG `<filter>` that draws `stages`, as `id`. `split` (0–1): only the part right of that share of the picture is
 * graded, the rest as it is (an editor's before and after).
 * @param {readonly Stage[]} stages @param {string} id @param {{ split?: number | null }} [how]
 */
export function filterMarkup(stages, id, { split = null } = {}) {
  const region = split == null ? '' : ` x="${num(split)}" y="0" width="${num(1 - split)}" height="1"`;
  const steps = stages.map((s, i) => {
    const from = i === 0 ? 'SourceGraphic' : `s${i - 1}`;
    if (s.kind === 'mix') {
      /* a row a channel: its weights of red, green, blue and alpha, and its offset (0–1); alpha as it is */
      const m = [0, 1, 2].flatMap((r) => [s.m[r * 4], s.m[r * 4 + 1], s.m[r * 4 + 2], 0, s.m[r * 4 + 3]]).concat([0, 0, 0, 1, 0]);
      return `<feColorMatrix in="${from}" result="s${i}" type="matrix"${region} values="${m.map(num).join(' ')}"/>`;
    }
    const fn = (/** @type {string} */ ch, /** @type {number[]} */ t) => `<feFunc${ch} type="table" tableValues="${t.map(num).join(' ')}"/>`;
    return `<feComponentTransfer in="${from}" result="s${i}"${region}>${fn('R', s.tables[0])}${fn('G', s.tables[1])}${fn('B', s.tables[2])}</feComponentTransfer>`;
  });
  const last = `s${stages.length - 1}`;
  const merge = split == null ? '' : `<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="${last}"/></feMerge>`;
  return `<filter id="${id}" x="0" y="0" width="1" height="1" primitiveUnits="objectBoundingBox" color-interpolation-filters="sRGB">${steps.join('')}${merge}</filter>`;
}

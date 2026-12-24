// @ts-check
/**
 * One of the threads that change a video's frames (treat.mjs treatFrames): evens a frame's light, finds the motion
 * between two frames, and draws the picture between them or one smeared along its motion (flow.mjs). A frame is its
 * planes one after another in shared memory: its light, its two colors at half its size, and its alpha when it has one.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { flowAt, flowBetween, flowScale, greys, mixed, shutterFlow, smear, tween, unlikeness } from './flow.mjs';
import { BANDS } from './treat.mjs';

const { w, h, deep, planes } = /** @type {{ w: number, h: number, deep: boolean, planes: number }} */ (workerData);
const cw = (w + 1) >> 1, ch = (h + 1) >> 1, scale = flowScale(w, h);
/** A frame's planes: where each starts, its size, and how much smaller than the frame it is. */
const LAYOUT = [{ at: 0, w, h, div: 1 }, { at: w * h, w: cw, h: ch, div: 2 }, { at: w * h + cw * ch, w: cw, h: ch, div: 2 }, { at: w * h + 2 * cw * ch, w, h, div: 1 }].slice(0, planes);
const TOTAL = LAYOUT.reduce((sum, p) => sum + p.w * p.h, 0);
const planesOf = (/** @type {SharedArrayBuffer} */ data) => LAYOUT.map((p) => (deep ? new Uint16Array(data, p.at * 2, p.w * p.h) : new Uint8Array(data, p.at, p.w * p.h)));
const fresh = () => new SharedArrayBuffer(TOTAL * (deep ? 2 : 1));
/** Past this mean difference of light (0–255) once one frame is moved onto the other, the next is another picture. */
const CUT = 26;

/** @type {{ data: SharedArrayBuffer, grey: ReturnType<typeof greys> }[]} the small pictures of the frames last read: a frame is one of two pairs */
let seen = [];
function greyOf(/** @type {SharedArrayBuffer} */ data) {
  const had = seen.find((s) => s.data === data);
  if (had) return had.grey;
  const grey = greys(planesOf(data)[0], w, h, scale);
  seen = [...seen.slice(-1), { data, grey }];
  return grey;
}

/** A frame's light brightened band by band (treat.mjs evenGains), between their middles bit by bit. @param {SharedArrayBuffer} data @param {Float32Array} gains */
function even(data, gains) {
  const y = planesOf(data)[0], low = deep ? 64 : 16, high = deep ? 940 : 235;
  for (let r = 0; r < h; r++) {
    const b = ((r + 0.5) * BANDS) / h - 0.5, i = Math.min(BANDS - 2, Math.max(0, Math.floor(b))), f = Math.min(1, Math.max(0, b - i));
    const g = gains[i] + (gains[i + 1] - gains[i]) * f;
    if (Math.abs(g - 1) < 0.002) continue;
    for (let at = r * w, end = at + w; at < end; at++) { const v = low + (y[at] - low) * g + 0.5; y[at] = v > high ? Math.max(high, y[at]) : v; }
  }
}

/** @param {any} m */
function work(m) {
  if (m.do === 'even') { even(m.data, m.gains); return true; }
  if (m.do === 'flow') {
    const a = greyOf(m.a), b = greyOf(m.b), ab = flowBetween(a, b, scale), ba = flowBetween(b, a, scale);
    return Math.min(unlikeness(a, b, ab), unlikeness(b, a, ba)) > CUT ? null : { ab, ba };
  }
  const out = fresh(), to = planesOf(out);
  if (m.do === 'tween') {
    const a = planesOf(m.a), b = planesOf(m.b), at = m.m ? flowAt(m.m.ab, m.m.ba, m.t) : null;
    LAYOUT.forEach((p, i) => { if (at) tween(a[i], b[i], p.w, p.h, at, m.t, p.div, to[i]); else mixed(a[i], b[i], m.t, to[i]); });
    return out;
  }
  const sums = LAYOUT.map((p) => new Float32Array(p.w * p.h));
  for (const part of m.parts) {
    let planesIn = planesOf(part.a);
    if (part.b) {
      const at = flowAt(part.next.ab, part.next.ba, part.t), b = planesOf(part.b), mid = planesOf(fresh());
      LAYOUT.forEach((p, i) => tween(planesIn[i], b[i], p.w, p.h, at, part.t, p.div, mid[i]));
      planesIn = mid;
    }
    const one = part.next || part.before ? shutterFlow(part.next?.ab ?? null, part.before?.ba ?? null, part.reach) : null;
    LAYOUT.forEach((p, i) => {
      if (one) smear(planesIn[i], p.w, p.h, one, p.div, sums[i], 1 / m.parts.length);
      else for (let k = 0; k < sums[i].length; k++) sums[i][k] += planesIn[i][k] / m.parts.length;
    });
  }
  LAYOUT.forEach((_, i) => { for (let k = 0; k < to[i].length; k++) to[i][k] = sums[i][k] + 0.5; });
  return out;
}

parentPort?.on('message', (m) => { parentPort?.postMessage(work(m)); });

// @ts-check
/** The same layout for a drop on the canvas and pictures sent from another window.
 * @typedef {{ x: number, y: number }} Point
 * @typedef {Point & { w: number, h: number }} Box
 */
/** Between a heading with its pictures and the next one. */
export const PART = 40;
/** What is between two things that stand side by side; everything that is laid out keeps to it. */
export const GAP = 12;
/** How high a row of pictures is on a board with nothing on it yet. */
export const ROW = 240;
/** How wide what is laid out is for its height, about: as a screen is. */
export const SHAPE = 1.6;

/** @param {readonly Box[]} boxes @returns {Box | null} */
export function boundsOf(boxes) {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
}
/** @param {readonly number[]} values */
export const middleOf = (values) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)] ?? 0; };

/* ── rows, flush at the left and at the right ── */

/** Which go into which row, so that every row is about `height` high when it fills `width`: the best there is of all ways to break them.
 * @param {readonly number[]} shapes @param {number} width @param {number} height */
function broken(shapes, width, height) {
  const best = [{ cost: 0, from: 0 }];
  for (let end = 1; end <= shapes.length; end++) {
    let sum = 0;
    let found = { cost: Infinity, from: end - 1 };
    for (let from = end - 1; from >= 0; from--) {
      sum += shapes[from];
      const high = (width - GAP * (end - from - 1)) / sum;
      if (high < height * 0.35 && from < end - 1) break;
      const off = Math.log(Math.max(high, 1) / height);
      const cost = best[from].cost + off * off;
      if (cost < found.cost) found = { cost, from };
    }
    best.push(found);
  }
  const ends = [];
  for (let end = shapes.length; end > 0; end = best[end].from) ends.unshift(end);
  return { ends, cost: best[shapes.length].cost };
}

/** How wide rows of these should be, about `height` high, so that all of them together are as wide for their height as a screen; a few are one row.
 * @param {readonly number[]} shapes @param {number} height */
export function widthFor(shapes, height) {
  const all = shapes.reduce((sum, shape) => sum + shape, 0);
  const one = all * height + GAP * (shapes.length - 1);
  if (shapes.length <= 3) return one;
  const about = Math.min(one, Math.sqrt(all * height * height * SHAPE));
  /* a little wider or narrower where the rows come out more alike */
  let found = { width: about, cost: Infinity };
  for (const k of [1, 0.95, 1.05, 0.9, 1.1]) {
    const { ends, cost } = broken(shapes, about * k, height);
    const each = cost / ends.length + Math.abs(k - 1) * 0.02;
    if (each < found.cost) found = { width: about * k, cost: each };
  }
  return found.width;
}

/** Side by side from the left, row under row from `at`, every row as wide as `width`: things of these shapes (width over height), in this order.
 * @param {readonly number[]} shapes @param {{ at?: Point, height?: number, width?: number, under?: (index: number, width: number) => number }} [options] @returns {Box[]} */
export function inRows(shapes, { at = { x: 0, y: 0 }, height = ROW, width = widthFor(shapes, height), under } = {}) {
  /** @type {Box[]} */
  const boxes = [];
  let y = at.y;
  let from = 0;
  for (const end of broken(shapes, width, height).ends) {
    const row = shapes.slice(from, end);
    const fills = (width - GAP * (row.length - 1)) / row.reduce((sum, shape) => sum + shape, 0);
    /* one or two alone in a wide row are not blown up to fill it */
    const high = fills > height * 1.7 ? height : fills;
    let x = at.x;
    let below = 0;
    row.forEach((shape, i) => { const w = shape * high; boxes.push({ x, y, w, h: high }); below = Math.max(below, under?.(from + i, w) ?? 0); x += w + GAP; });
    y += high + below + GAP;
    from = end;
  }
  return boxes;
}

/** Where new things go when nobody says where: under all there is, in line with it; on an empty board, about its middle.
 * @param {readonly number[]} shapes @param {readonly Box[]} there @param {{ heights?: readonly number[], over?: Point }} [options] @returns {Box[]} */
export function placeNew(shapes, there, { heights, over } = {}) {
  const height = middleOf(heights ?? []) || ROW;
  const boxes = inRows(shapes, { height });
  const all = boundsOf(boxes);
  if (!all) return [];
  const around = boundsOf(there);
  const at = over ? { x: over.x - all.w / 2, y: over.y - all.h / 2 } : around ? { x: around.x, y: around.y + around.h + PART } : { x: -all.w / 2, y: -all.h / 2 };
  return boxes.map((box) => ({ ...box, x: box.x + at.x, y: box.y + at.y }));
}

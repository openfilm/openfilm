/**
 * Where things stand on a mood board: laid in rows that are flush at both sides, put in order, held to what stands
 * beside them as they are moved, made larger or smaller. Only measures, nothing of the page.
 */
export interface Box { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }

/** What is between two things that stand side by side; everything that is laid out keeps to it. */
export const GAP = 12;
/** How high a row of pictures is on a board with nothing on it yet. */
export const ROW = 240;
/** How wide what is laid out is for its height, about: as a screen is. */
const SHAPE = 1.6;

export function boundsOf(boxes: readonly Box[]): Box | null {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
}
export const meet = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const middleOf = (values: readonly number[]): number => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)] ?? 0; };

/* ── rows, flush at the left and at the right ── */

/** Which go into which row, so that every row is about `height` high when it fills `width`: the best there is of all ways to break them. */
function broken(shapes: readonly number[], width: number, height: number): { ends: number[]; cost: number } {
  const best: { cost: number; from: number }[] = [{ cost: 0, from: 0 }];
  for (let end = 1; end <= shapes.length; end++) {
    let sum = 0;
    let found = { cost: Infinity, from: end - 1 };
    for (let from = end - 1; from >= 0; from--) {
      sum += shapes[from]!;
      const high = (width - GAP * (end - from - 1)) / sum;
      if (high < height * 0.35 && from < end - 1) break;
      const off = Math.log(Math.max(high, 1) / height);
      const cost = best[from]!.cost + off * off;
      if (cost < found.cost) found = { cost, from };
    }
    best.push(found);
  }
  const ends: number[] = [];
  for (let end = shapes.length; end > 0; end = best[end]!.from) ends.unshift(end);
  return { ends, cost: best[shapes.length]!.cost };
}

/** How wide rows of these should be, about `height` high, so that all of them together are as wide for their height as a screen; a few are one row. */
export function widthFor(shapes: readonly number[], height: number): number {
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

/** Side by side from the left, row under row from `at`, every row as wide as `width`: things of these shapes (width over height), in this order. */
export function inRows(shapes: readonly number[], { at = { x: 0, y: 0 }, height = ROW, width = widthFor(shapes, height), under }: { at?: Point; height?: number; width?: number; /** what stands under one, as high as this when it is so wide */ under?: (index: number, width: number) => number } = {}): Box[] {
  const boxes: Box[] = [];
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

/** The rows they stand in, about: from the top down, each from the left. Answers their places in the list. */
function rowsOf(boxes: readonly Box[]): number[][] {
  const left = boxes.map((_, i) => i).sort((a, b) => boxes[a]!.y - boxes[b]!.y || boxes[a]!.x - boxes[b]!.x);
  const rows: number[][] = [];
  while (left.length) {
    const first = boxes[left[0]!]!;
    /* in its row: whoever's middle is beside it */
    const row = left.filter((i) => { const { y, h } = boxes[i]!; const middle = y + h / 2; return middle >= first.y && middle <= first.y + first.h; });
    if (!row.includes(left[0]!)) row.unshift(left[0]!);
    row.sort((a, b) => boxes[a]!.x - boxes[b]!.x);
    rows.push(row);
    for (const i of row) left.splice(left.indexOf(i), 1);
  }
  return rows;
}
/** As one reads them: from the top down, and in what is about one row from the left. */
export const readingOrder = (boxes: readonly Box[]): number[] => rowsOf(boxes).flat();
/** Whether they stand in rows already, each as high as the others in it, the one distance apart, flush at the left; and so wide, but for a row of one or two. */
const inOrder = (boxes: readonly Box[], width: number): boolean => rowsOf(boxes).every((row) => {
  const its = row.map((i) => boxes[i]!), last = its.at(-1)!;
  const same = (a: number, b: number) => Math.abs(a - b) < 1;
  return its.every((box, i) => same(box.y, its[0]!.y) && same(box.h, its[0]!.h) && (i ? same(box.x, its[i - 1]!.x + its[i - 1]!.w + GAP) : same(box.x, Math.min(...boxes.map(({ x }) => x))))) && (its.length < 3 || same(last.x + last.w - its[0]!.x, width));
});

/** `words`: it is text, and keeps its size; `colour`: a card of one colour, which stays beside those it stands with; `part`: a part of the board, and how high the line with its name over it is. */
export interface Tidied extends Box { id: string; words?: boolean; colour?: boolean; part?: number }
/** Colours side by side: one thing of them, as wide as they are together. */
function strips(cards: readonly Tidied[]): { box: Box; cards: Tidied[] }[] {
  return rowsOf(cards).flatMap((row) => {
    const runs: Tidied[][] = [];
    for (const card of row.map((i) => cards[i]!)) { const last = runs.at(-1)?.at(-1); if (last && card.x - last.x - last.w < GAP * 3) runs.at(-1)!.push(card); else runs.push([card]); }
    return runs.map((run) => ({ box: boundsOf(run)!, cards: run }));
  });
}
/** What is written right under a picture, and no wider than it, is said of that picture (how far under it at the most). */
const SAID = 36;
/** Between a heading with its pictures and the next one. */
const PART = 40;
/** Between a heading and its pictures, and a picture and what is said of it. */
const NEAR = 8;

/**
 * In rows flush at both sides, about as high as they are now, in the order one reads them, from where the first of them
 * stands. Words stay what they are for: written under a picture they go with it, else they stand over the pictures that
 * were next to them. Colours under a picture stay under it, as wide as it is; the others stand under all there is.
 */
function laid(things: readonly Tidied[]): Map<string, Box> {
  const at = boundsOf(things);
  const now = new Map<string, Box>();
  if (!at) return now;
  const cards = strips(things.filter((thing) => thing.colour));
  const seen = things.filter((thing) => !thing.words && !thing.colour);
  const said = new Map<Tidied, Tidied[]>();
  const under = (box: Box) => seen.filter((one) => box.y >= one.y + one.h - NEAR && box.y <= one.y + one.h + SAID && box.x + box.w / 2 >= one.x && box.x + box.w / 2 <= one.x + one.w && box.w <= one.w * 1.15).sort((a, b) => b.y + b.h - (a.y + a.h))[0];
  const heads: Tidied[] = [];
  for (const text of things.filter((thing) => thing.words)) {
    const of = under(text);
    if (of) said.set(of, [...said.get(of) ?? [], text]); else heads.push(text);
  }
  const inks = new Map<Tidied, (typeof cards)[number]>();
  const alone = cards.filter((strip) => { const of = under(strip.box); if (!of || inks.has(of)) return true; inks.set(of, strip); return false; });
  const inkHigh = (one: Tidied, w: number) => { const strip = inks.get(one); return strip ? GAP + strip.box.h * (w / strip.box.w) : 0; };
  const parts = [...readingOrder(heads).map((i) => ({ head: heads[i]!, its: [] as Tidied[] }))];
  const first = { head: null, its: [] as Tidied[] };
  for (const one of seen) {
    const x = one.x + one.w / 2, y = one.y + one.h / 2;
    /* the heading over it: the nearest, upwards and to the side */
    const over = parts.filter(({ head }) => head.y + head.h / 2 <= y).map((part) => ({ part, far: y - part.head.y + Math.max(part.head.x - x, 0, x - part.head.x - part.head.w) })).sort((a, b) => a.far - b.far)[0];
    (over?.part ?? first).its.push(one);
  }
  /* as large all together as they are now; as wide as they are now, where that is about what it would be: put in order
     once more, they stay */
  const shapes = seen.map((one) => one.w / one.h);
  const height = seen.length ? Math.sqrt(seen.reduce((sum, one) => sum + one.w * one.h, 0) / shapes.reduce((sum, shape) => sum + shape, 0)) : ROW;
  const wide = widthFor(shapes, height), had = boundsOf(seen)?.w ?? 0;
  const width = shapes.length > 3 && had > wide * 0.85 && had < wide * 1.15 ? had : wide;
  let { y } = at;
  for (const { head, its } of [first, ...parts]) {
    if (!head && !its.length) continue;
    if (now.size) y += PART - GAP;
    if (head) { now.set(head.id, { x: at.x, y, w: head.w, h: head.h }); y += head.h + (its.length ? NEAR : GAP); }
    if (!its.length) continue;
    const order = readingOrder(its).map((i) => its[i]!);
    const words = order.map((one) => (said.get(one) ?? []).sort((a, b) => a.y - b.y));
    /* as wide as they are; only beside other words no wider than their picture, and then on more lines */
    const saidIn = (i: number, { w, h }: Tidied, wide: number) => (w <= wide || !words[i + 1]?.length ? { w, h } : { w: wide, h: h * Math.ceil(w / wide) });
    const saidHigh = (i: number, wide: number) => inkHigh(order[i]!, wide) + words[i]!.reduce((sum, text) => sum + NEAR + saidIn(i, text, wide).h, 0);
    /* what stands under one is in nobody's way */
    const clear = order.every((one, i) => [...words[i]!, ...(inks.has(one) ? [inks.get(one)!.box] : [])].every((below) => !order.some((other) => other !== one && meet(other, below))));
    const stays = clear && inOrder(order, boundsOf(order)!.w);
    const top = boundsOf(order)!;
    const boxes = stays ? order.map((one) => ({ x: one.x - top.x + at.x, y: one.y - top.y + y, w: one.w, h: one.h })) : inRows(order.map((one) => one.w / one.h), { at: { x: at.x, y }, height, width, under: (i, w) => saidHigh(i, w) });
    order.forEach((one, i) => {
      const box = boxes[i]!;
      now.set(one.id, box);
      let below = box.y + box.h;
      const strip = inks.get(one);
      if (strip) {
        const k = box.w / strip.box.w;
        for (const card of strip.cards) now.set(card.id, { x: box.x + (card.x - strip.box.x) * k, y: below + GAP + (card.y - strip.box.y) * k, w: card.w * k, h: card.h * k });
        below += inkHigh(one, box.w);
      }
      for (const text of words[i]!) { const it = saidIn(i, text, box.w); now.set(text.id, { x: box.x, y: below + NEAR, ...it }); below += NEAR + it.h; }
    });
    y = Math.max(...boxes.map((box, i) => box.y + box.h + saidHigh(i, box.w))) + GAP;
  }
  /* the colours of no picture, one strip after the other, as large as they are */
  let x = at.x;
  let high = 0;
  for (const { box, cards: its } of alone) {
    if (high && x + box.w > at.x + width) { x = at.x; y += high + GAP; high = 0; }
    for (const card of its) now.set(card.id, { x: x + card.x - box.x, y: y + card.y - box.y, w: card.w, h: card.h });
    x += box.w + PART;
    high = Math.max(high, box.h);
  }
  return now;
}

/** Between the edge of a part and what is in it. */
export const PAD = 20;
const area = (box: Box): number => box.w * box.h;
/** What stands in a part of the board: whatever has its middle there, and a smaller part that is all in it. */
export const isWithin = (part: Box, one: Box, itself = false): boolean => (itself
  ? area(one) < area(part) && one.x >= part.x && one.y >= part.y && one.x + one.w <= part.x + part.w && one.y + one.h <= part.y + part.h
  : one.x + one.w / 2 >= part.x && one.x + one.w / 2 <= part.x + part.w && one.y + one.h / 2 >= part.y && one.y + one.h / 2 <= part.y + part.h);

/**
 * All of it put in order (`laid`). Where the board has parts, each is put in order by itself and is as large as that
 * needs; then they stand side by side, those of one row as high as each other, with what is in none of them as one more.
 */
export function tidy(things: readonly Tidied[]): Map<string, Box> {
  const parts = things.filter((one) => one.part !== undefined);
  if (!parts.length) return laid(things);
  const its = new Map<Tidied | null, Tidied[]>([...parts.map((part) => [part, []] as [Tidied, Tidied[]]), [null, []]]);
  for (const one of things) if (one.part === undefined) its.get(parts.filter((part) => isWithin(part, one)).sort((a, b) => area(a) - area(b))[0] ?? null)!.push(one);
  const blocks = [...its].flatMap(([part, inside]) => {
    if (!part && !inside.length) return [];
    const now = laid(inside), all = boundsOf([...now.values()]), pad = part ? PAD : 0;
    return [{ part, now, all, at: part ?? all!, name: part?.part ?? 0, w: all ? all.w + 2 * pad : part!.w, h: all ? all.h + 2 * pad : part!.h }];
  });
  const from = boundsOf(blocks.map(({ at }) => at))!;
  const width = Math.max(...blocks.map(({ w }) => w), Math.sqrt(blocks.reduce((sum, { w, h }) => sum + w * h, 0) * SHAPE));
  const rows: (typeof blocks)[] = [];
  let used = Infinity;
  for (const i of readingOrder(blocks.map(({ at }) => at))) {
    const block = blocks[i]!;
    if (used + 2 * GAP + block.w > width + 1) { rows.push([block]); used = block.w; } else { rows.at(-1)!.push(block); used += 2 * GAP + block.w; }
  }
  const out = new Map<string, Box>();
  let { y } = from;
  rows.forEach((row, i) => {
    if (i) y += Math.max(...row.map(({ name }) => name));
    const high = Math.max(...row.map(({ h }) => h));
    let { x } = from;
    for (const { part, now, all, w } of row) {
      if (part) out.set(part.id, { x, y, w, h: high });
      const pad = part ? PAD : 0;
      for (const [id, box] of now) out.set(id, { ...box, x: box.x - all!.x + x + pad, y: box.y - all!.y + y + pad });
      x += w + 2 * GAP;
    }
    y += high + 2 * GAP;
  });
  return out;
}

/* ── an arrow from one thing to another ── */

export interface Ends { from: Point; to: Point }
/** Between what an arrow joins and its ends. */
const CLEAR = 8;
/** Straight across where one stands beside the other or over it, else along the line between their middles; from edge to edge. A place on the board is a box without size. */
export function joined(a: Box, b: Box): Ends {
  const beside = { from: Math.max(a.y, b.y), to: Math.min(a.y + a.h, b.y + b.h) }, over = { from: Math.max(a.x, b.x), to: Math.min(a.x + a.w, b.x + b.w) };
  const ends = ((): Ends => {
    if (beside.to >= beside.from && over.to < over.from) { const y = (beside.from + beside.to) / 2; return a.x < b.x ? { from: { x: a.x + a.w, y }, to: { x: b.x, y } } : { from: { x: a.x, y }, to: { x: b.x + b.w, y } }; }
    if (over.to >= over.from && beside.to < beside.from) { const x = (over.from + over.to) / 2; return a.y < b.y ? { from: { x, y: a.y + a.h }, to: { x, y: b.y } } : { from: { x, y: a.y }, to: { x, y: b.y + b.h } }; }
    const from = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, to = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    if (beside.to >= beside.from) return { from, to };
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const out = (box: Box) => Math.min(box.w / 2 / Math.abs(dx), box.h / 2 / Math.abs(dy));
    return { from: { x: from.x + dx * out(a), y: from.y + dy * out(a) }, to: { x: to.x - dx * out(b), y: to.y - dy * out(b) } };
  })();
  const [dx, dy] = [ends.to.x - ends.from.x, ends.to.y - ends.from.y], long = Math.hypot(dx, dy);
  if (!long) return ends;
  const clear = Math.min(CLEAR, long * 0.2) / long;
  const [first, last] = [a.w || a.h ? clear : 0, b.w || b.h ? clear : 0];
  return { from: { x: ends.from.x + dx * first, y: ends.from.y + dy * first }, to: { x: ends.to.x - dx * last, y: ends.to.y - dy * last } };
}
/** An arrow as it is kept: the box it is in, and the corner of it that it points at. */
export interface Pointing extends Box { turn: Corner }
export const pointing = ({ from, to }: Ends): Pointing => ({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y), turn: `${to.y < from.y ? 'n' : 's'}${to.x < from.x ? 'w' : 'e'}` });
export const endsOf = ({ x, y, w, h, turn }: Pointing): Ends => {
  const [left, right] = turn.endsWith('w') ? [x + w, x] : [x, x + w], [top, foot] = turn.startsWith('n') ? [y + h, y] : [y, y + h];
  return { from: { x: left, y: top }, to: { x: right, y: foot } };
};

/** Where new things go when nobody says where: under all there is, in line with it; on an empty board, about its middle. */
export function placeNew(shapes: readonly number[], there: readonly Box[], { heights, over }: { heights?: readonly number[]; /** let go of here: about this point */ over?: Point } = {}): Box[] {
  const height = middleOf(heights ?? []) || ROW;
  const boxes = inRows(shapes, { height });
  const all = boundsOf(boxes);
  if (!all) return [];
  const around = boundsOf(there);
  const at = over ? { x: over.x - all.w / 2, y: over.y - all.h / 2 } : around ? { x: around.x, y: around.y + around.h + PART } : { x: -all.w / 2, y: -all.h / 2 };
  return boxes.map((box) => ({ ...box, x: box.x + at.x, y: box.y + at.y }));
}

/* ── moved and scaled, held to what is near ── */

/** A line drawn as something stands in line with another, or (`gap`) as far from it as everything else does. */
export interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number; gap?: { from: number; to: number } }
interface Pull { by: number; guide: Guide }
const nearer = (a: Pull | null, b: Pull): Pull => (!a || Math.abs(b.by) < Math.abs(a.by) - 0.001 ? b : a);

/** In one direction: `edges`, those of what is moved that may be held (its beginning, its middle, its end). */
function pullOf(axis: 'x' | 'y', box: Box, others: readonly Box[], reach: number, edges: readonly ('from' | 'middle' | 'to')[]): Pull | null {
  const [low, long, side, wide] = axis === 'x' ? (['x', 'w', 'y', 'h'] as const) : (['y', 'h', 'x', 'w'] as const);
  const from = box[low], to = from + box[long], middle = from + box[long] / 2;
  const mine = { from, middle, to };
  let best: Pull | null = null;
  for (const one of others) {
    const its = { from: one[low], middle: one[low] + one[long] / 2, to: one[low] + one[long] };
    const across = { from: Math.min(box[side], one[side]), to: Math.max(box[side] + box[wide], one[side] + one[wide]) };
    const beside = box[side] < one[side] + one[wide] && one[side] < box[side] + box[wide];
    /* as far from it as everything is */
    if (beside) {
      const lane = (Math.max(box[side], one[side]) + Math.min(box[side] + box[wide], one[side] + one[wide])) / 2;
      const after = its.to + GAP - from, before = its.from - GAP - to;
      if (edges.includes('from') && Math.abs(after) <= reach) best = nearer(best, { by: after, guide: { axis, at: its.to + GAP, from: lane, to: lane, gap: { from: its.to, to: its.to + GAP } } });
      if (edges.includes('to') && Math.abs(before) <= reach) best = nearer(best, { by: before, guide: { axis, at: its.from - GAP, from: lane, to: lane, gap: { from: its.from - GAP, to: its.from } } });
    }
    for (const edge of edges) for (const at of edge === 'middle' ? [its.middle] : [its.from, its.to]) {
      const by = at - mine[edge];
      if (Math.abs(by) <= reach) best = nearer(best, { by, guide: { axis, at, ...across } });
    }
  }
  return best;
}

/** Moved: how much further, to stand in line with something near (`reach`: how near), and the lines that say so. */
export function heldTo(box: Box, others: readonly Box[], reach: number): { dx: number; dy: number; guides: Guide[] } {
  const x = pullOf('x', box, others, reach, ['from', 'middle', 'to']);
  const y = pullOf('y', { ...box, x: box.x + (x?.by ?? 0) }, others, reach, ['from', 'middle', 'to']);
  return { dx: x?.by ?? 0, dy: y?.by ?? 0, guides: [x, y].flatMap((pull) => (pull ? [pull.guide] : [])) };
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';
/** What does not move while a corner is dragged: the one across, or (`middle`) the middle. */
export function anchorOf(box: Box, corner: Corner, middle = false): Point {
  if (middle) return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  return { x: corner.endsWith('w') ? box.x + box.w : box.x, y: corner.startsWith('n') ? box.y + box.h : box.y };
}
export const scaled = (box: Box, anchor: Point, k: number): Box => ({ x: anchor.x + (box.x - anchor.x) * k, y: anchor.y + (box.y - anchor.y) * k, w: box.w * k, h: box.h * k });

/** How many times as large, as a corner of `box` is taken to `to`: as much as the pointer goes along the diagonal; held to what is near. */
export function scaleTo(box: Box, corner: Corner, to: Point, others: readonly Box[], reach: number, { middle = false, least = 0.01 }: { middle?: boolean; least?: number } = {}): { k: number; guides: Guide[] } {
  const anchor = anchorOf(box, corner, middle);
  const from = { x: corner.endsWith('w') ? box.x : box.x + box.w, y: corner.startsWith('n') ? box.y : box.y + box.h };
  const dx = from.x - anchor.x, dy = from.y - anchor.y;
  const k = Math.max(least, ((to.x - anchor.x) * dx + (to.y - anchor.y) * dy) / (dx * dx + dy * dy));
  if (middle) return { k, guides: [] };
  const now = scaled(box, anchor, k);
  const x = pullOf('x', now, others, reach, [corner.endsWith('w') ? 'from' : 'to']);
  const y = pullOf('y', now, others, reach, [corner.startsWith('n') ? 'from' : 'to']);
  const pulls = [x && { ...x, k: k + x.by / dx }, y && { ...y, k: k + y.by / dy }].flatMap((pull) => (pull && pull.k > least ? [pull] : [])).sort((a, b) => Math.abs(a.k - k) - Math.abs(b.k - k));
  return pulls[0] ? { k: pulls[0].k, guides: [pulls[0].guide] } : { k, guides: [] };
}

/* ── a part of a picture ── */

/** The whole picture on the board, where `box` shows the part `crop` of it. `flip`: seen from the other side. */
export function wholeOf(box: Box, crop: Box | undefined, flip = false): Box {
  if (!crop) return { ...box };
  const w = box.w / crop.w, h = box.h / crop.h;
  return { x: box.x - (flip ? 1 - crop.x - crop.w : crop.x) * w, y: box.y - crop.y * h, w, h };
}
/** The part of `whole` that `box` shows; undefined: all of it. */
export function cropTo(whole: Box, box: Box, flip = false): Box | undefined {
  const x = (box.x - whole.x) / whole.w, w = box.w / whole.w;
  const crop = { x: Math.max(0, flip ? 1 - x - w : x), y: Math.max(0, (box.y - whole.y) / whole.h), w: Math.min(1, w), h: Math.min(1, box.h / whole.h) };
  return crop.w > 0.999 && crop.h > 0.999 ? undefined : { ...crop, x: Math.min(crop.x, 1 - crop.w), y: Math.min(crop.y, 1 - crop.h) };
}

/* ── how it is seen ── */

/** `k`: how large; `x`, `y`: where the sheet's zero is in the window. */
export interface View { x: number; y: number; k: number }
export const LEAST = 0.02, MOST = 8;
export const zoomed = (view: View, k: number, about: Point): View => { const next = Math.min(MOST, Math.max(LEAST, k)); return { k: next, x: about.x - ((about.x - view.x) / view.k) * next, y: about.y - ((about.y - view.y) / view.k) * next }; };
/** All of `box` in a window so large, with room round it; `most`: never larger than this. */
export function fitted(box: Box, window: { w: number; h: number }, { room = 48, foot = 0, most = 1 }: { room?: number; foot?: number; most?: number } = {}): View {
  const k = Math.min(most, Math.max(LEAST, Math.min((window.w - 2 * room) / Math.max(box.w, 1), (window.h - 2 * room - foot) / Math.max(box.h, 1))));
  return { k, x: window.w / 2 - (box.x + box.w / 2) * k, y: (window.h - foot) / 2 - (box.y + box.h / 2) * k };
}
export const onSheet = (view: View, at: Point): Point => ({ x: (at.x - view.x) / view.k, y: (at.y - view.y) / view.k });

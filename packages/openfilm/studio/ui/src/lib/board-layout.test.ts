/* Where things stand on a mood board (board-layout.ts): rows flush at both sides, held to what is near, cut and seen. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorOf, boundsOf, cropTo, endsOf, fitted, GAP, heldTo, inRows, isWithin, joined, meet, onSheet, PAD, placeNew, pointing, readingOrder, ROW, scaleTo, scaled, tidy, wholeOf, zoomed, type Box } from './board-layout.ts';

const near = (a: number, b: number, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const rowsOf = (boxes: readonly Box[]) => { const rows = new Map<number, Box[]>(); for (const box of boxes) { const y = Math.round(box.y); rows.set(y, [...rows.get(y) ?? [], box]); } return [...rows.values()]; };
const mixed = (n: number) => Array.from({ length: n }, (_, i) => [1.5, 0.66, 1.78, 1, 0.75, 2.35, 1.33][(i * 5 + (i >> 2)) % 7]!);

test('rows are flush at the left and at the right, about as high as asked, twelve apart', () => {
  for (const n of [4, 7, 12, 31, 60, 300]) {
    const boxes = inRows(mixed(n));
    const { x, w, h } = boundsOf(boxes)!;
    for (const row of rowsOf(boxes)) {
      near(row[0]!.x, x);
      near(row.at(-1)!.x + row.at(-1)!.w, x + w, 0.05);
      assert.ok(row[0]!.h > ROW * 0.6 && row[0]!.h < ROW * 1.7, `${n}: a row ${Math.round(row[0]!.h)} high`);
      row.slice(1).forEach((box, i) => near(box.x - row[i]!.x - row[i]!.w, GAP));
    }
    boxes.forEach((box, i) => near(box.w / box.h, mixed(n)[i]!));
    if (n >= 12) assert.ok(w / h > 1.1 && w / h < 2.4, `${n}: ${(w / h).toFixed(2)} times as wide as high`);
    assert.ok(boxes.every((box, i) => boxes.slice(i + 1).every((other) => !meet(box, other))));
  }
});

test('one or a few stand as they are, side by side', () => {
  assert.deepEqual(inRows([1.5]), [{ x: 0, y: 0, w: 360, h: 240 }]);
  const three = inRows([1, 1.5, 0.75]);
  assert.equal(rowsOf(three).length, 1);
  three.forEach((box) => near(box.h, ROW));
  assert.deepEqual(inRows([]), []);
});

test('they are read from the top down, and in a row from the left', () => {
  const at = (x: number, y: number): Box => ({ x, y, w: 100, h: 100 });
  assert.deepEqual(readingOrder([at(300, 10), at(0, 300), at(0, 0), at(150, -20), at(200, 280)]), [2, 3, 0, 1, 4].map((i) => [0, 1, 2, 3, 4][i]!).sort((a, b) => [2, 3, 0, 1, 4].indexOf(a) - [2, 3, 0, 1, 4].indexOf(b)));
});

test('put in order, words stay with what they are said of', () => {
  const things = [
    { id: 'title', x: 0, y: -60, w: 300, h: 44, words: true },
    { id: 'a', x: 10, y: 4, w: 320, h: 240 }, { id: 'said', x: 14, y: 250, w: 200, h: 22, words: true },
    { id: 'b', x: 351, y: -7, w: 160, h: 240 }, { id: 'c', x: 540, y: 31, w: 480, h: 240 }, { id: 'd', x: 30, y: 310, w: 240, h: 240 }, { id: 'e', x: 300, y: 290, w: 400, h: 240 },
    { id: 'next', x: 0, y: 700, w: 300, h: 44, words: true }, { id: 'f', x: 0, y: 760, w: 320, h: 240 }, { id: 'g', x: 400, y: 790, w: 320, h: 240 },
  ];
  const now = tidy(things);
  assert.deepEqual([...now.keys()].sort(), things.map(({ id }) => id).sort());
  const box = (id: string) => now.get(id)!;
  near(box('title').x, 0); near(box('title').y, -60);
  assert.deepEqual([box('title').w, box('title').h], [300, 44], 'words keep their size');
  near(box('said').x, box('a').x);
  near(box('said').y, box('a').y + box('a').h + 8);
  assert.ok(box('next').y > box('e').y + box('e').h && box('f').y > box('next').y + box('next').h - 1 && box('g').y === box('f').y);
  const all = [...now.values()];
  assert.ok(all.every((one, i) => all.slice(i + 1).every((other) => !meet(one, other))), 'nothing lies over anything');
  /* once in order, it stays as it is */
  const again = tidy(things.map((thing) => ({ ...thing, ...now.get(thing.id)! })));
  for (const { id } of things) assert.ok(Math.abs(again.get(id)!.x - box(id).x) < 4, `${id}: ${again.get(id)!.x} and ${box(id).x}`);
});

test('headings side by side each keep their own pictures', () => {
  const now = tidy([
    { id: 'people', x: 0, y: 0, w: 200, h: 40, words: true }, { id: 'places', x: 1000, y: 0, w: 200, h: 40, words: true },
    ...[0, 1, 2].map((i) => ({ id: `p${i}`, x: 0, y: 60 + i * 260, w: 320, h: 240 })), ...[0, 1, 2].map((i) => ({ id: `q${i}`, x: 1000, y: 60 + i * 260, w: 320, h: 240 })),
  ]);
  const y = (id: string) => now.get(id)!.y;
  assert.ok(y('p0') > y('people') && y('p2') < y('places') && y('q0') > y('places'));
});

test('colours keep with the picture they were taken from, and are never as large as pictures', () => {
  const things = [
    ...[0, 1, 2, 3, 4, 5].map((i) => ({ id: `p${i}`, x: (i % 3) * 372, y: i < 3 ? 0 : 252, w: 360, h: 240 })),
    ...[0, 1, 2].map((i) => ({ id: `c${i}`, x: i * 124, y: 504, w: 112, h: 134, colour: true })),
    { id: 'lone', x: 2000, y: 40, w: 100, h: 120, colour: true },
  ];
  const now = tidy(things);
  const box = (id: string) => now.get(id)!;
  assert.equal(now.size, things.length);
  near(box('c0').x, box('p3').x, 0.5);
  near(box('c2').x + box('c2').w, box('p3').x + box('p3').w, 0.5);
  near(box('c0').y, box('p3').y + box('p3').h + GAP, 0.5);
  assert.deepEqual([box('lone').w, box('lone').h], [100, 120]);
  const all = [...now.values()];
  assert.ok(all.every((one, i) => all.slice(i + 1).every((other) => !meet(one, other))), 'nothing lies over anything');
  const again = tidy(things.map((thing) => ({ ...thing, ...now.get(thing.id)! })));
  for (const { id } of things) { near(again.get(id)!.x, box(id).x, 1); near(again.get(id)!.y, box(id).y, 1); }
});

test('new ones go under what is there, or about where they are let go of', () => {
  const [first] = placeNew([1.5], []);
  assert.deepEqual(first, { x: -180, y: -120, w: 360, h: 240 });
  const there = [{ x: 100, y: 50, w: 400, h: 300 }];
  const under = placeNew([1, 1], there, { heights: [300] });
  near(under[0]!.x, 100); near(under[0]!.y, 390); near(under[0]!.h, 300);
  const over = boundsOf(placeNew([1, 1, 1], there, { over: { x: 900, y: 900 } }))!;
  near(over.x + over.w / 2, 900); near(over.y + over.h / 2, 900);
});

test('what is moved is held to the edges near it, and to the one distance', () => {
  const others = [{ x: 0, y: 0, w: 200, h: 100 }];
  const beside = heldTo({ x: 215, y: 3, w: 80, h: 60 }, others, 6);
  assert.deepEqual([beside.dx, beside.dy], [-3, -3]);
  assert.deepEqual(beside.guides.map(({ axis, gap }) => [axis, Boolean(gap)]), [['x', true], ['y', false]]);
  assert.deepEqual(heldTo({ x: 260, y: 340, w: 80, h: 60 }, others, 6), { dx: 0, dy: 0, guides: [] });
  const middle = heldTo({ x: 62, y: 400, w: 80, h: 60 }, others, 6);
  assert.equal(middle.dx, -2, 'its middle over theirs');
});

test('a corner makes it larger from the corner across, or from its middle', () => {
  const box = { x: 0, y: 0, w: 200, h: 100 };
  const { k } = scaleTo(box, 'se', { x: 400, y: 200 }, [], 6);
  near(k, 2);
  assert.deepEqual(scaled(box, anchorOf(box, 'se'), 2), { x: 0, y: 0, w: 400, h: 200 });
  assert.deepEqual(scaled(box, anchorOf(box, 'nw'), 0.5), { x: 100, y: 50, w: 100, h: 50 });
  assert.deepEqual(scaled(box, anchorOf(box, 'se', true), 2), { x: -100, y: -50, w: 400, h: 200 });
  const held = scaleTo(box, 'se', { x: 296, y: 148 }, [{ x: 300, y: 400, w: 50, h: 50 }], 6);
  near(held.k, 1.5);
  assert.equal(held.guides.length, 1);
  assert.ok(scaleTo(box, 'se', { x: -500, y: -500 }, [], 6).k > 0);
});

test('a part of a picture is found again, also seen from the other side', () => {
  const box = { x: 100, y: 100, w: 200, h: 100 };
  const crop = { x: 0.25, y: 0.5, w: 0.5, h: 0.25 };
  for (const flip of [false, true]) {
    const whole = wholeOf(box, crop, flip);
    assert.deepEqual([whole.w, whole.h], [400, 400]);
    const back = cropTo(whole, box, flip)!;
    for (const side of ['x', 'y', 'w', 'h'] as const) near(back[side], crop[side], 1e-9);
  }
  assert.equal(cropTo(box, box), undefined, 'all of it is no part');
});

test('it is seen larger about the pointer, and all of it with room round it', () => {
  const view = { x: 40, y: 20, k: 0.5 };
  const about = { x: 300, y: 200 };
  const before = onSheet(view, about), after = onSheet(zoomed(view, 1.5, about), about);
  near(before.x, after.x); near(before.y, after.y);
  assert.equal(zoomed(view, 100, about).k, 8);
  const all = fitted({ x: 0, y: 0, w: 2000, h: 1000 }, { w: 1096, h: 900 });
  near(all.k, 0.5); near(all.x, 48);
  assert.equal(fitted({ x: 0, y: 0, w: 20, h: 10 }, { w: 1096, h: 900 }).k, 1, 'a small one is not blown up');
});

test('a board in parts: each is put in order by itself, as large as it needs to be, and they stand apart', () => {
  const pics = (id: string, x: number, y: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${id}${i}`, x: x + i * 190, y: y + (i % 2) * 37, w: 170, h: 120 }));
  const parts = [{ id: 'light', x: 0, y: 0, w: 900, h: 300, part: 30 }, { id: 'rooms', x: 40, y: 700, w: 1000, h: 260, part: 30 }];
  const things = [...parts, ...pics('l', 30, 40, 4), ...pics('r', 60, 720, 5), ...pics('free', 1500, 100, 2)];
  const now = tidy(things);
  assert.equal(now.size, things.length);
  const [light, rooms] = [now.get('light')!, now.get('rooms')!];
  for (const [part, name, n] of [[light, 'l', 4], [rooms, 'r', 5]] as const) {
    const its = Array.from({ length: n }, (_, i) => now.get(`${name}${i}`)!), all = boundsOf(its)!;
    assert.ok(its.every((box) => isWithin(part, box)), `${name}: all of it is in its part`);
    near(all.x - part.x, PAD, 0.1);
    near(all.y - part.y, PAD, 0.1);
    near(part.x + part.w - all.x - all.w, PAD, 0.1);
  }
  const free = boundsOf([now.get('free0')!, now.get('free1')!])!;
  assert.ok(!meet(light, rooms) && !meet(light, free) && !meet(rooms, free), 'none over another');
  assert.ok(rooms.y - light.y - light.h >= 30 || rooms.x >= light.x + light.w, 'with room for a name over each');
  /* put in order once more, it stays */
  const again = tidy(things.map((one) => ({ ...one, ...now.get(one.id)! })));
  for (const [id, box] of now) for (const side of ['x', 'y', 'w', 'h'] as const) near(again.get(id)![side], box[side], 1);
  /* one with nothing in it keeps its size */
  assert.deepEqual(tidy([{ id: 'p', x: 5, y: 6, w: 400, h: 200, part: 20 }]).get('p'), { x: 5, y: 6, w: 400, h: 200 });
});

test('an arrow goes straight across between two that stand side by side or one over the other, and by the shortest way else', () => {
  const a = { x: 0, y: 0, w: 100, h: 100 };
  const beside = joined(a, { x: 300, y: 40, w: 100, h: 200 });
  assert.deepEqual([beside.from, beside.to], [{ x: 108, y: 70 }, { x: 292, y: 70 }]);
  const back = joined({ x: 300, y: 40, w: 100, h: 200 }, a);
  assert.deepEqual([back.from, back.to], [beside.to, beside.from]);
  const under = joined(a, { x: 50, y: 400, w: 200, h: 50 });
  assert.deepEqual([under.from, under.to], [{ x: 75, y: 108 }, { x: 75, y: 392 }]);
  const across = joined(a, { x: 300, y: 300, w: 100, h: 100 });
  assert.ok(across.from.x > 100 && across.from.x === across.from.y && across.to.x < 300, 'from corner to corner');
  /* to a place on the board: right to it */
  assert.deepEqual(joined(a, { x: 300, y: 20, w: 0, h: 0 }).to, { x: 300, y: 20 });
  /* close together it is short, and still points the right way */
  const close = joined(a, { x: 112, y: 0, w: 100, h: 100 });
  assert.ok(close.to.x > close.from.x);
  for (const ends of [beside, back, under, across]) { const kept = endsOf(pointing(ends)); for (const end of ['from', 'to'] as const) { near(kept[end].x, ends[end].x); near(kept[end].y, ends[end].y); } }
});

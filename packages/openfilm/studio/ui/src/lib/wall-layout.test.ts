import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inBox, nextSize, rowHeight, shapeOf, wallRows } from './wall-layout.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

test('every picture is in one row, in order; a full row is exactly as wide as the page', () => {
  const shapes = Array.from({ length: 200 }, (_, i) => [16 / 9, 3 / 2, 2 / 3, 1, 9 / 16][i % 5]!);
  const rows = wallRows(shapes, 1160, 190, 8);
  assert.equal(rows[0]!.from, 0);
  assert.equal(rows.at(-1)!.to, 200);
  for (const [i, row] of rows.entries()) {
    if (i) assert.equal(row.from, rows[i - 1]!.to);
    const across = row.widths.reduce((a, b) => a + b, 0) + 8 * (row.widths.length - 1);
    if (i < rows.length - 1) {
      assert.ok(near(across, 1160), `row ${i} is ${across} wide`);
      assert.ok(row.height > 190 * 0.7 && row.height < 190 * 1.4, `row ${i} is ${row.height} high`);
    } else assert.ok(across <= 1160.01);
    /* none is cut: each keeps its shape */
    row.widths.forEach((w, n) => assert.ok(near(w / row.height, shapes[row.from + n]!)));
  }
});

test('a few pictures keep the height asked, and their room at the right', () => {
  const [row, ...rest] = wallRows([16 / 9, 1], 1160, 190);
  assert.equal(rest.length, 0);
  assert.equal(row!.height, 190);
  assert.deepEqual(row!.widths.map(Math.round), [338, 190]);
});

test('in a row that is not full a panorama is as wide as the others may be, and lower', () => {
  const [row] = wallRows([2 / 3, 3.2], 1160, 190, 8, 1.6);
  assert.equal(row!.height, 190);
  assert.deepEqual(row!.widths.map(Math.round), [127, 304]);
  /* a full row is filled out as ever */
  assert.ok(near(wallRows([3.2, 3.2], 1160, 190, 8, 1.6)[0]!.widths.reduce((a, b) => a + b, 8), 1160));
});

test('one picture wider than the page is as wide as it, and nothing is lost', () => {
  const rows = wallRows([3.2, 1, 1], 400, 190);
  assert.deepEqual(rows.map((row) => [row.from, row.to]), [[0, 1], [1, 3]]);
  assert.ok(near(rows[0]!.widths[0]!, 400));
  assert.deepEqual(wallRows([], 1160, 190), []);
  assert.deepEqual(wallRows([1], 0, 190), []);
});

test('ten thousand are laid out in a moment', () => {
  const shapes = Array.from({ length: 10_000 }, (_, i) => 0.5 + ((i * 37) % 130) / 100);
  const begun = performance.now();
  const rows = wallRows(shapes, 1160, 190);
  assert.ok(performance.now() - begun < 60);
  assert.equal(rows.at(-1)!.to, 10_000);
});

test('a shape is kept within reason; not known, it is a film\'s', () => {
  assert.equal(shapeOf(4000, 100), 3.2);
  assert.equal(shapeOf(100, 4000), 0.42);
  assert.equal(shapeOf(undefined, 10), 16 / 9);
  /* a wider window has more pictures, not larger ones */
  assert.equal(rowHeight(500), 138);
  assert.equal(rowHeight(3000), 138);
  assert.equal(rowHeight(1160, 1.5), 207);
  assert.equal(rowHeight(350, 1, true), 88);
  assert.equal(rowHeight(200, 1, true), 64);
});

test('a box touches what it goes over, on every line of the wall, and not the room between', () => {
  const row = (from: number, widths: number[], height = 100) => ({ from, to: from + widths.length, height, widths });
  const lines = [
    { top: 0, height: 42, part: 0, row: null },
    { top: 42, height: 100, part: 0, row: row(0, [200, 100, 300]) },
    { top: 150, height: 100, part: 0, row: row(3, [300, 300]) },
    { top: 300, height: 66, part: 1, row: null },
    { top: 366, height: 100, part: 1, row: row(0, [150]) },
  ];
  assert.deepEqual(inBox(lines, { left: 0, top: 0, right: 900, bottom: 42 }), [], 'only a name');
  assert.deepEqual(inBox(lines, { left: 201, top: 60, right: 207, bottom: 90 }), [], 'between two of them');
  assert.deepEqual(inBox(lines, { left: 190, top: 60, right: 230, bottom: 160 }).map(({ part, at }) => [part, at]), [[0, 0], [0, 1], [0, 3]]);
  assert.deepEqual(inBox(lines, { left: 320, top: 200, right: 700, bottom: 420 }).map(({ part, at }) => [part, at]), [[0, 4]]);
  assert.deepEqual(inBox(lines, { left: -20, top: 100, right: 40, bottom: 900 }).map(({ part, at }) => [part, at]), [[0, 0], [0, 3], [1, 0]]);
});

test('a press for larger or smaller goes on until the pictures stand another way, and ends at the end', () => {
  const of = { min: 0.6, max: 2 };
  const shapes = [16 / 9, 4 / 3, 1, 3 / 2, 16 / 9, 2 / 3];
  const looks = (size: number) => wallRows(shapes, 1160, rowHeight(1160, size)).map((row) => `${row.from}:${Math.round(row.height)}`).join();
  for (const by of [0.2, -0.2]) {
    let size = by > 0 ? of.min : of.max;
    const end = by > 0 ? of.max : of.min;
    for (let i = 0; size !== end; i += 1) {
      assert.ok(i < 8);
      const next = nextSize(size, by, of, looks);
      assert.ok(next === end || looks(next) !== looks(size), `${size} → ${next}`);
      assert.ok(Math.abs(next - size) >= 0.2 - 1e-9 || next === end);
      size = next;
    }
    assert.equal(nextSize(end, by, of, looks), end);
  }
  assert.equal(nextSize(1, 0.2, of, String), 1.2);
  assert.equal(nextSize(1, 0.2, of, () => 'the same'), 2);
});

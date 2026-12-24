import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitOf } from './icon-fit.ts';

const N = 32;
type Colour = readonly [number, number, number, number];
const NONE: Colour = [0, 0, 0, 0], RED: Colour = [230, 40, 40, 255], WHITE: Colour = [255, 255, 255, 255];
const drawn = (at: (x: number, y: number) => Colour) => Array.from({ length: N * N }, (_, i) => at(i % N, Math.floor(i / N))).flat();
const inside = (x: number, y: number, r: number) => Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) <= r;

test('a picture that fills the tile is shown as it is', () => {
  assert.equal(fitOf(drawn(() => RED), N), null);
  assert.equal(fitOf(drawn(() => NONE), N), null, 'and so is one there is nothing of');
});

test('a mark with nothing behind it stands in the middle of a plain tile, as large however much room was left round it', () => {
  /* a mark that fills its picture, and the same one small in a corner of it: four pieces with nothing between them */
  const pieces = (x: number, y: number, side: number) => x >= 0 && y >= 0 && x < side && y < side && Math.abs(x + 0.5 - side / 2) > side / 8 && Math.abs(y + 0.5 - side / 2) > side / 8;
  const large = fitOf(drawn((x, y) => (pieces(x, y, N) ? RED : NONE)), N)!, small = fitOf(drawn((x, y) => (pieces(x - 2, y - 4, 16) ? RED : NONE)), N)!;
  assert.equal(large.ground, '#ffffff');
  assert.equal(small.ground, '#ffffff');
  assert.ok(Math.abs(large.scale * N - small.scale * 16) < 0.01, 'as large as each other on the tile');
  assert.deepEqual([large.x, large.y].map((by) => Math.abs(by) < 1e-9), [true, true]);
  /* its middle comes to the tile's */
  assert.ok(Math.abs((2 + 8 - N / 2) * small.scale + small.x * N) < 0.01 && Math.abs((4 + 8 - N / 2) * small.scale + small.y * N) < 0.01);
  /* a white one is on ink, or it would not be seen */
  assert.notEqual(fitOf(drawn((x, y) => (pieces(x, y, N) ? WHITE : NONE)), N)!.ground, '#ffffff');
});

test('one that is a tile already, with its own corners or round, goes on to the edge in its own colour', () => {
  const corners = (x: number, y: number) => { const dx = Math.max(0, 8 - Math.min(x, N - 1 - x)), dy = Math.max(0, 8 - Math.min(y, N - 1 - y)); return Math.hypot(dx, dy) <= 8; };
  for (const [name, shape] of [['its own corners', corners], ['round', (x: number, y: number) => inside(x, y, N / 2)]] as const) {
    const fit = fitOf(drawn((x, y) => (shape(x, y) ? RED : NONE)), N)!;
    assert.match(fit.ground, /rgb\(230 40 40\)/, name);
    assert.equal(fit.scale, 1, name);
  }
  /* and one with room left round it fills the tile */
  const small = fitOf(drawn((x, y) => (x >= 4 && y >= 4 && x < 28 && y < 28 ? RED : NONE)), N)!;
  assert.ok(Math.abs(small.scale - N / 24) < 1e-9);
});

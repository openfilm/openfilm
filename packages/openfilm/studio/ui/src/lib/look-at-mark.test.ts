/* What is seen in a logo's picture (look-at-mark.ts), on pictures painted here dot by dot. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markOf } from './look-at-mark.ts';

type Dot = readonly [number, number, number, number];
const NONE: Dot = [0, 0, 0, 0];
const dot = (hex: string, alpha = 255): Dot => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), alpha];
function paint(w: number, h: number, at: (x: number, y: number) => Dot): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set(at(x, y), (y * w + x) * 4);
  return out;
}

test('a disc with nothing behind it: its rim, its colors, and the empty room around it', () => {
  const disc = paint(100, 100, (x, y) => { const d = Math.hypot(x - 49.5, y - 49.5); return d > 31 ? NONE : d > 30 ? dot('#1f3b2d', 120) : d > 16 ? dot('#1f3b2d') : dot('#f3e9d8'); });
  const seen = markOf(disc, 100, 100);
  assert.deepEqual([seen.clear, seen.edge, seen.ground, seen.inks], [true, '#1f3b2d', undefined, ['#1f3b2d', '#f3e9d8']]);
  assert.equal(seen.ratio, 1);
  assert.deepEqual(seen.trim, [19, 19, 19, 19]);
  const sun = markOf(paint(100, 100, (x, y) => (Math.hypot(x - 49.5, y - 49.5) > 48 ? NONE : Math.hypot(x - 70, y - 30) < 6 ? dot('#c8643b') : Math.hypot(x - 30, y - 30) < 6 ? dot('#777777') : dot('#1f3b2d'))), 100, 100);
  assert.deepEqual(sun.inks, ['#1f3b2d', '#c8643b'], 'a small lively color is one of them, a small grey is not');
});

test('a wide word on white: the white is its ground, and it is as wide as the word', () => {
  /* a JPEG's white is not quite one white */
  const word = paint(200, 200, (x, y) => (x >= 30 && x < 170 && y >= 90 && y < 110 ? dot('#e5432d') : dot((x + y) % 7 ? '#ffffff' : '#fdfdfe')));
  const seen = markOf(word, 200, 200);
  assert.deepEqual([seen.clear, seen.edge, seen.ground, seen.inks], [false, undefined, '#ffffff', ['#e5432d']]);
  assert.ok(seen.ratio > 5 && seen.ratio < 7, `${seen.ratio}`);
  assert.ok(seen.trim![0] > 40 && seen.trim![1] < 15, 'with a little of the white left around it');
});

test('one that fills its picture is left as it is, an icon with round corners is on its own color, a photo on none', () => {
  const full = markOf(paint(60, 30, () => dot('#222222')), 60, 30);
  assert.deepEqual([full.clear, full.ground, full.ratio, full.trim], [false, '#222222', 2, undefined], 'one flat color: nothing is told apart from it');
  const icon = markOf(paint(100, 100, (x, y) => {
    const [cx, cy] = [Math.max(20 - x, x - 79, 0), Math.max(20 - y, y - 79, 0)];
    return Math.hypot(cx, cy) > 20 ? NONE : x > 30 && x < 70 && y > 30 && y < 70 ? dot('#ffffff') : dot('#1a93fe');
  }), 100, 100);
  assert.deepEqual([icon.clear, icon.ground], [false, '#1a93fe']);
  const photo = markOf(paint(80, 60, (x, y) => [x * 3, y * 4, (x * y) % 255, 255]), 80, 60);
  assert.deepEqual([photo.clear, photo.ground, photo.trim], [false, undefined, undefined]);
  const nothing = markOf(paint(10, 10, () => NONE), 10, 10);
  assert.deepEqual(nothing, { ratio: 1, clear: true, inks: [] });
});

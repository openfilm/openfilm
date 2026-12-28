import { test } from 'node:test';
import assert from 'node:assert/strict';
import { histogramOf, leanOf, levelsOf, vectorOf, waveOf, type ScopePicture, type Trace } from './scopes.ts';

/** A picture `w` × `h` of `color(x, y)`. */
const picture = (w: number, h: number, color: (x: number, y: number) => readonly number[]): ScopePicture => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...color(x, y), 255].slice(0, 4), 4 * (x + w * y));
  return { w, h, data };
};
/** Where a trace is lit: [column, row from the top]. */
const lit = (t: Trace) => Array.from({ length: t.w * t.h }, (_, i) => i).filter((i) => t.data[4 * i + 3]! > 0).map((i) => [i % t.w, Math.floor(i / t.w)]);

test('the waveform: a ramp from black to white climbs from its foot to its top, each column where its light is', () => {
  const ramp = picture(256, 4, (x) => [x, x, x]);
  const { w, traces } = levelsOf(ramp);
  assert.equal(w, 256);
  for (let x = 0; x < 256; x++) assert.equal(traces[0]![x + 256 * x], 4);
  assert.deepEqual(lit(waveOf(ramp)).sort((a, b) => a[0]! - b[0]!), Array.from({ length: 256 }, (_, x) => [x, 255 - x]));
});

test('drawn small, no level is left out', () => {
  const ramp = picture(256, 4, (x) => [x, x, x]), small = waveOf(ramp, false, 100);
  assert.equal(small.h, 100);
  assert.deepEqual([...new Set(lit(small).map(([x]) => x))].length, 256, 'every column is lit');
  assert.equal(lit(vectorOf(picture(4, 4, () => [90, 90, 90]), 90)).length, 1);
});

test('the parade: red, green and blue side by side, each at its own level', () => {
  const flat = picture(30, 10, () => [200, 100, 50]), wave = waveOf(flat, true);
  assert.equal(wave.w, 30);
  for (const [x, y] of lit(wave)) assert.equal(y, 255 - [200, 100, 50][Math.floor(x! / 10)]!, `column ${x}`);
  assert.equal(lit(wave).length, 30);
});

test('the vectorscope: gray in the middle, red up, blue right, further out the purer', () => {
  const at = (color: number[]) => { const [[x, y] = []] = lit(vectorOf(picture(4, 4, () => color))); return [x! - 127.5, 127.5 - y!]; };
  assert.ok(at([90, 90, 90]).every((v) => Math.abs(v) <= 0.5));
  const [rx, ry] = at([255, 0, 0]), [bx, by] = at([0, 0, 255]), [, half] = at([160, 60, 60]);
  assert.ok(ry! > 120 && rx! < 0 && bx! > 120 && by! < 0, JSON.stringify([rx, ry, bx, by]));
  assert.ok(half! > 20 && half! < ry!);
  assert.deepEqual(leanOf(1, 1, 1).map((v) => Math.round(v * 1e9)), [0, 0]);
});

test('the histogram: as much as there is at a level; bars of black do not hide the rest; what is clear is not counted', () => {
  const p = picture(100, 10, (x, y) => (y < 5 ? [0, 0, 0] : x < 80 ? [60, 60, 60] : [180, 180, 180]));
  const [red, , , light] = histogramOf(p);
  assert.equal(red![60], 1);
  assert.equal(light![180], Math.sqrt(100 / 400));
  assert.equal(red![0], 1, 'past the top, not above it');
  const cut = picture(10, 10, (x) => (x < 5 ? [255, 0, 0, 0] : [60, 60, 60]));
  assert.equal(histogramOf(cut)[0]![255], 0);
  assert.equal(lit(waveOf(cut)).length, 5);
  assert.deepEqual(histogramOf(picture(4, 4, () => [0, 0, 0]))[3]![0], 1, 'all black is there still');
});

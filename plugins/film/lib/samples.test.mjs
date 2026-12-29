import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOMENT_FRAMES, momentTimes, reviewFrames, sheetTimes } from './samples.mjs';

test('a sheet takes both ends of the stretch, not one step short of the last', () => {
  const times = sheetTimes(0, 12, 12);
  assert.equal(times.length, 12);
  assert.equal(times[0], 0);
  assert.equal(times.at(-1), 12);
  assert.ok(times.every((t, i) => i === 0 || t > times[i - 1]), 'each frame is later than the one before');
  /* the old 0, 1, 2 … 11 never drew the twelfth second */
  assert.ok(!times.includes(11) || times.at(-1) === 12);
});

test('two frames are the two ends; one frame is the start of the stretch', () => {
  assert.deepEqual(sheetTimes(2, 6, 2), [2, 6]);
  assert.deepEqual(sheetTimes(2, 6, 1), [2]);
});

test('a range keeps its own ends, and the steps between them are even', () => {
  const times = sheetTimes(3, 4, 4);
  assert.equal(times.length, 4);
  assert.equal(times[0], 3);
  assert.equal(times[3], 4);
  assert.ok(Math.abs(times[1] - (3 + 1 / 3)) < 1e-12);
  assert.ok(Math.abs(times[2] - (3 + 2 / 3)) < 1e-12);
});

test('a count that is not a whole number is rounded, and one below one still draws a frame', () => {
  assert.equal(sheetTimes(0, 10, 2.6).length, 3);
  assert.deepEqual(sheetTimes(0, 10, 0), [0]);
  assert.deepEqual(sheetTimes(0, 10, Number.NaN), [0]);
});

test('several moments are drawn in their order: a time once, a range its start, middle and end (or --count frames)', () => {
  assert.equal(MOMENT_FRAMES, 3);
  assert.deepEqual(momentTimes([[8, 9], 26.5, [36, 37]]), [8, 8.5, 9, 26.5, 36, 36.5, 37]);
  assert.deepEqual(momentTimes([[8, 9], 26.5], 2), [8, 9, 26.5]);
  assert.deepEqual(momentTimes([4, 2]), [4, 2], 'as given, not sorted');
});

test('review samples are bounded, on the exported frame grid and local to the selected range', () => {
  assert.deepEqual(reviewFrames(24, 1, 24, [1]), [0]);
  assert.deepEqual(reviewFrames(0, 3, 24, [1 / 24]), [0, 1, 2]);
  const part = reviewFrames(24, 96, 24, [0.5, 3, 3, 6]);
  assert.equal(part[0], 0);
  assert.equal(part.at(-1), 95);
  assert.ok(part.includes(47) && part.includes(48));
  const dense = reviewFrames(0, 86400, 24, Array.from({ length: 3600 }, (_, i) => i));
  assert.ok(dense.length <= 24 && dense.length > part.length);
  assert.deepEqual(dense, [...new Set(dense)].sort((a, b) => a - b));
  assert.equal(dense[0], 0);
  assert.equal(dense.at(-1), 86399);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { motionShown } from './motion-shown.ts';

const words = { startMs: 1000, endMs: 5000, ms: 500 };

test('the way in is played from the start, the way out to the end, each with a little of it at rest', () => {
  assert.deepEqual(motionShown('in', words, 3000), { startMs: 1000, endMs: 1900, restMs: 3000 });
  assert.deepEqual(motionShown('out', words, 3000), { startMs: 4100, endMs: 5000, restMs: 3000 });
  assert.deepEqual(motionShown('whole', words, 3000), { startMs: 1000, endMs: 5000, restMs: 3000 });
});

test('a loop is played from the playhead, two rounds of it at least; near the end, or past it, from earlier', () => {
  const loop = { ...words, ms: 1600 };
  assert.deepEqual(motionShown('loop', loop, 1200), { startMs: 1200, endMs: 4400, restMs: 1200 });
  assert.deepEqual(motionShown('loop', loop, 4900), { startMs: 1800, endMs: 5000, restMs: 4900 });
  assert.deepEqual(motionShown('loop', { ...words, ms: 300 }, 2000), { startMs: 2000, endMs: 3500, restMs: 2000 });
  assert.deepEqual(motionShown('loop', { startMs: 0, endMs: 900, ms: 1600 }, 300), { startMs: 0, endMs: 900, restMs: 300 }, 'shorter than a round: all of it');
});

test('however many are tried, the playhead is where it was', () => {
  let now = 2500;
  for (const way of ['loop', 'loop', 'out', 'in', 'loop'] as const) now = motionShown(way, { ...words, ms: 1000 }, now).restMs;
  assert.equal(now, 2500);
});

test('where the thing would not be seen, the playhead rests where it is', () => {
  assert.equal(motionShown('in', words, 1000).restMs, 1900, 'not at its first moment, where it is still coming in');
  assert.equal(motionShown('out', words, 4900).restMs, 4100, 'not where it is already going');
  assert.equal(motionShown('in', words, 9000).restMs, 1900);
  assert.equal(motionShown('loop', { ...words, ms: 1600 }, 9000).restMs, 4960, 'a frame before its end');
  assert.equal(motionShown('loop', { ...words, ms: 1600 }, 0).restMs, 4200);
  assert.equal(motionShown('whole', words, 0).restMs, 4960);
});

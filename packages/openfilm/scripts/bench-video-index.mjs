// Simulate long closed GOPs with out-of-order presentation, in microseconds.
import assert from 'node:assert/strict';
import { presentationOrder } from '../src/video-index.mjs';

function original(samples) {
  const order = new Uint32Array(samples.length);
  let reordered = false;
  for (let i = 0; i < order.length; i++) {
    order[i] = i;
    if (i && samples[i].pts < samples[i - 1].pts) reordered = true;
  }
  return reordered ? order.sort((a, b) => samples[a].pts - samples[b].pts) : order;
}
for (const n of [1024, 30000, 120000]) {
  const samples = Array.from({ length: n }, (_, i) => ({ pts: Math.round(((i & ~3) + [0,3,1,2][i % 4]) * 1001000 / 30) }));
  const check = original(samples);
  for (const fn of [original, presentationOrder]) {
    const ms = [];
    for (let i = -4; i < 21; i++) {
      const start = performance.now();
      const actual = fn(samples);
      if (i >= 0) ms.push(performance.now() - start);
      assert.deepEqual(actual, check);
    }
    console.log(n, fn.name, 'median ms', +ms.sort((a,b) => a-b)[10].toFixed(4));
  }
}

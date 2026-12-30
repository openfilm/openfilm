import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overallOf, overallWheel } from './overall.ts';

test('the overall wheel reads every 0.05 EV step from -4 through +4, including both ends', () => {
  const stops = Array.from({ length: 161 }, (_, i) => (i - 80) / 20);
  assert.deepEqual(stops.map((ev) => overallOf(overallWheel(31, -28, ev)).exposure), stops);
});

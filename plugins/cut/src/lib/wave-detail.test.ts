import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinWaveDetail, waveDetailRange } from './wave-detail.ts';

test('zoom requests just the source chunks on screen and skips overviews, empty slices and mixes', () => {
  assert.equal(waveDetailRange(0, 10000, 800, 60000, 15000), null);
  assert.equal(waveDetailRange(0, 1000, 1000, 60000, 0), null);
  assert.equal(waveDetailRange(60000, 1000, 1000, 60000, 15000), null);
  assert.deepEqual(waveDetailRange(14000, 1000, 1000, 60000, 15000), { first: 0, last: 0 });
  assert.deepEqual(waveDetailRange(14500, 1000, 1000, 60000, 15000), { first: 0, last: 1 });
  assert.deepEqual(waveDetailRange(15000, 1000, 1000, 60000, 15000), { first: 1, last: 1 });
  assert.deepEqual(waveDetailRange(59500, 1000, 1000, 60000, 15000), { first: 3, last: 3 });
});

test('a short read does not shift later clicks, and a partial last chunk ends at its actual length', () => {
  const parts = [{ peaks: [0, 0.1], peakMs: 1, durationMs: 2 }, { peaks: [0.4, 0], peakMs: 1, durationMs: 1.5 }];
  assert.deepEqual(joinWaveDetail(parts, 3), { durationMs: 4.5, peakMs: 1, peaks: [0, 0.1, 0, 0.4, 0] });
  assert.equal(joinWaveDetail(parts.slice(1), 3), parts[1]);
});

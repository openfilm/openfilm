import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simdPeakCounter } from './waveform-kernel.mjs';
import { scalarPeakCounter } from '../studio/server/derived.mjs';

test('Rust SIMD peaks match the scalar stream, even across partial samples and interleaved recordings', () => {
  const bytes = Buffer.alloc(135_791);
  for (let i = 0; i + 1 < bytes.length; i += 2) bytes.writeInt16LE(Math.round(28000 * Math.sin(i / 33) * (i % 853) / 853), i);
  bytes.writeInt16LE(-32768, 398);
  bytes.writeInt16LE(32767, 64000);
  const counts = [0, 1, 2, 399, 400, 401, 1199, 1200, 1201, 1202, 12800, 64000, 64001, bytes.length];
  const pairs = counts.map((length) => ({ fast: simdPeakCounter(24000, 40), old: scalarPeakCounter(), length }));
  let at = 0;
  for (const n of [1, 4, 12, 382, 1, 917, 64000, 77330]) {
    for (const { fast, old, length } of pairs) {
      const piece = bytes.subarray(at, Math.min(at + n, length));
      fast.add(piece);
      old.add(piece);
    }
    at += n;
  }
  for (const { fast, old } of pairs) assert.deepEqual(fast.done(), old.done());
  for (const hz of [200, 1000]) assert.equal(simdPeakCounter(24000, hz), null);
  const quiet = simdPeakCounter(24000, 40);
  quiet.add(Buffer.from([1, 0]));
  assert.deepEqual(quiet.done(), { peaks: [0.00003], peakMs: 25, duration: 1 / 24000 });
});

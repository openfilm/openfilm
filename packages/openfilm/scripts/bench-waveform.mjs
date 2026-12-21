// Pass a mono signed LE 16-bit 24 kHz PCM file to replay a real waveform.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scalarPeakCounter } from '../studio/server/derived.mjs';
import { simdPeakCounter } from '../src/waveform-kernel.mjs';

const bytes = readFileSync(process.argv[2]);
assert.ok(bytes.length > 400);
const expected = scalarPeakCounter();
expected.add(bytes);
const reference = expected.done();
for (const [name, make] of Object.entries({ scalarPeakCounter, simdPeakCounter: () => simdPeakCounter(24000, 40) })) {
  const samples = [];
  for (let n = -3; n < 15; n++) {
    const start = performance.now();
    const counter = make();
    for (let i = 0; i < bytes.length; i += 65535) counter.add(bytes.subarray(i, i + 65535));
    const actual = counter.done();
    const ms = performance.now() - start;
    assert.deepEqual(actual, reference);
    if (n >= 0) samples.push(ms);
  }
  samples.sort((a, b) => a - b);
  console.log(name, { seconds: reference.duration, peaks: reference.peaks.length, medianMs: +samples[7].toFixed(4) });
}

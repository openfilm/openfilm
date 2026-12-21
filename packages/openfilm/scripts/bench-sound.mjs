// Time one second through the preview/export bus, excluding input generation and encoding.
import { createHash } from 'node:crypto';
import { Bus, RATE } from '../src/sound-engine.mjs';

const results = [];
for (const [name, level] of [['quiet', 0.2], ['tone', 0.6], ['loud', 1.15], ['bursts', 0.3]]) {
  const left = new Float32Array(RATE), right = new Float32Array(RATE);
  const outL = new Float32Array(RATE), outR = new Float32Array(RATE);
  for (let i = 0; i < RATE; i++) {
    const gain = name === 'bursts' && i % 4800 < 600 ? 1.5 : level;
    left[i] = gain * Math.sin(2 * Math.PI * 220 * i / RATE);
    right[i] = gain * Math.sin(2 * Math.PI * 439 * i / RATE);
  }
  for (const block of [128, 4096]) {
    const bus = new Bus();
    const blocks = Array.from({ length: Math.ceil(RATE / block) }, (_, i) =>
      [left, right, outL, outR].map((a) => a.subarray(i * block, (i + 1) * block)));
    const times = [];
    for (let pass = -5; pass < 15; pass++) {
      bus.reset();
      const start = performance.now();
      for (const channels of blocks) bus.process(...channels);
      if (pass >= 0) times.push(performance.now() - start);
    }
    const digest = createHash('sha256').update(outL).update(outR).digest('hex').slice(0, 16);
    times.sort((a, b) => a - b);
    results.push({ name, block, medianMs: +times[7].toFixed(3), maxMs: +times.at(-1).toFixed(3), digest });
  }
}
console.table(results);

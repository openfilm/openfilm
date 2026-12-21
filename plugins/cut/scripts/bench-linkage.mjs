// node plugins/cut/scripts/bench-linkage.mjs [shots] [baseline commit hash]
// Repeated drag plans on the same tracks with the default magnet and
// linkage settings. Excludes pointer handling, React and frame rendering.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';

const count = Number(process.argv[2] ?? 1000);
assert.ok(Number.isSafeInteger(count) && count >= 32);
const baseline = process.argv[3];
if (baseline) {
  // Only substitute the planner. Keep the fixture, imports and runtime fixed.
  assert.match(baseline, /^[a-f0-9]{7,40}$/i);
  const url = new URL('../../film/src/lib/timeline-edit.ts', import.meta.url).href;
  const source = execFileSync('git', ['show', baseline + ':plugins/film/src/lib/timeline-edit.ts'], { encoding: 'utf8' });
  registerHooks({
    load(id, context, next) {
      return id === url ? { source, format: 'module-typescript', shortCircuit: true } : next(id, context);
    },
  });
}
const { planMove } = await import('../../film/src/lib/timeline-edit.ts');
const clips = (prefix, at, dur) => Array.from({ length: count }, (_, i) => ({
  id: prefix + i, startMs: 1000 * i + at, endMs: 1000 * i + at + dur,
  speed: 1, inMs: 0, sourceMs: 10000,
  ...(prefix !== 'shot' && i % 2 === 0 ? { link: 'pair' + i } : {}),
}));
const tracks = [
  { index: 0, role: 'mg', clips: clips('title', 100, 700) },
  { index: 1, role: 'video', clips: clips('shot', 0, 1000) },
  { index: 2, role: 'audio', clips: clips('fx', 200, 250) },
];
const digest = createHash('sha256');
const samples = [];
for (let i = -3; i < 15; i++) {
  const shift = Math.floor(count / 3) + i;
  const drag = {
    ids: ['shot0'], mode: 'place', magnet: true, linkage: true,
    deltaMs: 1000 * shift, pointerMs: 1000 * shift + 800,
  };
  const start = performance.now();
  const plan = planMove(tracks, drag);
  const elapsed = performance.now() - start;
  assert.equal(plan.landMs, 1000 * shift);
  assert.equal(plan.placed.size, (shift + 1) * tracks.length);
  assert.equal(plan.placed.get('title0').startMs, 1000 * shift + 100);
  assert.equal(plan.placed.get('fx0').startMs, 1000 * shift + 200);
  digest.update(JSON.stringify([plan.ops, [...plan.placed]]));
  if (i >= 0) samples.push(elapsed);
}
samples.sort((a, b) => a - b);
console.log({
  planner: baseline ?? 'working tree', clips: tracks.length * count, medianMs: +samples[7].toFixed(3),
  maxMs: +samples.at(-1).toFixed(3), digest: digest.digest('hex'),
});

// Check matching interactive and batch runs of scripts/check-shot.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [a, b] = process.argv.slice(2);
assert(a && b, 'Pass two QA directories, editor first');
const load = folder => JSON.parse(readFileSync(join(folder, 'verification.json'), 'utf8'));
const x = load(a), y = load(b);
assert(x.passed && y.passed, 'Both tests must have finished successfully.');
assert.equal(x.source, 'editor');
assert.equal(y.source, 'batch');
assert.deepEqual(x.roundtrip.map(r => r.checks.map(c => c.cut)), y.roundtrip.map(r => r.checks.map(c => c.cut)));
const bytes = 320 * 180 * 3;
function rgb(file) {
  return execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-vf', 'scale=320:180',
    '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
  { maxBuffer: 64 * bytes, windowsHide: true, timeout: 30000 });
}
for (let i = 0; i < x.roundtrip.length; i++) {
  const left = rgb(x.roundtrip[i].video), right = rgb(y.roundtrip[i].video);
  assert.equal(left.length, 48 * bytes);
  assert.equal(left.length, right.length);
  // A short exposure transition may vary with engine warmup. Check temporal alignment
  // separately so a whole-frame offset cannot pass just because the scene moves slowly.
  const errors = [], displaced = [];
  for (let f = 0; f < left.length; f += bytes) {
    const distance = offset => {
      let delta = 0;
      for (let j = f; j < f + bytes; j++) delta += Math.abs(left[j] - right[j + offset]);
      return delta / bytes;
    };
    const current = distance(0);
    errors.push(current);
    if ((f && distance(-bytes) < current) || (f + bytes < left.length && distance(bytes) < current)) displaced.push(f / bytes);
  }
  const mean = errors.reduce((s, e) => s + e, 0) / errors.length, worst = Math.max(...errors);
  console.log({ video: x.roundtrip[i].video, frames: errors.length, mean, worst, frame: errors.indexOf(worst) });
  assert.deepEqual(displaced, [], 'A neighboring frame is a closer match.');
  assert(mean < 5 && worst < 10, 'Check the lighting, animation timing and camera cuts in both editors.');
}

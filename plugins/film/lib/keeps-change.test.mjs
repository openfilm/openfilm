import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changeAlike, masterKeepsChange, momentsOf } from './keeps-change.mjs';

test('short masters check the actual pictures, including overlapping moments and frozen frames',
  { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-master-'));
    try {
      const clip = (name, expression) => {
        const file = join(dir, name + '.mov');
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
          'nullsrc=s=64x48:r=30,geq=lum=' + expression + ':cb=128:cr=128', '-frames:v', '20', '-c:v', 'png', file]);
        return file;
      };
      const moving = clip('moving', '80+N*4'), still = clip('still', '80');
      const check = (master, frames, signal = new AbortController().signal) =>
        masterKeepsChange(moving, master, 'format=yuv420p', { w: 64, h: 48 }, frames, signal);
      for (const n of [5, 7, 20]) {
        assert.equal(await check(moving, n), true);
        assert.equal(await check(still, n), false);
      }
      assert.equal(await check(moving, 30), false);
      await assert.rejects(check(moving, 20, AbortSignal.abort()));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

test('moments looked at: runs of four frames spread over the part, none past its end', () => {
  const moments = momentsOf(0, 300);
  assert.equal(moments.length, 5);
  assert.deepEqual(moments[0], [30, 31, 32, 33]);
  assert.ok(moments.every((run) => run.length === 4 && run.every((f) => f < 300)));
  assert.deepEqual(momentsOf(0, 3), []);
});

test('changes kept where the picture is flat: a grain held still is not, one that moves with the frames is', () => {
  const w = 64, h = 64, run = 4;
  /* a flat gray whose every pixel moves by a level from frame to frame, as a dither does */
  const grain = (/** @type {number} */ seed) => {
    let s = seed;
    return Buffer.from(Array.from({ length: w * h }, () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return 100 + (s % 3); }));
  };
  const source = Buffer.concat([0, 1, 2, 3].map(grain));
  /* kept: the same frames, give or take a level here and there */
  const near = Buffer.from(source.map((v, i) => (i % 97 === 0 ? v + 1 : v)));
  assert.ok(/** @type {number} */ (changeAlike(source, near, w, h, run)) > 0.9);
  /* held still: every frame the first one */
  const frozen = Buffer.concat([grain(0), grain(0), grain(0), grain(0)]);
  assert.ok(/** @type {number} */ (changeAlike(source, frozen, w, h, run)) < 0.1);
  /* a still picture has nothing to keep */
  const still = Buffer.concat([grain(5), grain(5), grain(5), grain(5)]);
  assert.equal(changeAlike(still, still, w, h, run), null);
});

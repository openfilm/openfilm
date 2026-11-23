import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeAlike, momentsOf } from './keeps-change.mjs';

test('moments looked at: runs of four frames spread over the part, none past its end', () => {
  const moments = momentsOf(0, 300, 30, 10);
  assert.equal(moments.length, 5);
  assert.deepEqual(moments[0], [30, 31, 32, 33].map((f) => f / 30));
  assert.ok(moments.every((run) => run.length === 4 && run.every((t) => t < 10)));
  assert.deepEqual(momentsOf(0, 3, 30, 0.1), []);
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

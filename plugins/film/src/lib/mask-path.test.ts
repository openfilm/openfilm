import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_POINTS, isMaskPath, mirroredPath, onSide, pathOfPoints, pathPoints, pathReach, placedPoints, sideOf } from '../../lib/mask-path.mjs';

const LEAF = 'M-1 -1L1 -0.4C1 0.4 0.5 1 0 1C-0.6 1 -1 0.2 -1 -1Z';

test('a closed line of straight and curved sides reads as its points, and is written as it was', () => {
  const points = pathPoints(LEAF)!;
  assert.deepEqual(points.map((p) => [p.x, p.y]), [[-1, -1], [1, -0.4], [0, 1]]);
  assert.deepEqual([points[1]!.ox, points[1]!.oy, points[2]!.ix, points[2]!.iy], [0, 0.8, 0.5, 0]);
  /* its last side comes back to the first point: that point's way in */
  assert.deepEqual([points[0]!.ix, points[0]!.iy], [0, 1.2]);
  assert.equal(pathOfPoints(points), LEAF);
  assert.equal(pathOfPoints(pathPoints('M0,0 L 1,0 L1 1 Z')!), 'M0 0L1 0L1 1Z');
});

test('anything else is no such line', () => {
  for (const d of ['', 'M0 0Z', 'M0 0L1 1', 'M0 0L1 0L1 1ZM0 0L1 0L1 1Z', 'M0 0l1 0l1 1Z', 'M0 0A1 1 0 0 1 1 1Z', 'L0 0L1 1Z', 'M0 0L1Z', 'M0 0C1 1 1 1Z', 'M0 0L1 0L1 1Z 3']) {
    assert.equal(isMaskPath(d), false, d);
  }
  const many = (n: number) => `M0 0${Array.from({ length: n - 1 }, (_, i) => `L${i} ${i * i}`).join('')}Z`;
  assert.equal(isMaskPath(many(MAX_POINTS)), true);
  assert.equal(isMaskPath(many(MAX_POINTS + 1)), false);
});

test('how far it reaches: its curves past its points', () => {
  const at = pathReach(pathPoints('M-1 0C-1 -2 1 -2 1 0L0 1Z')!);
  assert.deepEqual([at.x0, at.x1, at.y1], [-1, 1, 1]);
  assert.ok(Math.abs(at.y0 + 1.5) < 1e-9);
  const points = pathPoints(LEAF)!;
  const reach = pathReach(points);
  points.forEach((_, i) => {
    for (let t = 0; t <= 1; t += 0.05) {
      const p = onSide(sideOf(points, i), t);
      assert.ok(p.x >= reach.x0 - 1e-6 && p.x <= reach.x1 + 1e-6 && p.y >= reach.y0 - 1e-6 && p.y <= reach.y1 + 1e-6);
    }
  });
});

test('moved, sized, and seen in a mirror', () => {
  assert.equal(pathOfPoints(placedPoints(pathPoints('M0 0L1 0L1 1Z')!, 2, 3, 1, -1)), 'M1 -1L3 -1L3 2Z');
  assert.equal(mirroredPath('M-1 -1L1 -1C1 0 0.5 1 0 1Z'), 'M1 -1L-1 -1C-1 0 -0.5 1 0 1Z');
  assert.equal(mirroredPath(mirroredPath(LEAF)), LEAF);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceMsAt, speedAtMs } from '@openfilm/film/page';
import {
  averageOf, curveNamed, curveSpeed, heightOf, momentWith, movedPoint, pointsOf, shownPoints, SPEED_CURVES, speedAtHeight, speedOnLine, withoutPoint, withPoint, writtenCurve,
} from './speed-curve.ts';

const clip = { startMs: 1000, endMs: 5000, inMs: 2000, speed: 1.5 };

test('a curve put on a clip is written by the seconds of its file, and read back as it was drawn', () => {
  for (const { id } of SPEED_CURVES) {
    const points = pointsOf(id);
    for (const reverse of [false, true]) {
      const { curve, speed } = writtenCurve(points, { ...clip, reverse });
      /* the part it plays stays: 2 s to 8 s of its file */
      const now = { ...clip, reverse, curve, speed, endMs: clip.startMs + 6000 / speed };
      assert.equal(curve[0]![0], 2);
      assert.equal(curve.at(-1)![0], 8);
      assert.ok(Math.abs(speed - averageOf(points)) < 1e-3, `${id}: ${speed} against ${averageOf(points)}`);
      const back = shownPoints(now);
      assert.equal(back.length, points.length);
      back.forEach((p, i) => { assert.ok(Math.abs(p.x - points[i]!.x) < 2e-3); assert.ok(Math.abs(p.v / points[i]!.v - 1) < 2e-3); });
      assert.equal(curveNamed(back), id);
      /* and it plays so: as fast at its start as its first point says, the end of its part last */
      assert.ok(Math.abs(speedAtMs(now, 0) / points[0]!.v - 1) < 2e-3);
      assert.ok(Math.abs(sourceMsAt(now, now.endMs - now.startMs) - (reverse ? 2000 : 8000)) < 1);
    }
  }
});

test('without a curve the box shows the one speed, and a trimmed clip the part it still plays', () => {
  assert.deepEqual(shownPoints(clip), [{ x: 0, v: 1.5 }, { x: 1, v: 1.5 }]);
  const { curve } = writtenCurve(pointsOf('bullet'), { startMs: 0, endMs: 6000, inMs: 0, speed: 1 });
  const cut = shownPoints({ startMs: 0, endMs: 1000, inMs: 0, speed: 3, curve });
  assert.equal(cut[0]!.x, 0);
  assert.equal(cut.at(-1)!.x, 1);
  assert.ok(cut.length < curve.length + 1);
});

test('points are added on the line, moved between those beside them, and the ends stay', () => {
  const flat = [{ x: 0, v: 1 }, { x: 1, v: 1 }];
  const one = withPoint(flat, 0.4)!;
  assert.deepEqual([one.i, one.points[1]], [1, { x: 0.4, v: 1 }]);
  assert.equal(withPoint(one.points, 0.405), null);
  const moved = movedPoint(one.points, 1, 1.4, 25);
  assert.deepEqual(moved[1], { x: 0.99, v: 10 });
  assert.equal(movedPoint(moved, 0, 0.5, 2)[0]!.x, 0);
  assert.equal(withoutPoint(moved, 0), null);
  assert.deepEqual(withoutPoint(moved, 1), flat);
  assert.ok(speedOnLine(moved, 0.5) > 1);
  assert.equal(curveSpeed(1.03), 1);
  assert.equal(curveSpeed(0.0123), 0.1);
  for (const v of [0.1, 0.5, 1, 4, 10]) assert.ok(Math.abs(speedAtHeight(heightOf(v)) - v) < 1e-9);
});

test('the moment a clip shows a picture at, once its curve is another one', () => {
  for (const reverse of [false, true]) for (const id of ['hero', 'jump'] as const) {
    const was = { ...clip, reverse }, { curve, speed } = writtenCurve(pointsOf(id), was);
    const now = { ...was, curve, speed, endMs: was.startMs + 6000 / speed };
    for (const x of [0, 0.2, 0.5, 0.9, 1]) {
      const ms = momentWith(pointsOf(id), was, x);
      assert.ok(Math.abs(sourceMsAt(now, ms - now.startMs) - (reverse ? 8000 - x * 6000 : 2000 + x * 6000)) < 1.5, `${id} ${reverse} ${x}`);
    }
  }
});

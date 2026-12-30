import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HUE_CURVES,
  PLAIN_CURVE,
  RGB_CURVES,
  parseColorTransform,
  validateCurve,
  withCurves,
  withHueCurves,
  type Points,
  type RgbCurve,
} from 'openfilm/color';
import {
  constrainDragPoint,
  constrainInsertPoint,
  curveSplineType,
  removesCurvePoint,
  preciseCurvePoint,
  type CurveKind,
} from '../adjust/curve-constraints.ts';

const ALL_KINDS: readonly CurveKind[] = [...RGB_CURVES, ...HUE_CURVES];

test('dragging beyond any edge removes only removable points after the 24 px margin', () => {
  for (const [x, y] of [[-25, 30], [125, 30], [50, -25], [50, 85]]) {
    assert.equal(removesCurvePoint('master', 1, 3, x, y, 100, 60), true);
    assert.equal(removesCurvePoint('red', 0, 3, x, y, 100, 60), false);
    assert.equal(removesCurvePoint('blue', 2, 3, x, y, 100, 60), false);
    assert.equal(removesCurvePoint('hueSat', 0, 3, x, y, 100, 60), true);
    assert.equal(removesCurvePoint('hueSat', 0, 2, x, y, 100, 60), false);
  }
  for (const [x, y] of [[-24, 30], [124, 30], [50, -24], [50, 84], [60, 20]]) {
    assert.equal(removesCurvePoint('master', 1, 3, x, y, 100, 60), false);
  }
});

test('a locked input survives a horizontal drag and a hue curve keeps the vertical offset', () => {
  const p: Points = [[0, 0], [0.4367123, 0.5], [0.9, 0.9]];
  assert.deepEqual(constrainDragPoint('master', p, 1, 0.7, 0.68, true)[1], [0.4367123, 0.68]);
  assert.deepEqual(constrainDragPoint('hueHue', p, 1, 0.7, 0.8, true)[1], [0.4367123, 0.5367]);
  assert.deepEqual(constrainDragPoint('master', p, 1, 0.7, 0.68)[1], [0.7, 0.68]);
});

test('precise edits reject bad text, out-of-bounds values, crossing and pinned inputs without snapping', () => {
  const p: Points = [[0, 0], [0.25, 0.3], [0.5, 0.6], [0.7, 0.75], [1, 1]];
  for (const text of ['', ' ', 'NaN', 'Infinity', '0x1', '1e-2', '0.4px', '-0.3', '1.02', '0.29999', '0.75001']) {
    assert.equal(preciseCurvePoint('red', p, 2, 1, text), null, text);
  }
  assert.equal(preciseCurvePoint('red', p, 0, 0, '0.1'), null);
  assert.equal(preciseCurvePoint('red', p, 2, 0, '0.25999'), null);
  assert.equal(preciseCurvePoint('red', p, 2, 0, '.70'), null);
  assert.deepEqual(preciseCurvePoint('red', p, 2, 0, '0.26')![2], [0.26, 0.6]);
  assert.deepEqual(preciseCurvePoint('red', p, 2, 1, '.75')![2], [0.5, 0.75]);
  assert.deepEqual(p[2], [0.5, 0.6]);
});

test('precise edits preserve the other interpolated coordinate and respect the actual curve scale', () => {
  const p: Points = [[0, 0], [0.4367123, 0.56], [1, 1]];
  assert.deepEqual(preciseCurvePoint('master', p, 1, 1, 0.56 + 0.05)![1], [0.4367123, 0.61]);
  assert.deepEqual(preciseCurvePoint('blue', p, 1, 1, 0.56 - 0.01)![1], [0.4367123, 0.55]);
  assert.equal(preciseCurvePoint('hueSat', PLAIN_CURVE.hueSat, 2, 1, '2.00001'), null);
  assert.deepEqual(preciseCurvePoint('hueSat', PLAIN_CURVE.hueSat, 2, 1, '1.85')![2], [2 / 6, 1.85]);
  assert.equal(preciseCurvePoint('hueHue', [[0, 0], [0.2, 0.3], [0.8, 0.9]], 1, 1, '0.71'), null);
});

function isRgbKind(kind: CurveKind): kind is RgbCurve {
  return (RGB_CURVES as readonly string[]).includes(kind);
}

/** Deterministic PRNG (Mulberry32) so adversarial fuzz runs are 100% reproducible. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertRoundTrips(kind: CurveKind, points: Points, label: string) {
  const type = curveSplineType(kind);
  assert.doesNotThrow(
    () => validateCurve({ points, slopes: points.map(() => 0) }, type, kind),
    `${label}: validateCurve failed for ${JSON.stringify(points)}`,
  );
  const xml = isRgbKind(kind)
    ? withCurves(null, { [kind]: points }, 't')
    : withHueCurves(null, { [kind]: points }, 't');
  assert.doesNotThrow(
    () => parseColorTransform(xml, 't.ctf'),
    `${label}: parseColorTransform failed for ${JSON.stringify(points)}`,
  );
}

test('adversarial drags on hueHue keep y-monotonicity and periodic wrap across neighbors, endpoints, offsets -0.5/+0.5, and tight points', () => {
  // Exact real-world repro: dragging index 2 aggressively past index 3 (y=0.5)
  let pts: Points = PLAIN_CURVE.hueHue.map(([x, y]) => [x, y]);
  pts = constrainDragPoint('hueHue', pts, 2, 0.35, 0.35 + 0.5);
  assert.ok(pts[2]![1] <= pts[3]![1], `expected clamped y <= neighbor, got ${pts[2]![1]} vs ${pts[3]![1]}`);
  assertRoundTrips('hueHue', pts, 'repro index 2 dragged +0.5');

  // Dragging index 2 aggressively below index 1 (y = 1/6)
  pts = constrainDragPoint('hueHue', pts, 2, 0.35, 0.35 - 0.5);
  assert.ok(pts[2]![1] >= pts[1]![1], `expected clamped y >= prev neighbor, got ${pts[2]![1]} vs ${pts[1]![1]}`);
  assertRoundTrips('hueHue', pts, 'index 2 dragged -0.5');

  // Dragging first endpoint way down (-0.5) and way up (+0.5)
  let pFirst = PLAIN_CURVE.hueHue.map(([x, y]) => [x, y]) as Points;
  pFirst = constrainDragPoint('hueHue', pFirst, 0, 0, -0.5);
  assertRoundTrips('hueHue', pFirst, 'first point dragged -0.5');
  pFirst = constrainDragPoint('hueHue', pFirst, 0, 0, 0.5);
  assertRoundTrips('hueHue', pFirst, 'first point dragged +0.5');

  // Float32 wrap ULP trap: y0 = 0.1667 then dragging last point up to y0 + 1 (= 1.1667)
  let pUlp: Points = [[0, 0.1667], [0.1667, 0.1667], [0.3333, 0.3333], [0.5, 0.5], [0.6667, 0.6667], [0.8333, 0.8333]];
  pUlp = constrainDragPoint('hueHue', pUlp, 5, 0.8333, 0.8333 + 0.5);
  assertRoundTrips('hueHue', pUlp, 'ULP trap y0=0.1667 last point +0.5');

  // Dragging last endpoint way down and way up
  let pLast = PLAIN_CURVE.hueHue.map(([x, y]) => [x, y]) as Points;
  pLast = constrainDragPoint('hueHue', pLast, 5, 0.99, 0.99 + 0.5);
  assertRoundTrips('hueHue', pLast, 'last point dragged +0.5 at x=0.99');
  pLast = constrainDragPoint('hueHue', pLast, 5, 0.7, 0.7 - 0.5);
  assertRoundTrips('hueHue', pLast, 'last point dragged -0.5');

  // Tightly spaced neighbors
  let pTight: Points = [[0, 0], [0.2, 0.2], [0.212, 0.212], [0.224, 0.224], [0.8, 0.8]];
  for (const offset of [-0.5, -0.25, 0, 0.25, 0.5]) {
    for (let idx = 0; idx < pTight.length; idx++) {
      const moved = constrainDragPoint('hueHue', pTight, idx, pTight[idx]![0] + (offset > 0 ? 0.4 : -0.4), pTight[idx]![0] + offset);
      assertRoundTrips('hueHue', moved, `tight idx=${idx} offset=${offset}`);
    }
  }

  // Two-point periodic wrap guard (x=0 and x=1 simultaneously would fail OCIO periodic check)
  let pTwo: Points = [[0.1, 0.1], [0.9, 0.9]];
  pTwo = constrainDragPoint('hueHue', pTwo, 0, 0, -0.5);
  pTwo = constrainDragPoint('hueHue', pTwo, 1, 1, 1.5);
  assertRoundTrips('hueHue', pTwo, '2-point hueHue wrap');
});

test('adversarial drags on satSat and RGB curves clamp crossing y and keep endpoints x-pinned', () => {
  for (const kind of ['master', 'red', 'green', 'blue', 'satSat'] as const) {
    // Repro: [[0,0], [0.4,0.8], [0.7,0.3], [1,1]] attempted via dragging
    let pts: Points = [[0, 0], [0.4, 0.4], [0.7, 0.7], [1, 1]];
    pts = constrainDragPoint(kind, pts, 1, 0.4, 0.95);
    assert.ok(pts[1]![1] <= pts[2]![1], `${kind}: index 1 must not exceed index 2 y`);
    assertRoundTrips(kind, pts, `${kind} drag idx 1 up`);

    pts = constrainDragPoint(kind, pts, 2, 0.7, 0.05);
    assert.ok(pts[2]![1] >= pts[1]![1], `${kind}: index 2 must not drop below index 1 y`);
    assertRoundTrips(kind, pts, `${kind} drag idx 2 down`);

    // Endpoints keep x pinned even when dragged horizontally
    const end0 = constrainDragPoint(kind, pts, 0, 0.6, 0.99);
    assert.equal(end0[0]![0], 0, `${kind}: start endpoint x pinned`);
    assert.ok(end0[0]![1] <= end0[1]![1], `${kind}: start endpoint y <= next`);
    assertRoundTrips(kind, end0, `${kind} start endpoint drag`);

    const endLast = constrainDragPoint(kind, pts, pts.length - 1, 0.2, 0.01);
    assert.equal(endLast[endLast.length - 1]![0], 1, `${kind}: end endpoint x pinned`);
    assert.ok(endLast[endLast.length - 1]![1] >= endLast[endLast.length - 2]![1], `${kind}: end endpoint y >= prev`);
    assertRoundTrips(kind, endLast, `${kind} end endpoint drag`);
  }
});

test('constrainInsertPoint avoids degenerate < 0.01 spacing and preserves y-monotonicity', () => {
  // Clicking with extreme y in blank space on hueHue, satSat, and master
  for (const kind of ['hueHue', 'satSat', 'master'] as const) {
    const base: Points = PLAIN_CURVE[kind].map(([x, y]) => [x, y]);
    for (const [x, y] of [
      [0.35, 1.4],
      [0.35, -0.4],
      [0.002, 0.9],
      [0.998, 0.1],
      [0.501, 0.99],
    ] as const) {
      const { points, index } = constrainInsertPoint(kind, base, x, y);
      assert.ok(index >= 0 && index < points.length, `${kind}: valid returned index`);
      for (let i = 1; i < points.length; i++) {
        assert.ok(points[i]![0] - points[i - 1]![0] >= 0.01 - 1e-9, `${kind}: spacing >= 0.01 at ${i}`);
      }
      assertRoundTrips(kind, points, `${kind} insert (${x}, ${y})`);
    }
  }

  // Clicking inside a tight < 0.02 gap selects an existing point instead of creating degenerate overlap
  const tight: Points = [[0, 0], [0.4, 0.4], [0.415, 0.45], [1, 1]];
  const res = constrainInsertPoint('master', tight, 0.408, 0.9);
  assert.equal(res.points.length, tight.length, 'should not insert into < 0.02 gap');
  assert.ok(res.index === 1 || res.index === 2, `should select neighbor point, got ${res.index}`);
  assertRoundTrips('master', res.points, 'tight gap insert fallback');
});

test('non-monotone hue curves (hueSat, hueLum, lumSat) still allow free up/down bending', () => {
  for (const kind of ['hueSat', 'hueLum', 'lumSat'] as const) {
    let pts: Points = PLAIN_CURVE[kind].map(([x, y]) => [x, y]);
    pts = constrainDragPoint(kind, pts, 1, pts[1]![0], 1.85);
    assert.equal(pts[1]![1], 1.85, `${kind} should bend up freely`);
    if (pts.length > 2) {
      pts = constrainDragPoint(kind, pts, 2, pts[2]![0], 0.25);
      assert.equal(pts[2]![1], 0.25, `${kind} should bend down below previous point freely`);
    }
    assertRoundTrips(kind, pts, `${kind} free up/down`);
  }
});

test('adversarial fuzz: hundreds of random drags and clicks across all curve kinds always pass validateCurve and CTF round-trip', () => {
  const rng = mulberry32(20261223);
  for (const kind of ALL_KINDS) {
    let pts: Points = PLAIN_CURVE[kind].map(([x, y]) => [x, y]);
    for (let step = 0; step < 80; step++) {
      const action = rng();
      if (action < 0.25 && pts.length < 12) {
        const tx = rng();
        const ty = kind === 'hueHue' ? tx + (rng() - 0.5) : kind === 'hueSat' || kind === 'hueLum' || kind === 'lumSat' ? rng() * 2 : rng();
        const inserted = constrainInsertPoint(kind, pts, tx, ty);
        pts = inserted.points;
        // Also simulate dragging immediately after insert
        const tx2 = rng();
        const ty2 = kind === 'hueHue' ? tx2 + (rng() - 0.5) : kind === 'hueSat' || kind === 'hueLum' || kind === 'lumSat' ? rng() * 2 : rng();
        pts = constrainDragPoint(kind, pts, inserted.index, tx2, ty2);
      } else {
        const idx = Math.floor(rng() * pts.length);
        const tx = rng();
        const ty = kind === 'hueHue'
          ? tx + (rng() < 0.3 ? (rng() < 0.5 ? -0.5 : 0.5) : (rng() - 0.5))
          : kind === 'hueSat' || kind === 'hueLum' || kind === 'lumSat'
            ? rng() * 2
            : rng();
        pts = constrainDragPoint(kind, pts, idx, tx, ty);
      }
      assertRoundTrips(kind, pts, `fuzz ${kind} step=${step}`);
    }
  }
});

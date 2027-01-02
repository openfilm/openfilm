import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADJUST_OP,
  HUE_CURVES,
  HUE_OP,
  PLAIN_CURVE,
  TONE_OP,
  VIBRANCE_OP,
  compile,
  elementsOf,
  hueCurvesOf,
  pageStages,
  parseColorTransform,
  withAdjust,
  withHueCurves,
  withWheels,
  type HueCurve,
  type Points,
} from 'openfilm/color';

const SAMPLE_POINTS: Record<HueCurve, Points> = {
  hueHue: [[0, 0], [0.25, 0.3], [0.5, 0.45], [0.75, 0.78]],
  hueSat: [[0, 1], [0.25, 1.35], [0.5, 0.7], [0.75, 1.1]],
  hueLum: [[0, 1], [0.25, 1.2], [0.5, 0.85], [0.75, 1]],
  lumSat: [[0, 1], [0.4, 1.25], [1, 0.8]],
  satSat: [[0, 0], [0.35, 0.5], [1, 1]],
};

test('withHueCurves writes HUE_OP and round-trips all 5 hue curves via parseColorTransform and hueCurvesOf', () => {
  for (const kind of HUE_CURVES) {
    const pts = SAMPLE_POINTS[kind];
    const ctf = withHueCurves(null, { [kind]: pts }, 'clip-hue');

    const elems = elementsOf(ctf);
    assert.ok(elems.some((e) => e.name === HUE_OP), `expected element named ${HUE_OP} for ${kind}`);

    const ops = parseColorTransform(ctf, 'looks/shot-clip-hue.ctf');
    const hueOp = ops.find((op) => op.type === 'gradingHueCurve');
    assert.ok(hueOp, `expected parsed gradingHueCurve op for ${kind}`);

    const back = hueCurvesOf(ctf);
    assert.deepEqual(back[kind], pts, `round-trip mismatch for ${kind}`);
    for (const other of HUE_CURVES) {
      if (other !== kind) {
        assert.equal(back[other].length, PLAIN_CURVE[other].length, `untouched curve ${other} point count`);
        for (let i = 0; i < PLAIN_CURVE[other].length; i++) {
          assert.ok(Math.abs(back[other][i]![0] - PLAIN_CURVE[other][i]![0]) < 1e-4, `untouched ${other}[${i}].x`);
          assert.ok(Math.abs(back[other][i]![1] - PLAIN_CURVE[other][i]![1]) < 1e-4, `untouched ${other}[${i}].y`);
        }
      }
    }
  }
});

test('hue curves coexist with adjust, vibrance, and wheels in the same CTF without clobbering each other', () => {
  let ctf = withHueCurves(null, { hueSat: SAMPLE_POINTS.hueSat, satSat: SAMPLE_POINTS.satSat }, 'clip-mix');
  ctf = withAdjust(ctf, { exposure: 0.75, vibrance: 30 }, 'clip-mix');
  ctf = withWheels(ctf, { midtones: { r: 1.08, g: 1.0, b: 0.92, m: 1.0 } }, 'clip-mix');

  const names = elementsOf(ctf).map((e) => e.name);
  assert.ok(names.includes(HUE_OP), 'should keep HUE_OP');
  assert.ok(names.includes(ADJUST_OP), 'should include ADJUST_OP');
  assert.ok(names.includes(TONE_OP), 'should include TONE_OP');
  assert.ok(names.includes(VIBRANCE_OP), 'should include VIBRANCE_OP');

  const back = hueCurvesOf(ctf);
  assert.deepEqual(back.hueSat, SAMPLE_POINTS.hueSat);
  assert.deepEqual(back.satSat, SAMPLE_POINTS.satSat);
});

test('pageStages reports gradingHueCurve in skipped for still/page path while video compile applies it', () => {
  const ctf = withHueCurves(null, { hueSat: SAMPLE_POINTS.hueSat }, 'clip-still-check');
  const result = pageStages([{ name: 'looks/shot-clip-still-check.ctf', text: ctf }]);
  assert.ok(result, 'expected non-null pageStages result when gradingHueCurve is skipped');
  assert.ok(result.skipped.length > 0, 'expected skipped to be non-empty');
  assert.ok(
    result.skipped.some((entry) => entry.includes('gradingHueCurve')),
    `expected skipped to mention gradingHueCurve, got: ${JSON.stringify(result.skipped)}`,
  );

  // Video CTF chain compiles and visibly modifies a saturated color sample
  const ops = parseColorTransform(ctf, 'looks/shot-clip-still-check.ctf');
  const run = compile(ops);
  const out = [0, 0, 0];
  run(0.7, 0.3, 0.2, out);
  assert.ok(
    Math.abs(out[0]! - 0.7) > 1e-4 || Math.abs(out[1]! - 0.3) > 1e-4 || Math.abs(out[2]! - 0.2) > 1e-4,
    'expected compiled video hue curve to transform saturated RGB sample',
  );
});

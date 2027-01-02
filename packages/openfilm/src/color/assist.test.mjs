import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { adjustOf, withAdjust } from './adjust.mjs';
import {
  EXPOSURE_DEFAULTS,
  computeExposureOverlay,
  sampleNeighborhoodRgb,
  solveWhiteBalance,
  validateWhiteBalanceSample,
} from './assist.mjs';
import { parseColorTransform } from './ctf.mjs';
import { compile } from './ops.mjs';

const IN_REC709 = readFileSync(new URL('./transforms/in-rec709.ctf', import.meta.url), 'utf8');
const OUT_REC709 = readFileSync(new URL('./transforms/out-rec709.ctf', import.meta.url), 'utf8');

function evalChain(layerText, rgb8) {
  const ops = [
    ...parseColorTransform(IN_REC709, 'in-rec709.ctf'),
    ...(layerText ? parseColorTransform(layerText, 'shot.ctf') : []),
    ...parseColorTransform(OUT_REC709, 'out-rec709.ctf'),
  ];
  const run = compile(ops);
  const out = [0, 0, 0];
  run(rgb8[0] / 255, rgb8[1] / 255, rgb8[2] / 255, out);
  return out.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
}

function makeStripeFrame(width, height, regions) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = regions(x, y);
      const off = (y * width + x) * 4;
      data[off] = r; data[off + 1] = g; data[off + 2] = b; data[off + 3] = a;
    }
  }
  return data;
}

test('computeExposureOverlay marks highlights in gold, shadows in blue, leaves midtones transparent, and keeps histogram clean', () => {
  // 4 quadrants of 20x10 each: hot [250,250,250], cold [8,8,8], mid [128,128,128], mild [220,220,220]
  const data = makeStripeFrame(40, 20, (x, y) => {
    if (x < 20 && y < 10) return [250, 250, 250];
    if (x >= 20 && y < 10) return [8, 8, 8];
    if (x < 20 && y >= 10) return [128, 128, 128];
    return [220, 220, 220];
  });
  const both = computeExposureOverlay(data, 40, 20, EXPOSURE_DEFAULTS);
  assert.equal(both.overPct, 25);
  assert.equal(both.underPct, 25);
  assert.equal(both.hist128.reduce((a, b) => a + b, 0), 800);
  const midOff = (15 * 40 + 5) * 4;
  assert.equal(both.overlay[midOff + 3], 0);
  assert.deepEqual([...both.overlay.slice(0, 4)], [255, 204, 46, 235]);
  const coldOff = 24 * 4;
  assert.deepEqual([...both.overlay.slice(coldOff, coldOff + 4)], [60, 144, 255, 235]);

  const highOnly = computeExposureOverlay(data, 40, 20, { mode: 'high', high: 93, low: 6 });
  assert.equal(highOnly.overlay[3], 235);
  assert.equal(highOnly.overlay[coldOff + 3], 0);

  const lowOnly = computeExposureOverlay(data, 40, 20, { mode: 'low', high: 93, low: 6 });
  assert.equal(lowOnly.overlay[3], 0);
  assert.equal(lowOnly.overlay[coldOff + 3], 235);

  const lowerHigh = computeExposureOverlay(data, 40, 20, { mode: 'both', high: 80, low: 6 });
  assert.equal(lowerHigh.overPct, 50);
  assert.equal(lowerHigh.underPct, 25);
});

test('sampleNeighborhoodRgb and validateWhiteBalanceSample guard blown, dark, saturated, and transparent points', () => {
  const makeUniform = (rgba) => makeStripeFrame(20, 20, () => rgba);
  assert.deepEqual(validateWhiteBalanceSample(sampleNeighborhoodRgb(makeUniform([254, 253, 252, 255]), 20, 20, 10, 10)), { ok: false, reason: 'blown' });
  assert.deepEqual(validateWhiteBalanceSample(sampleNeighborhoodRgb(makeUniform([10, 20, 25, 255]), 20, 20, 10, 10)), { ok: false, reason: 'dark' });
  assert.deepEqual(validateWhiteBalanceSample(sampleNeighborhoodRgb(makeUniform([35, 35, 35, 255]), 20, 20, 10, 10)), { ok: false, reason: 'dark' });
  assert.deepEqual(validateWhiteBalanceSample(sampleNeighborhoodRgb(makeUniform([200, 40, 40, 255]), 20, 20, 10, 10)), { ok: false, reason: 'saturated' });
  assert.deepEqual(validateWhiteBalanceSample(sampleNeighborhoodRgb(makeUniform([180, 180, 180, 0]), 20, 20, 10, 10)), { ok: false, reason: 'transparent' });
  const valid = sampleNeighborhoodRgb(makeUniform([210, 180, 145, 255]), 20, 20, 10, 10);
  assert.deepEqual(valid.rgb, [210, 180, 145]);
  assert.deepEqual(validateWhiteBalanceSample(valid), { ok: true });
});

test('solveWhiteBalance neutralizes in-range warm, cool, green, and magenta casts through the real ACEScct chain without altering other adjust params', () => {
  const cases = [
    { name: 'warm midtone plate', rgb: [168, 156, 140], expectTempSign: -1 },
    { name: 'cool shade napkin', rgb: [134, 144, 158], expectTempSign: 1 },
    { name: 'green tint wall', rgb: [142, 152, 143], expectTintSign: 1 },
    { name: 'magenta cast grey', rgb: [152, 141, 151], expectTintSign: -1 },
  ];
  for (const c of cases) {
    const solved = solveWhiteBalance(c.rgb, { inputCtf: IN_REC709, mode: 'original' });
    assert.equal(solved.clamped, false, `${c.name}: expected within slider range, got ${JSON.stringify(solved)}`);
    if (c.expectTempSign) assert.equal(Math.sign(solved.temperature), c.expectTempSign, c.name);
    if (c.expectTintSign) assert.equal(Math.sign(solved.tint), c.expectTintSign, c.name);
    // Apply ONLY temperature and tint on top of an existing grade with extreme exposure +4.00 EV, contrast, highlights.
    const base = withAdjust(null, { exposure: 4, contrast: 25, highlights: -20, shadows: 15, saturation: 18 }, 'shot-a');
    const graded = withAdjust(base, { temperature: solved.temperature, tint: solved.tint }, 'shot-a');
    const after = adjustOf(graded);
    assert.equal(after.exposure, 4, `${c.name}: extreme exposure untouched`);
    assert.equal(after.contrast, 25, `${c.name}: contrast untouched`);
    assert.equal(after.highlights, -20, `${c.name}: highlights untouched`);
    assert.equal(after.shadows, 15, `${c.name}: shadows untouched`);
    assert.equal(after.saturation, 18, `${c.name}: saturation untouched`);
    // Evaluate pure WB layer through real in-rec709 -> adjust(wb) -> out-rec709: sampled pixel becomes neutral gray.
    const pureWb = withAdjust(null, { temperature: solved.temperature, tint: solved.tint }, 'shot-wb');
    const neutral = evalChain(pureWb, c.rgb);
    const spread = Math.max(...neutral) - Math.min(...neutral);
    assert.ok(spread <= 2, `${c.name}: expected neutral RGB, got ${JSON.stringify(neutral)} (spread ${spread}) with ${JSON.stringify(solved)}`);
  }
});

test('solveWhiteBalance reports clamping honestly on strong casts beyond slider limits while still reducing cast', () => {
  const rgb = [220, 192, 152];
  const beforeSpread = Math.max(...rgb) - Math.min(...rgb);
  const solved = solveWhiteBalance(rgb, { inputCtf: IN_REC709, mode: 'original' });
  assert.equal(solved.clamped, true);
  assert.equal(solved.temperature, -100);
  const out = evalChain(withAdjust(null, { temperature: solved.temperature, tint: solved.tint }, 'shot-c'), rgb);
  const afterSpread = Math.max(...out) - Math.min(...out);
  assert.ok(afterSpread < beforeSpread, `expected cast reduction ${beforeSpread} -> ${afterSpread}`);
});

test('solveWhiteBalance picker fallback converges when original frame is unavailable', () => {
  const srcRgb = [170, 157, 141];
  const firstLayer = withAdjust(null, { temperature: -25, tint: 8, contrast: 20, saturation: 10 }, 'shot-p');
  const shownRgb = evalChain(firstLayer, srcRgb);
  const solved = solveWhiteBalance(shownRgb, {
    inputCtf: IN_REC709,
    mode: 'picker',
    currentAdjust: { temperature: -25, tint: 8, contrast: 20, saturation: 10 },
  });
  const nextLayer = withAdjust(firstLayer, { temperature: solved.temperature, tint: solved.tint }, 'shot-p');
  const finalRgb = evalChain(nextLayer, srcRgb);
  const spread = Math.max(...finalRgb) - Math.min(...finalRgb);
  assert.ok(spread <= 3, `picker fallback expected neutral RGB, got ${JSON.stringify(finalRgb)} (spread ${spread}) from ${JSON.stringify(solved)}`);
});

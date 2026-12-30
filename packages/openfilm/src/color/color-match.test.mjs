// @ts-check
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cdlXml,
  newCtf,
  setOp,
  parseColorTransform,
  compile,
  identityCdl,
  cdlAtStrength,
  computeShotMatch,
} from './index.mjs';

/**
 * Builds an RGB image around a base color with a gentle 2D gradient.
 * @param {number} width
 * @param {number} height
 * @param {[number, number, number]} baseRgb
 * @param {number} spread
 */
function makeGradientRgb(width, height, [br, bg, bb], spread = 16) {
  const buf = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const fx = width > 1 ? x / (width - 1) - 0.5 : 0;
      const fy = height > 1 ? y / (height - 1) - 0.5 : 0;
      const delta = (fx * 0.7 + fy * 0.3) * spread;
      const o = (y * width + x) * 3;
      buf[o] = Math.max(0, Math.min(255, Math.round(br + delta)));
      buf[o + 1] = Math.max(0, Math.min(255, Math.round(bg + delta * 0.8)));
      buf[o + 2] = Math.max(0, Math.min(255, Math.round(bb + delta * 0.6)));
    }
  }
  return buf;
}

/**
 * Compiles a CDL object through the real OpenFilm CTF parser + evaluator.
 * @param {{ slope: number[], offset: number[], power: number[], saturation: number }} cdl
 */
function compileCdl(cdl) {
  const ctfText = setOp(newCtf('match'), 'match', cdlXml('match', cdl));
  const ops = parseColorTransform(ctfText, 'match.ctf');
  return compile(ops);
}

/**
 * Asserts every CDL parameter is finite and within conservative gentle bounds.
 * @param {{ slope: number[], offset: number[], power: number[], saturation: number }} cdl
 */
function assertGentleFiniteCdl(cdl) {
  for (let c = 0; c < 3; c++) {
    assert.ok(Number.isFinite(cdl.slope[c]), `slope[${c}] must be finite`);
    assert.ok(cdl.slope[c] >= 0.75 - 1e-9 && cdl.slope[c] <= 1.4 + 1e-9, `slope[${c}]=${cdl.slope[c]} out of bounds`);
    assert.ok(Number.isFinite(cdl.offset[c]), `offset[${c}] must be finite`);
    assert.ok(cdl.offset[c] >= -0.08 - 1e-9 && cdl.offset[c] <= 0.08 + 1e-9, `offset[${c}]=${cdl.offset[c]} out of bounds`);
    assert.ok(Number.isFinite(cdl.power[c]), `power[${c}] must be finite`);
    assert.ok(cdl.power[c] >= 0.85 - 1e-9 && cdl.power[c] <= 1.18 + 1e-9, `power[${c}]=${cdl.power[c]} out of bounds`);
  }
  assert.ok(Number.isFinite(cdl.saturation), 'saturation must be finite');
  assert.ok(cdl.saturation >= 0.7 - 1e-9 && cdl.saturation <= 1.35 + 1e-9, `saturation=${cdl.saturation} out of bounds`);
}

describe('color-match', () => {
  it('computeShotMatch reduces RGB distance between dark greenish source and warm bright reference via real CDL engine', () => {
    const w = 32;
    const h = 32;
    const src = makeGradientRgb(w, h, [60, 90, 60], 20);
    const ref = makeGradientRgb(w, h, [170, 130, 100], 24);

    const { cdl, stats } = computeShotMatch(src, w, h, ref, w, h, {
      protectSkin: false,
      srcChannels: 3,
      refChannels: 3,
    });
    assertGentleFiniteCdl(cdl);

    const evalCdl = compileCdl(cdl);
    const out = [0, 0, 0];

    let beforeDistSum = 0;
    let afterDistSum = 0;
    let beforeMadSum = 0;
    let afterMadSum = 0;
    const n = w * h;
    const [refR, refG, refB] = stats.refMean;

    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const r = src[o] / 255;
      const g = src[o + 1] / 255;
      const b = src[o + 2] / 255;

      beforeDistSum += Math.hypot(r - refR, g - refG, b - refB);
      beforeMadSum += (Math.abs(r - refR) + Math.abs(g - refG) + Math.abs(b - refB)) / 3;

      evalCdl(r, g, b, out);
      const mr = Math.max(0, Math.min(1, out[0]));
      const mg = Math.max(0, Math.min(1, out[1]));
      const mb = Math.max(0, Math.min(1, out[2]));

      afterDistSum += Math.hypot(mr - refR, mg - refG, mb - refB);
      afterMadSum += (Math.abs(mr - refR) + Math.abs(mg - refG) + Math.abs(mb - refB)) / 3;
    }

    const beforeDist = beforeDistSum / n;
    const afterDist = afterDistSum / n;
    const beforeMad = beforeMadSum / n;
    const afterMad = afterMadSum / n;

    assert.ok(
      afterDist <= beforeDist * 0.75,
      `expected Euclidean distance to shrink by >= 25%: before=${beforeDist.toFixed(4)}, after=${afterDist.toFixed(4)}`,
    );
    assert.ok(
      afterMad <= beforeMad * 0.75,
      `expected MAD to shrink by >= 25%: before=${beforeMad.toFixed(4)}, after=${afterMad.toFixed(4)}`,
    );
  });

  it('cdlAtStrength returns exact identity at 0 (verified across 500 points in real engine), base at 1, and throws out of [0,1]', () => {
    const base = {
      slope: [1.22, 0.94, 1.08],
      offset: [0.05, -0.03, 0.02],
      power: [0.92, 0.92, 0.92],
      saturation: 1.18,
    };

    const atZero = cdlAtStrength(base, 0);
    assert.deepEqual(atZero, identityCdl());
    assert.notEqual(atZero, identityCdl());

    const atOne = cdlAtStrength(base, 1);
    assert.deepEqual(atOne, base);
    assert.notEqual(atOne, base);

    const atHalf = cdlAtStrength(base, 0.5);
    assert.ok(Math.abs(atHalf.slope[0] - 1.11) < 1e-12);
    assert.ok(Math.abs(atHalf.offset[0] - 0.025) < 1e-12);
    assert.ok(Math.abs(atHalf.power[0] - 0.96) < 1e-12);
    assert.ok(Math.abs(atHalf.saturation - 1.09) < 1e-12);

    // Verify compiled identity CDL leaves 500 pseudo-random points unchanged (< 1e-6).
    const evalZero = compileCdl(atZero);
    const out = [0, 0, 0];
    let seed = 0x12345678;
    const nextRand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    for (let i = 0; i < 500; i++) {
      const r = nextRand();
      const g = nextRand();
      const b = nextRand();
      evalZero(r, g, b, out);
      assert.ok(Math.abs(out[0] - r) < 1e-6, `R mismatch at sample ${i}`);
      assert.ok(Math.abs(out[1] - g) < 1e-6, `G mismatch at sample ${i}`);
      assert.ok(Math.abs(out[2] - b) < 1e-6, `B mismatch at sample ${i}`);
    }

    assert.throws(() => cdlAtStrength(base, -0.1), Error);
    assert.throws(() => cdlAtStrength(base, 1.1), Error);
    assert.throws(() => cdlAtStrength(base, Number.NaN), Error);
    assert.throws(() => cdlAtStrength(base, Number.POSITIVE_INFINITY), Error);
  });

  it('protectSkin dampens offset/slope/saturation shifts on skin-heavy sources while staying finite and gentle', () => {
    const w = 32;
    const h = 32;
    // Skin-heavy source around RGB(200, 140, 110) with small variation.
    const src = makeGradientRgb(w, h, [200, 140, 110], 12);
    // Strongly shifted non-skin cool/dark reference.
    const ref = makeGradientRgb(w, h, [45, 115, 195], 20);

    const guarded = computeShotMatch(src, w, h, ref, w, h, { protectSkin: true });
    const unguarded = computeShotMatch(src, w, h, ref, w, h, { protectSkin: false });

    assertGentleFiniteCdl(guarded.cdl);
    assertGentleFiniteCdl(unguarded.cdl);

    assert.ok(guarded.stats.skinShare > 0.5, `expected high skinShare, got ${guarded.stats.skinShare}`);

    const meanAbsOffset = (/** @type {number[]} */ v) =>
      (Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2])) / 3;
    const meanAbsSlopeDev = (/** @type {number[]} */ v) =>
      (Math.abs(v[0] - 1) + Math.abs(v[1] - 1) + Math.abs(v[2] - 1)) / 3;

    assert.ok(
      meanAbsOffset(guarded.cdl.offset) <= meanAbsOffset(unguarded.cdl.offset) + 1e-6,
      'protectSkin=true should keep mean |offset| <= protectSkin=false',
    );
    assert.ok(
      meanAbsOffset(guarded.cdl.offset) < meanAbsOffset(unguarded.cdl.offset),
      'protectSkin=true should strictly reduce offset magnitude on strongly shifted reference',
    );
    assert.ok(
      meanAbsSlopeDev(guarded.cdl.slope) <= meanAbsSlopeDev(unguarded.cdl.slope) + 1e-6,
      'protectSkin=true should keep mean |slope - 1| <= protectSkin=false',
    );
    assert.ok(
      Math.abs(guarded.cdl.saturation - 1) <= Math.abs(unguarded.cdl.saturation - 1) + 1e-6,
      'protectSkin=true should dampen saturation deviation on skin-heavy source',
    );
  });
});

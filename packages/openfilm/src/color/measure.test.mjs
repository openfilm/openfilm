// @ts-check
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeColorMetrics } from './measure.mjs';

/**
 * Creates a uniform RGB (or RGBA) pixel buffer.
 * @param {number} width
 * @param {number} height
 * @param {[number, number, number]} rgb
 * @param {3 | 4} [channels]
 */
function solidBuffer(width, height, [r, g, b], channels = 3) {
  const buf = new Uint8Array(width * height * channels);
  for (let i = 0; i < width * height; i++) {
    const off = i * channels;
    buf[off] = r;
    buf[off + 1] = g;
    buf[off + 2] = b;
    if (channels === 4) buf[off + 3] = 255;
  }
  return buf;
}

describe('computeColorMetrics', () => {
  it('measures neutral gray with zero skin share and near-zero RGB balance', () => {
    const w = 60, h = 30;
    const buf = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      // Spread evenly across dark (40), mid (128), and bright (210) neutral gray
      const v = i % 3 === 0 ? 40 : i % 3 === 1 ? 128 : 210;
      buf[i * 3] = v;
      buf[i * 3 + 1] = v;
      buf[i * 3 + 2] = v;
    }
    const m = computeColorMetrics(buf, w, h);
    assert.equal(m.skin.refDeg, 123);
    assert.equal(m.skin.share, 0);
    assert.equal(m.skin.offsetDeg, null);
    for (let b = 0; b < 3; b++) {
      assert.ok(Math.abs(m.balanceRG[b]) <= 0.5, `balanceRG[${b}]=${m.balanceRG[b]}`);
      assert.ok(Math.abs(m.balanceBG[b]) <= 0.5, `balanceBG[${b}]=${m.balanceBG[b]}`);
    }
    assert.equal(m.clippedPct, 0);
    assert.equal(m.crushedPct, 0);
    assert.equal(m.luma.unit, '%');

    // RGBA (channels=4) gives identical result
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = buf[i * 3];
      rgba[i * 4 + 1] = buf[i * 3 + 1];
      rgba[i * 4 + 2] = buf[i * 3 + 2];
      rgba[i * 4 + 3] = 128;
    }
    assert.deepEqual(computeColorMetrics(rgba, w, h, { channels: 4 }), m);
  });

  it('computes exact clippedPct and crushedPct on synthetic 100x100 image', () => {
    const w = 100, h = 100;
    const total = w * h;
    const buf = new Uint8Array(total * 3);
    const clipN = Math.round(total * 0.10); // 1000 pixels at Y=252
    const crushN = Math.round(total * 0.20); // 2000 pixels at Y=2
    for (let i = 0; i < total; i++) {
      const v = i < clipN ? 252 : i < clipN + crushN ? 2 : 128;
      buf[i * 3] = v;
      buf[i * 3 + 1] = v;
      buf[i * 3 + 2] = v;
    }
    const m = computeColorMetrics(buf, w, h);
    assert.ok(m.clippedPct >= 9.9 && m.clippedPct <= 10.1, `clippedPct=${m.clippedPct}`);
    assert.ok(m.crushedPct >= 19.9 && m.crushedPct <= 20.1, `crushedPct=${m.crushedPct}`);
    assert.ok(m.luma.p0_5 < m.luma.p99_5, `expected p0_5 < p99_5: ${m.luma.p0_5} vs ${m.luma.p99_5}`);
  });

  it('measures R-G and B-G balance across all three luma bands', () => {
    const w = 30, h = 30;
    const total = w * h;
    // Red-biased across dark, mid, high: R = G + 20, B = G
    const redBuf = new Uint8Array(total * 3);
    const bases = [40, 120, 200];
    for (let i = 0; i < total; i++) {
      const g = bases[i % 3];
      redBuf[i * 3] = g + 20;
      redBuf[i * 3 + 1] = g;
      redBuf[i * 3 + 2] = g;
    }
    const mRed = computeColorMetrics(redBuf, w, h);
    for (let b = 0; b < 3; b++) {
      assert.ok(Math.abs(mRed.balanceRG[b] - 20) <= 0.5, `balanceRG[${b}]=${mRed.balanceRG[b]}`);
      assert.ok(Math.abs(mRed.balanceBG[b]) <= 0.5, `balanceBG[${b}]=${mRed.balanceBG[b]}`);
    }

    // Blue-biased across dark, mid, high: B = G + 15, R = G
    const blueBuf = new Uint8Array(total * 3);
    for (let i = 0; i < total; i++) {
      const g = bases[i % 3];
      blueBuf[i * 3] = g;
      blueBuf[i * 3 + 1] = g;
      blueBuf[i * 3 + 2] = g + 15;
    }
    const mBlue = computeColorMetrics(blueBuf, w, h);
    for (let b = 0; b < 3; b++) {
      assert.ok(Math.abs(mBlue.balanceBG[b] - 15) <= 0.5, `balanceBG[${b}]=${mBlue.balanceBG[b]}`);
      assert.ok(Math.abs(mBlue.balanceRG[b]) <= 0.5, `balanceRG[${b}]=${mBlue.balanceRG[b]}`);
    }
  });

  it('detects canonical skin tone RGB(200,140,110) near 123° skin line', () => {
    const buf = solidBuffer(40, 40, [200, 140, 110]);
    const m = computeColorMetrics(buf, 40, 40);
    assert.equal(m.skin.refDeg, 123);
    assert.ok(m.skin.share > 0.95, `skin.share=${m.skin.share}`);
    assert.ok(m.skin.offsetDeg !== null && Math.abs(m.skin.offsetDeg) < 3, `skin.offsetDeg=${m.skin.offsetDeg}`);
  });

  it('negative control: hue shifted >35° away from skin line drops skin.share to 0', () => {
    // Rotate Cb/Cr of RGB(200,140,110) by +40° (toward yellow/greenish) and -40° (toward magenta)
    const [r0, g0, b0] = [200, 140, 110];
    const y0 = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
    const cb0 = (b0 - y0) * 0.5389;
    const cr0 = (r0 - y0) * 0.6350;

    for (const deg of [40, -40]) {
      const rad = (deg * Math.PI) / 180;
      const cb1 = cb0 * Math.cos(rad) - cr0 * Math.sin(rad);
      const cr1 = cb0 * Math.sin(rad) + cr0 * Math.cos(rad);
      const r1 = Math.max(0, Math.min(255, Math.round(y0 + cr1 / 0.6350)));
      const b1 = Math.max(0, Math.min(255, Math.round(y0 + cb1 / 0.5389)));
      const g1 = Math.max(0, Math.min(255, Math.round((y0 - 0.2126 * r1 - 0.0722 * b1) / 0.7152)));
      const m = computeColorMetrics(solidBuffer(20, 20, [r1, g1, b1]), 20, 20);
      assert.equal(m.skin.share, 0, `expected skin.share=0 for ${deg}° shift (RGB ${r1},${g1},${b1})`);
      assert.equal(m.skin.offsetDeg, null);
    }
  });

  it('percentile p99_5 is robust against 0.1% bright noise outliers', () => {
    const w = 100, h = 100;
    const total = w * h; // 10,000 pixels
    const buf = solidBuffer(w, h, [128, 128, 128]);
    // 0.1% = 10 pixels set to pure white 255
    for (let i = 0; i < 10; i++) {
      buf[i * 3] = 255;
      buf[i * 3 + 1] = 255;
      buf[i * 3 + 2] = 255;
    }
    const m = computeColorMetrics(buf, w, h);
    assert.ok(m.luma.p99_5 < 60, `expected p99_5 ~50.2% (not 100%), got ${m.luma.p99_5}`);
    assert.equal(m.clippedPct, 0.1);
  });

  it('rejects invalid dimensions, channels, or truncated buffers', () => {
    assert.throws(() => computeColorMetrics(new Uint8Array(12), 0, 2));
    assert.throws(() => computeColorMetrics(new Uint8Array(12), 2, -1));
    assert.throws(() => computeColorMetrics(new Uint8Array(12), 2, 2, { channels: /** @type {any} */ (2) }));
    assert.throws(() => computeColorMetrics(new Uint8Array(11), 2, 2, { channels: 3 }));
    assert.throws(() => computeColorMetrics(new Uint8Array(15), 2, 2, { channels: 4 }));
  });
});

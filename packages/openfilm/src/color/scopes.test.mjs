// @ts-check
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SKIN_LINE_DEG,
  bt709VectorscopeUv,
  bt709BarTargets,
  computeScopes,
} from './scopes.mjs';

/**
 * Helper to create a solid RGBA buffer.
 * @param {number} width
 * @param {number} height
 * @param {number} r
 * @param {number} g
 * @param {number} b
 */
function makeSolidRgba(width, height, r, g, b) {
  const buf = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    buf[o] = r;
    buf[o + 1] = g;
    buf[o + 2] = b;
    buf[o + 3] = 255;
  }
  return buf;
}

/**
 * Finds the (col, row) index of the maximum cell in a square vectorscope grid.
 * @param {{ size: number, cells: number[] }} vs
 */
function vectorscopePeak(vs) {
  let maxVal = -1;
  let maxIdx = 0;
  for (let i = 0; i < vs.cells.length; i++) {
    if (vs.cells[i] > maxVal) {
      maxVal = vs.cells[i];
      maxIdx = i;
    }
  }
  return {
    col: maxIdx % vs.size,
    row: Math.floor(maxIdx / vs.size),
    count: maxVal,
  };
}

describe('scopes', () => {
  it('bt709BarTargets returns 6 normalized targets with 75% at 0.75x radius and max 100% radius == 1', () => {
    const targets = bt709BarTargets();
    const expectedNames = ['yellow', 'cyan', 'green', 'magenta', 'red', 'blue'];

    assert.equal(targets.t100.length, 6);
    assert.equal(targets.t75.length, 6);
    assert.deepEqual(targets.t100.map((t) => t.name), expectedNames);
    assert.deepEqual(targets.t75.map((t) => t.name), expectedNames);
    assert.ok(Number.isFinite(targets.norm) && targets.norm > 0);

    let maxR100 = 0;
    for (let i = 0; i < 6; i++) {
      const r100 = Math.hypot(targets.t100[i].x, targets.t100[i].y);
      const r75 = Math.hypot(targets.t75[i].x, targets.t75[i].y);
      if (r100 > maxR100) maxR100 = r100;
      assert.ok(r100 <= 1 + 1e-12, `100% target ${targets.t100[i].name} must lie within unit circle`);
      assert.ok(
        Math.abs(r75 - 0.75 * r100) < 1e-6,
        `75% radius for ${targets.t100[i].name} should be 0.75x 100% radius (got ${r75} vs ${0.75 * r100})`,
      );
    }
    assert.ok(Math.abs(maxR100 - 1) < 1e-6, `max 100% radius should be normalized to 1, got ${maxR100}`);

    // Skin tone RGB(200, 140, 110) aligns near the 123° skin line.
    assert.equal(SKIN_LINE_DEG, 123);
    const skinUv = bt709VectorscopeUv(200 / 255, 140 / 255, 110 / 255);
    assert.ok(
      Math.abs(skinUv.angleDeg - SKIN_LINE_DEG) < 5,
      `skin RGB(200,140,110) angle ${skinUv.angleDeg} should be near ${SKIN_LINE_DEG}°`,
    );
  });

  it('computeScopes maps 6-bar image and primary R/G/B blocks to expected vectorscope, histogram, and waveform rows', () => {
    const bars = [
      [255, 255, 0],
      [0, 255, 255],
      [0, 255, 0],
      [255, 0, 255],
      [255, 0, 0],
      [0, 0, 255],
    ];
    const width = 60;
    const height = 10;
    const barBuf = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r, g, b] = bars[Math.floor(x / 10)];
        const o = (y * width + x) * 4;
        barBuf[o] = r;
        barBuf[o + 1] = g;
        barBuf[o + 2] = b;
        barBuf[o + 3] = 255;
      }
    }

    const res = computeScopes(barBuf, width, height, { channels: 4, cols: 60, rows: 64, vecSize: 64 });
    assert.equal(res.sampledCount, width * height);
    assert.equal(res.vecNorm, bt709BarTargets().norm);

    const nonZeroVecCells = res.vectorscope.cells.filter((c) => c > 0).length;
    assert.ok(nonZeroVecCells >= 6, `expected >= 6 non-zero vectorscope cells, got ${nonZeroVecCells}`);

    // Three of the six equal-width bars have R=255 (yellow, magenta, red).
    assert.equal(res.histR[255], 300);
    assert.equal(res.histR[0], 300);

    // Pure red block: verify exact waveform row (Y = 0.2126 * 255 ≈ 54) and vectorscope quadrant.
    const rows = 64;
    const cols = 32;
    const vecSize = 64;
    const redBuf = makeSolidRgba(16, 16, 255, 0, 0);
    const redScope = computeScopes(redBuf, 16, 16, { channels: 4, cols, rows, vecSize });
    assert.equal(redScope.histR[255], 256);
    assert.equal(redScope.histG[0], 256);
    assert.equal(redScope.histB[0], 256);

    const expectedRedRow = Math.floor((1 - 54 / 255) * rows);
    let redRowSum = 0;
    for (let c = 0; c < cols; c++) {
      redRowSum += redScope.waveform.cells[expectedRedRow * cols + c];
    }
    assert.equal(redRowSum, 256, `pure red waveform should concentrate in row ${expectedRedRow}`);

    const redPeak = vectorscopePeak(redScope.vectorscope);
    assert.equal(redPeak.count, 256);
    assert.ok(redPeak.row < vecSize / 2, 'pure red has +Cr so it must appear in the upper half');
    assert.ok(redPeak.col < vecSize / 2, 'pure red has -Cb so it must appear in the left half');

    // Pure green block: -Cb (left), -Cr (lower), parade.g at top row 0.
    const greenBuf = makeSolidRgba(16, 16, 0, 255, 0);
    const greenScope = computeScopes(greenBuf, 16, 16, { channels: 4, cols, rows, vecSize });
    const greenPeak = vectorscopePeak(greenScope.vectorscope);
    assert.equal(greenPeak.count, 256);
    assert.ok(greenPeak.col < vecSize / 2 && greenPeak.row > vecSize / 2);
    let greenTopParade = 0;
    for (let c = 0; c < cols; c++) greenTopParade += greenScope.parade.g[c];
    assert.equal(greenTopParade, 256);

    // Pure blue block: +Cb (right), -Cr (lower), parade.b at top row 0.
    const blueBuf = makeSolidRgba(16, 16, 0, 0, 255);
    const blueScope = computeScopes(blueBuf, 16, 16, { channels: 4, cols, rows, vecSize });
    const bluePeak = vectorscopePeak(blueScope.vectorscope);
    assert.equal(bluePeak.count, 256);
    assert.ok(bluePeak.col > vecSize / 2 && bluePeak.row > vecSize / 2);
    let blueTopParade = 0;
    for (let c = 0; c < cols; c++) blueTopParade += blueScope.parade.b[c];
    assert.equal(blueTopParade, 256);
  });

  it('histogram and waveform place 50% black at bottom row and 50% white at top row', () => {
    const width = 40;
    const height = 20;
    const total = width * height;
    const buf = new Uint8Array(total * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const white = x >= width / 2;
        const v = white ? 255 : 0;
        const o = (y * width + x) * 4;
        buf[o] = v;
        buf[o + 1] = v;
        buf[o + 2] = v;
        buf[o + 3] = 255;
      }
    }

    const cols = 40;
    const rows = 64;
    const res = computeScopes(buf, width, height, { channels: 4, cols, rows, vecSize: 64 });
    assert.equal(res.sampledCount, total);
    assert.equal(res.luma256[0], total / 2);
    assert.equal(res.luma256[255], total / 2);

    let topRowSum = 0;
    let bottomRowSum = 0;
    for (let c = 0; c < cols; c++) {
      topRowSum += res.waveform.cells[0 * cols + c];
      bottomRowSum += res.waveform.cells[(rows - 1) * cols + c];
    }
    assert.equal(topRowSum, total / 2, 'white pixels should land on waveform top row 0');
    assert.equal(bottomRowSum, total / 2, 'black pixels should land on waveform bottom row rows-1');
  });

  it('downsamples frames larger than 65,536 pixels uniformly to around 40,000 samples', () => {
    const width = 400;
    const height = 300;
    const buf = makeSolidRgba(width, height, 128, 128, 128);
    const res = computeScopes(buf, width, height, { channels: 4 });
    assert.ok(res.sampledCount > 30000 && res.sampledCount < 50000, `unexpected sampledCount ${res.sampledCount}`);
    assert.equal(res.luma256[128], res.sampledCount);
  });
});

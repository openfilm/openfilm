// @ts-check
/**
 * Pure display-domain color metrics for an RGB / RGBA pixel buffer.
 *
 * Works identically in Node and in browsers (no Node-only imports, no DOM dependencies).
 * Outputs factual numeric measurements only — never subjective judgments.
 */

/**
 * @typedef {{
 *   luma: { p0_5: number, p99_5: number, unit: '%' },
 *   clippedPct: number,
 *   crushedPct: number,
 *   balanceRG: [number, number, number],
 *   balanceBG: [number, number, number],
 *   skin: { refDeg: 123, offsetDeg: number | null, share: number },
 * }} ColorMetrics
 */

const SKIN_REF_DEG = 123;
const SKIN_HALF_TOL_DEG = 15;
const SKIN_MIN_CHROMA = 12;
const SKIN_MIN_LUMA = 10;
const SKIN_MAX_LUMA = 245;
const BAND_T1 = 255 / 3;
const BAND_T2 = (2 * 255) / 3;

/** @param {number} v @param {number} digits */
function roundFixed(v, digits) {
  const factor = 10 ** digits;
  const r = Math.round(v * factor) / factor;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Computes factual display-code color metrics on an 8-bit RGB (or RGBA) pixel buffer.
 *
 * @param {ArrayLike<number>} data Pixel bytes in RGB (channels=3) or RGBA (channels=4) order, 0..255 display code values.
 * @param {number} width Positive integer image width in pixels.
 * @param {number} height Positive integer image height in pixels.
 * @param {{ channels?: 3 | 4 }} [options]
 * @returns {ColorMetrics}
 */
export function computeColorMetrics(data, width, height, { channels = 3 } = {}) {
  if (!Number.isInteger(width) || width <= 0) {
    throw new Error(`computeColorMetrics: width must be a positive integer, got ${width}`);
  }
  if (!Number.isInteger(height) || height <= 0) {
    throw new Error(`computeColorMetrics: height must be a positive integer, got ${height}`);
  }
  if (channels !== 3 && channels !== 4) {
    throw new Error(`computeColorMetrics: channels must be 3 or 4, got ${channels}`);
  }
  const total = width * height;
  const needed = total * channels;
  if (!data || typeof data.length !== 'number' || data.length < needed) {
    throw new Error(`computeColorMetrics: data length ${data?.length ?? 0} is smaller than required ${needed}`);
  }

  const hist = new Uint32Array(256);
  let clipped = 0;
  let crushed = 0;
  const rgSum = [0, 0, 0];
  const bgSum = [0, 0, 0];
  const bandCount = [0, 0, 0];
  let skinCount = 0;
  let skinOffsetSum = 0;

  for (let i = 0; i < total; i++) {
    const off = i * channels;
    const r = data[off];
    const g = data[off + 1];
    const b = data[off + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    let bin = Math.round(y);
    if (bin < 0) bin = 0;
    else if (bin > 255) bin = 255;
    hist[bin]++;

    if (y >= 250) clipped++;
    if (y <= 5) crushed++;

    const band = y < BAND_T1 ? 0 : y < BAND_T2 ? 1 : 2;
    rgSum[band] += r - g;
    bgSum[band] += b - g;
    bandCount[band]++;

    const cb = (b - y) * 0.5389;
    const cr = (r - y) * 0.6350;
    const chroma = Math.hypot(cb, cr);
    if (chroma >= SKIN_MIN_CHROMA && y >= SKIN_MIN_LUMA && y <= SKIN_MAX_LUMA) {
      const angle = ((Math.atan2(cr, cb) * 180) / Math.PI % 360 + 360) % 360;
      const diff = ((angle - SKIN_REF_DEG + 540) % 360) - 180;
      if (Math.abs(diff) <= SKIN_HALF_TOL_DEG) {
        skinCount++;
        skinOffsetSum += diff;
      }
    }
  }

  const p05Target = total * 0.005;
  const p995Target = total * 0.995;
  let cum = 0;
  let p05Code = -1;
  let p995Code = -1;
  for (let b = 0; b < 256; b++) {
    cum += hist[b];
    if (p05Code < 0 && cum >= p05Target) p05Code = b;
    if (p995Code < 0 && cum >= p995Target) {
      p995Code = b;
      break;
    }
  }
  if (p05Code < 0) p05Code = 0;
  if (p995Code < 0) p995Code = 255;

  /** @type {[number, number, number]} */
  const balanceRG = [
    bandCount[0] > 0 ? roundFixed(rgSum[0] / bandCount[0], 1) : 0,
    bandCount[1] > 0 ? roundFixed(rgSum[1] / bandCount[1], 1) : 0,
    bandCount[2] > 0 ? roundFixed(rgSum[2] / bandCount[2], 1) : 0,
  ];
  /** @type {[number, number, number]} */
  const balanceBG = [
    bandCount[0] > 0 ? roundFixed(bgSum[0] / bandCount[0], 1) : 0,
    bandCount[1] > 0 ? roundFixed(bgSum[1] / bandCount[1], 1) : 0,
    bandCount[2] > 0 ? roundFixed(bgSum[2] / bandCount[2], 1) : 0,
  ];

  return {
    luma: {
      p0_5: roundFixed((p05Code * 100) / 255, 1),
      p99_5: roundFixed((p995Code * 100) / 255, 1),
      unit: '%',
    },
    clippedPct: roundFixed((clipped * 100) / total, 2),
    crushedPct: roundFixed((crushed * 100) / total, 2),
    balanceRG,
    balanceBG,
    skin: {
      refDeg: SKIN_REF_DEG,
      offsetDeg: skinCount > 0 ? roundFixed(skinOffsetSum / skinCount, 1) : null,
      share: roundFixed(skinCount / total, 4),
    },
  };
}

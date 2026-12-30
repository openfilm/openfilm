// @ts-check
/**
 * Gentle reference-image shot matching via ASC CDL fitting.
 *
 * Works identically in Node and in browsers (pure ESM, no Node-only imports, no XML or DOM dependencies).
 *
 * Important note: the CDL produced by `computeShotMatch` is intentionally clamped to conservative,
 * gentle bounds (`offset` in [-0.08, 0.08], `slope` in [0.75, 1.4], `power` in [0.85, 1.18],
 * `saturation` in [0.7, 1.35]). It is designed as a safe, non-destructive starting point for a
 * dedicated match layer — not magic one-click grading — so highlights, shadows, and skin tones
 * never clip or blow out.
 */

import { SKIN_LINE_DEG, bt709VectorscopeUv } from './scopes.mjs';

const KR = 0.2126;
const KG = 0.7152;
const KB = 0.0722;

/** Matches `computeColorMetrics`: 123° ± 15°, C >= 12/255 ≈ 0.047, luma in [10/255, 245/255]. */
const SKIN_HALF_TOL_DEG = 15;
const SKIN_MIN_CHROMA = 0.047;
const SKIN_MIN_LUMA = 10 / 255;
const SKIN_MAX_LUMA = 245 / 255;

const MAX_FULL_PIXELS = 20000;
const TARGET_SAMPLED_PIXELS = 20000;

/**
 * @typedef {{
 *   slope: [number, number, number],
 *   offset: [number, number, number],
 *   power: [number, number, number],
 *   saturation: number,
 * }} CdlParams
 *
 * @typedef {{
 *   srcMean: [number, number, number],
 *   refMean: [number, number, number],
 *   srcP05: number,
 *   srcP50: number,
 *   srcP95: number,
 *   refP05: number,
 *   refP50: number,
 *   refP95: number,
 *   skinShare: number,
 * }} ShotMatchStats
 *
 * @typedef {{ cdl: CdlParams, stats: ShotMatchStats }} ShotMatchResult
 */

/**
 * @param {number} v
 * @param {number} lo
 * @param {number} hi
 */
function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return (lo + hi) * 0.5;
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/** @param {number} v @param {number} fallback */
function finiteOr(v, fallback) {
  return Number.isFinite(v) ? (Object.is(v, -0) ? 0 : v) : fallback;
}

/**
 * Returns a fresh identity ASC CDL object.
 * @returns {CdlParams}
 */
export function identityCdl() {
  return {
    slope: [1, 1, 1],
    offset: [0, 0, 0],
    power: [1, 1, 1],
    saturation: 1,
  };
}

/**
 * Linearly interpolates `baseCdl` against the identity CDL at strength `amount` in `[0, 1]`.
 *
 * `amount = 0` returns an exact identity CDL; `amount = 1` returns a copy of `baseCdl`.
 * Throws an `Error` if `amount` is non-finite or outside `[0, 1]`.
 *
 * @param {CdlParams} baseCdl
 * @param {number} amount
 * @returns {CdlParams}
 */
export function cdlAtStrength(baseCdl, amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 1) {
    throw new Error(`cdlAtStrength: amount must be a finite number in [0, 1], got ${amount}`);
  }
  if (
    !baseCdl ||
    !Array.isArray(baseCdl.slope) ||
    baseCdl.slope.length < 3 ||
    !Array.isArray(baseCdl.offset) ||
    baseCdl.offset.length < 3 ||
    !Array.isArray(baseCdl.power) ||
    baseCdl.power.length < 3 ||
    typeof baseCdl.saturation !== 'number'
  ) {
    throw new Error('cdlAtStrength: invalid baseCdl object');
  }

  if (amount === 0) return identityCdl();
  if (amount === 1) {
    return {
      slope: [finiteOr(baseCdl.slope[0], 1), finiteOr(baseCdl.slope[1], 1), finiteOr(baseCdl.slope[2], 1)],
      offset: [finiteOr(baseCdl.offset[0], 0), finiteOr(baseCdl.offset[1], 0), finiteOr(baseCdl.offset[2], 0)],
      power: [finiteOr(baseCdl.power[0], 1), finiteOr(baseCdl.power[1], 1), finiteOr(baseCdl.power[2], 1)],
      saturation: finiteOr(baseCdl.saturation, 1),
    };
  }

  /** @param {number} id @param {number} target */
  const lerp = (id, target) => finiteOr(id + (target - id) * amount, id);

  return {
    slope: [lerp(1, baseCdl.slope[0]), lerp(1, baseCdl.slope[1]), lerp(1, baseCdl.slope[2])],
    offset: [lerp(0, baseCdl.offset[0]), lerp(0, baseCdl.offset[1]), lerp(0, baseCdl.offset[2])],
    power: [lerp(1, baseCdl.power[0]), lerp(1, baseCdl.power[1]), lerp(1, baseCdl.power[2])],
    saturation: lerp(1, baseCdl.saturation),
  };
}

/**
 * Extracts a quantile in `[0, 1]` from a 256-bin histogram.
 * @param {Uint32Array} hist
 * @param {number} total
 * @param {number} q
 */
function histQuantile(hist, total, q) {
  if (total <= 0) return 0;
  const target = total * q;
  let cum = 0;
  for (let i = 0; i < 256; i++) {
    cum += hist[i];
    if (cum >= target) return i / 255;
  }
  return 1;
}

/**
 * @param {ArrayLike<number>} data
 * @param {number} width
 * @param {number} height
 * @param {3 | 4} channels
 * @param {string} label
 */
function extractImageStats(data, width, height, channels, label) {
  if (!Number.isInteger(width) || width <= 0) {
    throw new Error(`computeShotMatch: ${label} width must be a positive integer, got ${width}`);
  }
  if (!Number.isInteger(height) || height <= 0) {
    throw new Error(`computeShotMatch: ${label} height must be a positive integer, got ${height}`);
  }
  if (channels !== 3 && channels !== 4) {
    throw new Error(`computeShotMatch: ${label} channels must be 3 or 4, got ${channels}`);
  }
  const totalPixels = width * height;
  const needed = totalPixels * channels;
  if (!data || typeof data.length !== 'number' || data.length < needed) {
    throw new Error(`computeShotMatch: ${label} data length ${data?.length ?? 0} is smaller than required ${needed}`);
  }

  let sampleW = width;
  let sampleH = height;
  const downsample = totalPixels > MAX_FULL_PIXELS;
  if (downsample) {
    const scale = Math.sqrt(TARGET_SAMPLED_PIXELS / totalPixels);
    sampleW = Math.min(width, Math.max(1, Math.round(width * scale)));
    sampleH = Math.min(height, Math.max(1, Math.round(height * scale)));
  }

  const histY = new Uint32Array(256);
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumSat = 0;
  let skinCount = 0;
  let skinSumR = 0;
  let skinSumG = 0;
  let skinSumB = 0;
  let skinSumY = 0;
  let sampledCount = 0;

  const inv255 = 1 / 255;

  for (let sy = 0; sy < sampleH; sy++) {
    const py = downsample
      ? Math.min(height - 1, Math.floor(((sy + 0.5) * height) / sampleH))
      : sy;
    const rowBase = py * width;
    for (let sx = 0; sx < sampleW; sx++) {
      const px = downsample
        ? Math.min(width - 1, Math.floor(((sx + 0.5) * width) / sampleW))
        : sx;
      const off = (rowBase + px) * channels;
      const r8 = data[off];
      const g8 = data[off + 1];
      const b8 = data[off + 2];

      const r = clamp(r8 * inv255, 0, 1);
      const g = clamp(g8 * inv255, 0, 1);
      const b = clamp(b8 * inv255, 0, 1);
      const y = KR * r + KG * g + KB * b;

      histY[Math.min(255, Math.max(0, Math.round(y * 255)))]++;
      histR[Math.min(255, Math.max(0, Math.round(r * 255)))]++;
      histG[Math.min(255, Math.max(0, Math.round(g * 255)))]++;
      histB[Math.min(255, Math.max(0, Math.round(b * 255)))]++;

      sumR += r;
      sumG += g;
      sumB += b;
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      sumSat += maxC - minC;

      const uv = bt709VectorscopeUv(r, g, b);
      const chroma = Math.hypot(uv.x, uv.y);
      if (chroma >= SKIN_MIN_CHROMA && y >= SKIN_MIN_LUMA && y <= SKIN_MAX_LUMA) {
        const diff = ((uv.angleDeg - SKIN_LINE_DEG + 540) % 360) - 180;
        if (Math.abs(diff) <= SKIN_HALF_TOL_DEG) {
          skinCount++;
          skinSumR += r;
          skinSumG += g;
          skinSumB += b;
          skinSumY += y;
        }
      }

      sampledCount++;
    }
  }

  const invCount = sampledCount > 0 ? 1 / sampledCount : 0;
  /** @type {[number, number, number]} */
  const mean = [sumR * invCount, sumG * invCount, sumB * invCount];
  /** @type {[number, number, number]} */
  const chP05 = [
    histQuantile(histR, sampledCount, 0.05),
    histQuantile(histG, sampledCount, 0.05),
    histQuantile(histB, sampledCount, 0.05),
  ];

  return {
    mean,
    chP05,
    p05: histQuantile(histY, sampledCount, 0.05),
    p50: histQuantile(histY, sampledCount, 0.5),
    p95: histQuantile(histY, sampledCount, 0.95),
    satMean: sumSat * invCount,
    skinShare: skinCount * invCount,
    skinMeanRgb:
      skinCount > 0
        ? /** @type {[number, number, number]} */ ([
            skinSumR / skinCount,
            skinSumG / skinCount,
            skinSumB / skinCount,
          ])
        : null,
    skinMeanLuma: skinCount > 0 ? skinSumY / skinCount : null,
  };
}

/**
 * Fits a conservative, gentle ASC CDL to nudge a source frame toward a reference frame.
 *
 * The fitted CDL is intentionally bounded as a starting point for a standalone match layer
 * rather than an aggressive one-click look:
 * - `offset` per channel in `[-0.08, 0.08]` (scaled by `0.7` when `protectSkin` is enabled);
 * - `slope` per channel in `[0.75, 1.4]` combining overall highlight-shadow span ratio with
 *   per-channel mean alignment;
 * - `power` (uniform across R/G/B to avoid midtone hue drift) in `[0.85, 1.18]`;
 * - `saturation` in `[0.7, 1.35]` (deviation scaled by `0.6` when `protectSkin` is enabled
 *   and source skin share exceeds 5%).
 *
 * @param {ArrayLike<number>} srcData Source pixel bytes (0..255).
 * @param {number} srcW Source width in pixels.
 * @param {number} srcH Source height in pixels.
 * @param {ArrayLike<number>} refData Reference pixel bytes (0..255).
 * @param {number} refW Reference width in pixels.
 * @param {number} refH Reference height in pixels.
 * @param {{ protectSkin?: boolean, srcChannels?: 3 | 4, refChannels?: 3 | 4 }} [options]
 * @returns {ShotMatchResult}
 */
export function computeShotMatch(
  srcData,
  srcW,
  srcH,
  refData,
  refW,
  refH,
  { protectSkin = true, srcChannels = 3, refChannels = 3 } = {},
) {
  const src = extractImageStats(srcData, srcW, srcH, srcChannels, 'source');
  const ref = extractImageStats(refData, refW, refH, refChannels, 'reference');

  const skinActive = Boolean(protectSkin) && src.skinShare > 0.05;

  // 1. Offset: shadow black-point & mean balance alignment, gently clamped.
  /** @type {[number, number, number]} */
  const offset = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    let off = clamp(
      (ref.chP05[c] - src.chP05[c]) * 0.25 + (ref.mean[c] - src.mean[c]) * 0.35,
      -0.08,
      0.08,
    );
    if (protectSkin) off *= 0.7;
    offset[c] = finiteOr(off, 0);
  }

  // 2. Slope: contrast span ratio blended with per-channel mean gain after offset.
  const spanSrc = Math.max(0.12, src.p95 - src.p05);
  const spanRef = Math.max(0.12, ref.p95 - ref.p05);
  const lumaSlope = clamp(spanRef / spanSrc, 0.7, 1.45);

  /** @type {[number, number, number]} */
  const slope = [1, 1, 1];
  for (let c = 0; c < 3; c++) {
    const targetAfterOff = Math.max(0.02, ref.mean[c] - offset[c]);
    const chGain = clamp((targetAfterOff + 0.02) / (src.mean[c] + 0.02), 0.7, 1.45);
    let s = lumaSlope * 0.2 + chGain * 0.8;
    if (skinActive) {
      s = 1 + (s - 1) * 0.75;
    }
    slope[c] = finiteOr(clamp(s, 0.75, 1.4), 1);
  }

  // 3. Power: gentle uniform midtone gamma nudge (smaller power brightens midtones in CDL).
  const avgSlope = KR * slope[0] + KG * slope[1] + KB * slope[2];
  const avgOffset = KR * offset[0] + KG * offset[1] + KB * offset[2];
  const postSopMid = clamp(src.p50 * avgSlope + avgOffset, 0.02, 0.98);
  const refMid = clamp(ref.p50, 0.02, 0.98);
  const pVal = finiteOr(
    clamp(1 - (Math.log(refMid) - Math.log(postSopMid)) * 0.2, 0.85, 1.18),
    1,
  );
  /** @type {[number, number, number]} */
  const power = [pVal, pVal, pVal];

  // 4. Saturation: reference-to-source average saturation ratio, damped for skin protection.
  let saturation = 1;
  if (ref.satMean > 0.01 && src.satMean > 0.01) {
    saturation = clamp(ref.satMean / src.satMean, 0.7, 1.35);
    if (skinActive) {
      saturation = 1 + (saturation - 1) * 0.6;
    }
  }
  saturation = finiteOr(clamp(saturation, 0.7, 1.35), 1);

  return {
    cdl: {
      slope,
      offset,
      power,
      saturation,
    },
    stats: {
      srcMean: [finiteOr(src.mean[0], 0), finiteOr(src.mean[1], 0), finiteOr(src.mean[2], 0)],
      refMean: [finiteOr(ref.mean[0], 0), finiteOr(ref.mean[1], 0), finiteOr(ref.mean[2], 0)],
      srcP05: finiteOr(src.p05, 0),
      srcP50: finiteOr(src.p50, 0),
      srcP95: finiteOr(src.p95, 0),
      refP05: finiteOr(ref.p05, 0),
      refP50: finiteOr(ref.p50, 0),
      refP95: finiteOr(ref.p95, 0),
      skinShare: finiteOr(src.skinShare, 0),
    },
  };
}

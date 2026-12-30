// @ts-check
/**
 * Pure display-domain exposure warning (zebra highlights & shadow clipping) and exact ACEScct
 * white-balance eyedropper math shared by Studio and Node tests.
 *
 * Zero DOM or Node-only dependencies; reuses openfilm/color's existing CTF evaluator and GradingPrimary
 * constants so white-balance picking never diverges from the real preview/export chain.
 */
import { ADJUST_OP, ADJUST_RANGE } from './adjust.mjs';
import { parseColorTransform, parseCtf } from './ctf.mjs';
import { elementsOf } from './edit.mjs';
import { compile } from './ops.mjs';

const KR = 0.2126;
const KG = 0.7152;
const KB = 0.0722;

/** ACEScct GradingPrimary constants matching adjust.mjs verbatim. */
const ACES_CODES_PER_STOP = 17.52;
const WARM_STOPS = 0.4;
const TINT_STOPS = 0.3;
const CONTRAST_LOG2 = 0.6;

/** @typedef {'both' | 'high' | 'low'} ExposureMode */

export const EXPOSURE_DEFAULTS = Object.freeze({
  mode: /** @type {ExposureMode} */ ('both'),
  high: 93,
  low: 6,
});

export const EXPOSURE_RANGE = Object.freeze({
  high: Object.freeze({ min: 65, max: 100, step: 1 }),
  low: Object.freeze({ min: 0, max: 30, step: 1 }),
});

export const WB_GUARDS = Object.freeze({
  radius: 4,
  maxBlownPixels: 28,
  maxChannel: 247,
  minChannel: 14,
  minBrightChannel: 42,
  maxChromaRatio: 3.3,
  blownChannel: 252,
  minOpaqueShare: 0.5,
});

const round2 = (/** @type {number} */ v) => {
  const n = Math.round(v * 100) / 100;
  return Object.is(n, -0) ? 0 : n;
};
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));

/**
 * Validate frame buffer arguments.
 * @param {ArrayLike<number>} data
 * @param {number} width
 * @param {number} height
 * @param {number} channels
 */
function checkFrame(data, width, height, channels) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`assist: invalid frame dimensions ${width}x${height}`);
  }
  if (channels !== 3 && channels !== 4) {
    throw new Error(`assist: unsupported channels ${channels}`);
  }
  const needed = width * height * channels;
  if (!data || typeof data.length !== 'number' || data.length < needed) {
    throw new Error(`assist: frame buffer too small (${data?.length ?? 0} < ${needed})`);
  }
}

/**
 * Compute transparent diagonal zebra overlay pixels, exact clipped/crushed area percentages,
 * and a 128-bin Rec.709 luma histogram (of the graded frame, without stripes).
 *
 * @param {ArrayLike<number>} data RGBA or RGB 8-bit display pixels of the final graded frame.
 * @param {number} width
 * @param {number} height
 * @param {{ mode?: ExposureMode, high?: number, low?: number, channels?: 3 | 4, include?: (x: number, y: number) => boolean }} [options]
 */
export function computeExposureOverlay(data, width, height, options = {}) {
  const channels = options.channels ?? 4;
  checkFrame(data, width, height, channels);
  const mode = options.mode ?? EXPOSURE_DEFAULTS.mode;
  if (mode !== 'both' && mode !== 'high' && mode !== 'low') {
    throw new Error(`computeExposureOverlay: invalid mode ${mode}`);
  }
  const high = clamp(Math.round(Number(options.high ?? EXPOSURE_DEFAULTS.high)), EXPOSURE_RANGE.high.min, EXPOSURE_RANGE.high.max);
  const low = clamp(Math.round(Number(options.low ?? EXPOSURE_DEFAULTS.low)), EXPOSURE_RANGE.low.min, EXPOSURE_RANGE.low.max);
  const highLuma = high * 2.55;
  const lowLuma = low * 2.55;
  const showHigh = mode !== 'low';
  const showLow = mode !== 'high';

  const total = width * height;
  const overlay = new Uint8ClampedArray(total * 4);
  const hist128 = new Uint32Array(128);
  let overCount = 0;
  let underCount = 0;
  let visible = 0;

  for (let y = 0; y < height; y++) {
    const rowPixel = y * width;
    for (let x = 0; x < width; x++) {
      if (options.include && !options.include(x, y)) continue;
      visible++;
      const idx = rowPixel + x;
      const srcOff = idx * channels;
      const r = data[srcOff];
      const g = data[srcOff + 1];
      const b = data[srcOff + 2];
      const a = channels === 4 ? data[srcOff + 3] : 255;
      const luma = KR * r + KG * g + KB * b;
      const bin = luma <= 0 ? 0 : luma >= 255 ? 127 : (luma >> 1);
      hist128[bin]++;

      if (a < 16) continue;
      const hot = luma >= highLuma;
      const cold = luma <= lowLuma;
      if (hot) overCount++;
      if (cold) underCount++;
      if ((hot && showHigh) || (cold && showLow)) {
        const dstOff = idx * 4;
        const band = ((x + y) % 12) < 5;
        if (band) {
          overlay[dstOff] = hot ? 255 : 60;
          overlay[dstOff + 1] = hot ? 204 : 144;
          overlay[dstOff + 2] = hot ? 46 : 255;
          overlay[dstOff + 3] = 235;
        } else {
          overlay[dstOff] = 10;
          overlay[dstOff + 1] = 12;
          overlay[dstOff + 2] = 16;
          overlay[dstOff + 3] = 125;
        }
      }
    }
  }

  return {
    overlay,
    width,
    height,
    high,
    low,
    mode,
    overCount,
    underCount,
    overPct: visible ? round2((overCount * 100) / visible) : 0,
    underPct: visible ? round2((underCount * 100) / visible) : 0,
    hist128: Array.from(hist128),
  };
}

/**
 * Sample a square neighborhood (default 9x9) around pixel `(x, y)` clamped to the frame bounds.
 * @param {ArrayLike<number>} data
 * @param {number} width
 * @param {number} height
 * @param {number} x
 * @param {number} y
 * @param {{ radius?: number, channels?: 3 | 4 }} [options]
 */
export function sampleNeighborhoodRgb(data, width, height, x, y, options = {}) {
  const channels = options.channels ?? 4;
  checkFrame(data, width, height, channels);
  const radius = Math.max(0, Math.min(16, Math.round(options.radius ?? WB_GUARDS.radius)));
  const cx = clamp(Math.floor(x), 0, width - 1);
  const cy = clamp(Math.floor(y), 0, height - 1);
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let blown = 0;
  let opaqueCount = 0;
  let totalCount = 0;

  for (let dy = -radius; dy <= radius; dy++) {
    const sy = clamp(cy + dy, 0, height - 1);
    const rowOff = sy * width;
    for (let dx = -radius; dx <= radius; dx++) {
      const sx = clamp(cx + dx, 0, width - 1);
      const off = (rowOff + sx) * channels;
      const r = data[off];
      const g = data[off + 1];
      const b = data[off + 2];
      const a = channels === 4 ? data[off + 3] : 255;
      totalCount++;
      if (a >= 128) opaqueCount++;
      rSum += r;
      gSum += g;
      bSum += b;
      if (r >= WB_GUARDS.blownChannel || g >= WB_GUARDS.blownChannel || b >= WB_GUARDS.blownChannel) {
        blown++;
      }
    }
  }

  /** @type {[number, number, number]} */
  const rgb = [
    Math.round(rSum / totalCount),
    Math.round(gSum / totalCount),
    Math.round(bSum / totalCount),
  ];
  return { x: cx, y: cy, rgb, blown, opaqueCount, totalCount };
}

/**
 * Guard check rejecting blown highlights, crushed shadows, oversaturated non-neutral areas, and transparent pixels.
 * @param {{ rgb: readonly [number, number, number], blown: number, opaqueCount: number, totalCount: number }} sample
 * @returns {{ ok: true } | { ok: false, reason: 'transparent' | 'blown' | 'dark' | 'saturated' }}
 */
export function validateWhiteBalanceSample(sample) {
  if (!sample || !Array.isArray(sample.rgb) || sample.rgb.length < 3) {
    return { ok: false, reason: 'transparent' };
  }
  const total = Math.max(1, sample.totalCount || 81);
  if ((sample.opaqueCount ?? total) < total * WB_GUARDS.minOpaqueShare) {
    return { ok: false, reason: 'transparent' };
  }
  const [r, g, b] = sample.rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const scaledBlownLimit = Math.round((WB_GUARDS.maxBlownPixels * total) / 81);
  if (sample.blown > scaledBlownLimit || max > WB_GUARDS.maxChannel) {
    return { ok: false, reason: 'blown' };
  }
  if (min < WB_GUARDS.minChannel || max < WB_GUARDS.minBrightChannel) {
    return { ok: false, reason: 'dark' };
  }
  if (max / min > WB_GUARDS.maxChromaRatio) {
    return { ok: false, reason: 'saturated' };
  }
  return { ok: true };
}

/**
 * Extract CTF ops strictly before the manual `adjust` op inside a clip's own layer (e.g. Auto/Match CDL),
 * so white-balance solving on `'original'` frames stays exact even when Auto or Match precedes manual adjust.
 * @param {string | null | undefined} ownLayerText
 * @returns {import('./ctf.mjs').ColorOp[]}
 */
export function preAdjustOpsOf(ownLayerText) {
  if (!ownLayerText) return [];
  const els = elementsOf(ownLayerText);
  const adjustIdx = els.findIndex((e) => e.name === ADJUST_OP);
  const before = adjustIdx >= 0 ? els.slice(0, adjustIdx) : els;
  if (!before.length) return [];
  const ops = [];
  for (const el of before) {
    // Only measured/pre-adjust ops precede `adjust` in LAYER_OP_ORDER; skip anything after adjust if adjust is absent.
    if (adjustIdx < 0 && el.name && ['primary-wheels', 'adjust-tone', 'extra-channel-mixer', 'curves', 'hue-curves', 'extra-hue-curves', 'hsl', 'extra-monochrome', 'extra-monochrome-tint', 'adjust-vibrance', 'adjust-fade'].includes(el.name)) {
      break;
    }
    try {
      const parsed = parseCtf(`<ProcessList version="2.5" id="pre">${ownLayerText.slice(el.from, el.to)}</ProcessList>`);
      ops.push(...parsed);
    } catch { /* ignore unparseable foreign op */ }
  }
  return ops;
}

/** @type {Map<string, ReturnType<typeof compile>>} */
const compiledInputCache = new Map();

/** @param {string} ctfText */
function compileInput(ctfText) {
  let fn = compiledInputCache.get(ctfText);
  if (!fn) {
    fn = compile(parseColorTransform(ctfText, 'in.ctf'));
    if (compiledInputCache.size > 16) compiledInputCache.clear();
    compiledInputCache.set(ctfText, fn);
  }
  return fn;
}

/**
 * Compute the exact `(temperature, tint)` slider values (in `ADJUST_RANGE`, step 1) that neutralize
 * a sampled display RGB triple in OpenFilm's real ACEScct `GradingPrimary` pipeline.
 *
 * Does NOT touch exposure, contrast, highlights, shadows, or any other grading parameter.
 *
 * @param {readonly [number, number, number]} rgb Display-domain 8-bit RGB `[0..255, 0..255, 0..255]`.
 * @param {{
 *   inputCtf: string,
 *   preAdjustTexts?: readonly string[],
 *   ownLayerText?: string | null,
 *   mode?: 'original' | 'picker',
 *   currentAdjust?: { temperature?: number, tint?: number, contrast?: number, saturation?: number },
 * }} options
 */
export function solveWhiteBalance(rgb, options) {
  if (!options?.inputCtf) throw new Error('solveWhiteBalance: inputCtf is required');
  const [r8, g8, b8] = rgb;
  const mode = options.mode ?? 'original';
  const v = [clamp(r8, 0, 255) / 255, clamp(g8, 0, 255) / 255, clamp(b8, 0, 255) / 255];
  const out = [0, 0, 0];
  compileInput(options.inputCtf)(v[0], v[1], v[2], out);

  if (mode === 'original') {
    const preOps = [];
    for (const text of options.preAdjustTexts ?? []) {
      if (!text) continue;
      try { preOps.push(...parseColorTransform(text, 'pre.ctf')); } catch { /* skip */ }
    }
    if (options.ownLayerText) preOps.push(...preAdjustOpsOf(options.ownLayerText));
    if (preOps.length) {
      const runPre = compile(preOps);
      runPre(out[0], out[1], out[2], out);
    }
  }

  const [rCct, gCct, bCct] = out;
  const tempPerUnit = (WARM_STOPS / ACES_CODES_PER_STOP) / 100;
  const tintPerUnit = (TINT_STOPS / ACES_CODES_PER_STOP) / 100;

  let rawTemp;
  let rawTint;
  if (mode === 'picker') {
    const cur = options.currentAdjust ?? {};
    const curTemp = Number(cur.temperature) || 0;
    const curTint = Number(cur.tint) || 0;
    const curContrast = Number(cur.contrast) || 0;
    const curSat = Number(cur.saturation) || 0;
    const k = 2 ** ((curContrast / 100) * CONTRAST_LOG2);
    const s = Math.max(0.15, 1 + curSat / 100);
    const scale = Math.max(0.15, k * s);
    rawTemp = curTemp + ((bCct - rCct) / (2 * scale)) / tempPerUnit;
    rawTint = curTint + ((gCct - (rCct + bCct) / 2) / scale) / tintPerUnit;
  } else {
    rawTemp = ((bCct - rCct) / 2) / tempPerUnit;
    rawTint = (gCct - (rCct + bCct) / 2) / tintPerUnit;
  }

  const clampedTemp = clamp(rawTemp, ADJUST_RANGE.temperature.min, ADJUST_RANGE.temperature.max);
  const clampedTint = clamp(rawTint, ADJUST_RANGE.tint.min, ADJUST_RANGE.tint.max);
  const temperature = Object.is(Math.round(clampedTemp), -0) ? 0 : Math.round(clampedTemp);
  const tint = Object.is(Math.round(clampedTint), -0) ? 0 : Math.round(clampedTint);
  const clamped = Math.abs(rawTemp) > ADJUST_RANGE.temperature.max + 0.5 || Math.abs(rawTint) > ADJUST_RANGE.tint.max + 0.5;

  return { temperature, tint, clamped };
}

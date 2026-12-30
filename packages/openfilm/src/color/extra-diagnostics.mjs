// @ts-check
/** Read-only display-frame diagnostics for the extra grading panel. */
import { computeColorMetrics } from './measure.mjs';

const KR = 0.2126, KG = 0.7152, KB = 0.0722;
const round = (/** @type {any} */ v, digits = 2) => {
  const p = 10 ** digits, n = Math.round(v * p) / p;
  return Object.is(n, -0) ? 0 : n;
};
const clamp01 = (/** @type {any} */ v) => Math.min(1, Math.max(0, v));

function checkFrame(/** @type {any} */ data, /** @type {any} */ width, /** @type {any} */ height, /** @type {any} */ channels) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || (channels !== 3 && channels !== 4)) throw new Error('invalid diagnostic frame');
  if (!data || data.length < width * height * channels) throw new Error('incomplete diagnostic frame');
}

/** A selected RGB channel as gray, or all three as Rec.709 luma. Alpha is retained. */
export function channelSoloPixels(/** @type {any} */ data, /** @type {any} */ width, /** @type {any} */ height, /** @type {any} */ mode, channels = 4) {
  checkFrame(data, width, height, channels);
  if (!['red', 'green', 'blue', 'luma'].includes(mode)) throw new Error(`unknown channel view: ${mode}`);
  const out = new Uint8Array(width * height * 4);
  const channel = /** @type {Record<string, number>} */ ({ red: 0, green: 1, blue: 2 })[/** @type {string} */ (mode)];
  for (let i = 0, n = 0; i < width * height; i++, n += channels) {
    const r = data[n], g = data[n + 1], b = data[n + 2];
    const v = mode === 'luma' ? Math.round(KR * r + KG * g + KB * b) : data[n + channel];
    const at = i * 4;
    out[at] = v; out[at + 1] = v; out[at + 2] = v; out[at + 3] = channels === 4 ? data[n + 3] : 255;
  }
  return out;
}

/**
 * Absolute original/final difference as a dark-to-hot heat map. The returned
 * numbers describe the difference, not a subjective pass/fail score.
 */
export function differencePixels(/** @type {any} */ original, /** @type {any} */ final, /** @type {any} */ width, /** @type {any} */ height, { gain = 4, channels = 4 } = {}) {
  checkFrame(original, width, height, channels);
  checkFrame(final, width, height, channels);
  if (!Number.isFinite(gain) || gain <= 0 || gain > 32) throw new Error('difference gain must be in (0,32]');
  const out = new Uint8Array(width * height * 4);
  let sum = 0, max = 0, changed = 0;
  for (let i = 0, n = 0; i < width * height; i++, n += channels) {
    const dr = Math.abs(original[n] - final[n]);
    const dg = Math.abs(original[n + 1] - final[n + 1]);
    const db = Math.abs(original[n + 2] - final[n + 2]);
    const d = Math.max(dr, dg, db);
    sum += dr + dg + db;
    max = Math.max(max, d);
    if (d > 2) changed++;
    const t = clamp01(d * gain / 255);
    const at = i * 4;
    out[at] = Math.round(18 + 237 * t);
    out[at + 1] = Math.round(24 + 74 * t + 30 * (1 - t) * t);
    out[at + 2] = Math.round(54 + 90 * (1 - t));
    out[at + 3] = channels === 4 ? final[n + 3] : 255;
  }
  return {
    pixels: out,
    meanChannelDifference: round(sum / (width * height * 3), 3),
    maxChannelDifference: max,
    changedPct: round(changed * 100 / (width * height), 2),
  };
}

/** Numeric, display-domain measurements shared by the consistency card and tests. */
export function diagnosticMetrics(/** @type {any} */ data, /** @type {any} */ width, /** @type {any} */ height, channels = 4) {
  checkFrame(data, width, height, channels);
  const base = computeColorMetrics(data, width, height, { channels: /** @type {3 | 4} */ (channels) });
  let ySum = 0, satSum = 0, rgSum = 0, bgSum = 0;
  for (let i = 0; i < width * height; i++) {
    const n = i * channels, r = data[n], g = data[n + 1], b = data[n + 2];
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    ySum += KR * r + KG * g + KB * b;
    satSum += hi === 0 ? 0 : (hi - lo) / hi;
    rgSum += r - g;
    bgSum += b - g;
  }
  const n = width * height;
  return {
    ...base,
    lumaMean: round(ySum / n / 255 * 100, 2),
    saturationMean: round(satSum / n, 4),
    balanceMeanRG: round(rgSum / n, 2),
    balanceMeanBG: round(bgSum / n, 2),
  };
}

/** Differences (current minus reference) for a person to review; never changes a grade. */
export function compareDiagnosticMetrics(/** @type {any} */ reference, /** @type {any} */ current) {
  const delta = (/** @type {any} */ a, /** @type {any} */ b, digits = 2) => round(a - b, digits);
  const out = {
    lumaMean: delta(current.lumaMean, reference.lumaMean),
    lumaLow: delta(current.luma.p0_5, reference.luma.p0_5),
    lumaHigh: delta(current.luma.p99_5, reference.luma.p99_5),
    contrastSpan: delta(current.luma.p99_5 - current.luma.p0_5, reference.luma.p99_5 - reference.luma.p0_5),
    saturation: delta(current.saturationMean, reference.saturationMean, 4),
    balanceRG: delta(current.balanceMeanRG, reference.balanceMeanRG),
    balanceBG: delta(current.balanceMeanBG, reference.balanceMeanBG),
    clipped: delta(current.clippedPct, reference.clippedPct),
    crushed: delta(current.crushedPct, reference.crushedPct),
  };
  return {
    ...out,
    review: [
      Math.abs(out.lumaMean) >= 3 ? 'luma' : null,
      Math.abs(out.contrastSpan) >= 5 ? 'contrast' : null,
      Math.abs(out.saturation) >= 0.05 ? 'saturation' : null,
      Math.max(Math.abs(out.balanceRG), Math.abs(out.balanceBG)) >= 4 ? 'balance' : null,
      Math.max(out.clipped, out.crushed) >= 2 ? 'clipping' : null,
    ].filter(Boolean),
  };
}

export const __diagnosticTest = { round, clamp01 };

/**
 * The wheel of the whole picture, as the color workbench and the edit's inspector both draw it: its puck is the white
 * balance (the layer's temperature and tint), its line the exposure (src/color/adjust).
 */
import { ADJUST_RANGE, type AdjustKey, type Wheel } from '../../../../../src/color/adjust.mjs';

const WARM = 0.0015;
export const overallWheel = (temperature: number, tint: number, exposure: number): Wheel => ({
  r: 1 + WARM * temperature, g: 1 - WARM * tint, b: 1 - WARM * temperature, m: Math.min(1.99, Math.max(0.01, 1 + exposure / ADJUST_RANGE.exposure.max)),
});
export const overallOf = (w: Wheel) => {
  const clamp = (v: number, k: AdjustKey) => Math.min(ADJUST_RANGE[k].max, Math.max(ADJUST_RANGE[k].min, Math.round(v / ADJUST_RANGE[k].step) * ADJUST_RANGE[k].step));
  return {
    temperature: clamp((w.r - w.b) / (2 * WARM), 'temperature'),
    tint: clamp(((w.r + w.b) / 2 - w.g) / WARM, 'tint'),
    exposure: clamp((w.m - 1) * ADJUST_RANGE.exposure.max, 'exposure'),
  };
};

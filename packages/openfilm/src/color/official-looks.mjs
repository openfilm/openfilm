// @ts-check
/**
 * Twelve original structured look presets shipped with OpenFilm (CC0-1.0).
 * Every look uses standard ACEScct adjust sliders (and optional RGB curves) so users can inspect and refine every knob.
 */
import { curvesOf } from './adjust.mjs';
import { LOOK_FORMAT, LOOK_SCHEMA_VERSION } from './preset.mjs';

/**
 * Deeply freezes an object graph.
 * @template T
 * @param {T} obj
 * @returns {Readonly<T>}
 */
function deepFreeze(obj) {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   names: Record<string, string>,
 *   category: string,
 *   tags: string[],
 *   adjust: Record<string, number>,
 *   curves?: Record<string, [number, number][]>,
 * }} OfficialLookSpec
 */

/** @param {OfficialLookSpec} spec */
function makeLook(spec) {
  // Every official look replaces the same controls, so switching away from B&W restores color.
  // Leave controls outside this collection (brilliance, red/green curves, wheels, HSL, LUTs) alone. Local soft-contrast resets with contrast.
  const adjust = {
    temperature: 0, tint: 0, exposure: 0, contrast: 0, 'soft-contrast': 0, highlights: 0, shadows: 0,
    whites: 0, blacks: 0, saturation: 0, vibrance: 0, fade: 0, ...spec.adjust,
  };
  const { master, blue } = curvesOf(null);
  return deepFreeze({
    format: LOOK_FORMAT,
    schemaVersion: LOOK_SCHEMA_VERSION,
    kind: 'look',
    id: spec.id,
    name: spec.name,
    names: spec.names,
    category: spec.category,
    tags: spec.tags,
    favorite: false,
    license: 'CC0-1.0',
    defaultAmount: 1,
    inputSpace: 'rec709-sdr',
    by: 'OpenFilm',
    includes: {
      adjust: true,
      curves: true,
      hueCurves: false,
      hsl: false,
      wheels: false,
      filter: false,
      lut: false,
    },
    adjustKeys: Object.keys(adjust),
    adjust,
    curves: { master, blue, ...spec.curves },
  });
}

/** Twelve original official OpenFilm look presets (frozen). */
export const OFFICIAL_LOOKS = Object.freeze([
  makeLook({
    id: 'official-natural-clear',
    name: 'Natural Clear',
    names: { en: 'Natural Clear', 'zh-CN': '自然清透' },
    category: 'natural',
    tags: ['clean', 'daily', 'balanced'],
    adjust: { exposure: 0.15, contrast: 6, saturation: 6, vibrance: 8 },
  }),
  makeLook({
    id: 'official-film-teal-orange',
    name: 'Film Teal & Orange',
    names: { en: 'Film Teal & Orange', 'zh-CN': '胶片青橙' },
    category: 'film',
    tags: ['cinema', 'film', 'teal-orange'],
    adjust: { temperature: 10, contrast: 10, saturation: -6, shadows: 8 },
    curves: {
      master: [[0, 0.02], [0.25, 0.22], [0.75, 0.78], [1, 0.98]],
      blue: [[0, 0.04], [0.5, 0.49], [1, 0.95]],
    },
  }),
  makeLook({
    id: 'official-warm-vintage',
    name: 'Warm Vintage',
    names: { en: 'Warm Vintage', 'zh-CN': '暖阳复古' },
    category: 'vintage',
    tags: ['warm', 'retro', 'faded'],
    adjust: { temperature: 18, highlights: -12, fade: 12, saturation: -8 },
  }),
  makeLook({
    id: 'official-fresh-airy',
    name: 'Fresh Airy',
    names: { en: 'Fresh Airy', 'zh-CN': '日系清新' },
    category: 'fresh',
    tags: ['bright', 'airy', 'pastel'],
    adjust: { exposure: 0.3, contrast: -10, shadows: 18, saturation: 6, temperature: -4 },
  }),
  makeLook({
    id: 'official-bw-cinema',
    name: 'B&W Cinema',
    names: { en: 'B&W Cinema', 'zh-CN': '黑白电影' },
    category: 'bw',
    tags: ['monochrome', 'classic', 'cinema'],
    adjust: { saturation: -100, contrast: 18, blacks: -8, whites: 6 },
  }),
  makeLook({
    id: 'official-night-blue',
    name: 'Night Blue',
    names: { en: 'Night Blue', 'zh-CN': '夜景蓝调' },
    category: 'night',
    tags: ['night', 'cool', 'neon'],
    adjust: { temperature: -22, tint: 4, contrast: 12, blacks: 8, shadows: -6 },
  }),
  makeLook({
    id: 'official-portrait-soft',
    name: 'Portrait Soft',
    names: { en: 'Portrait Soft', 'zh-CN': '人像柔光' },
    category: 'portrait',
    tags: ['skin', 'soft', 'portrait'],
    adjust: { highlights: -14, shadows: 10, vibrance: 6, tint: 4, contrast: -6 },
  }),
  makeLook({
    id: 'official-forest-green',
    name: 'Forest Green',
    names: { en: 'Forest Green', 'zh-CN': '森系绿野' },
    category: 'natural',
    tags: ['nature', 'green', 'outdoor'],
    adjust: { temperature: -6, saturation: 4, vibrance: 10, shadows: -6, contrast: 6 },
  }),
  makeLook({
    id: 'official-high-contrast',
    name: 'Hard Contrast',
    names: { en: 'Hard Contrast', 'zh-CN': '高对比硬调' },
    category: 'cinema',
    tags: ['punchy', 'dramatic', 'crisp'],
    adjust: { contrast: 32, whites: 8, blacks: -10, saturation: -4 },
    curves: {
      master: [[0, 0], [0.25, 0.19], [0.75, 0.81], [1, 1]],
    },
  }),
  makeLook({
    id: 'official-muted-matte',
    name: 'Muted Matte',
    names: { en: 'Muted Matte', 'zh-CN': '低饱和灰调' },
    category: 'vintage',
    tags: ['muted', 'matte', 'editorial'],
    adjust: { saturation: -35, contrast: 5, fade: 10, highlights: -8 },
  }),
  makeLook({
    id: 'official-golden-sunset',
    name: 'Golden Sunset',
    names: { en: 'Golden Sunset', 'zh-CN': '日落暖金' },
    category: 'cinema',
    tags: ['sunset', 'golden', 'warm'],
    adjust: { temperature: 26, exposure: 0.2, contrast: 8, vibrance: 8, shadows: 6 },
  }),
  makeLook({
    id: 'official-cool-minimal',
    name: 'Cool Minimal',
    names: { en: 'Cool Minimal', 'zh-CN': '冷白极简' },
    category: 'fresh',
    tags: ['minimal', 'clean', 'cool'],
    adjust: { temperature: -14, contrast: 6, blacks: 4, saturation: -12, whites: 6 },
  }),
]);

/**
 * The plan's palette: eight colour families (one per task type) × five tones, in both themes, as the research worked
 * them out in OKLCH (contrast ≥ 5.9:1 for text). The board, the dialogs and the exports all take their colours from
 * here and nowhere else: the page through the CSS variables (`--plan-cat-<hue>-<tone>`, plan-theme.css), an export
 * that has no page (`pal`). Studio's own `--clip-label-*` are not derived from: too pale, and red, orange and yellow
 * crowd together.
 */
import type { CategoryKey, Limits } from './types';

export type Hue = 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'purple' | 'pink';
export type Theme = 'light' | 'dark';
/** 1 the palest fill (a card's), 2 a light fill, 3 a mid fill, 4 the deep block (a card's border, a subcategory's), 5 the text. */
export type Tone = 1 | 2 | 3 | 4 | 5;

export const PAL: Record<Theme, Record<Hue, [string, string, string, string, string]>> = {
  light: {
    red: ['#ffefee', '#ffdfdd', '#ffcdcb', '#ce5059', '#852533'],
    orange: ['#fff0e7', '#fee1cf', '#ffcfb2', '#c65f04', '#7b3602'],
    yellow: ['#f8f4e3', '#f3e8c3', '#ecdaa2', '#9b7c04', '#604a02'],
    green: ['#ebf8eb', '#d4f1d4', '#bde8bc', '#3d9735', '#1c5d07'],
    teal: ['#e4f9f7', '#c3f3ef', '#a0ebe5', '#02948b', '#045a52'],
    blue: ['#eef4ff', '#dce9fe', '#c8dcfe', '#407ede', '#144b92'],
    purple: ['#f6f1ff', '#ede2ff', '#e1d2fe', '#8f66d1', '#56398a'],
    pink: ['#ffeef5', '#ffddec', '#ffc9e2', '#c15292', '#7b285d'],
  },
  dark: {
    red: ['#2a1514', '#3d1a19', '#532121', '#f28788', '#ffbebe'],
    orange: ['#28170b', '#3b1e08', '#4f2605', '#eb9259', '#fdc3a2'],
    yellow: ['#211b07', '#2f2600', '#3e3200', '#c8a83a', '#e4d094'],
    green: ['#112012', '#122d15', '#163c19', '#77c073', '#b4dfae'],
    teal: ['#032120', '#002e2c', '#003c39', '#15c4b9', '#92e3da'],
    blue: ['#131c2c', '#182641', '#1d3259', '#7aabfc', '#b6d3ff'],
    purple: ['#1f1829', '#2c1f3c', '#3a2852', '#b897f0', '#d8c6ff'],
    pink: ['#28151e', '#3a1a2a', '#4e2138', '#e687b9', '#f9bcdb'],
  },
};

/** Which family each task type is: writing purple, footage prep blue, editing teal, effects pink, color orange, sound green, captions yellow, delivery red. */
export const CAT_HUE: Record<CategoryKey, Hue> = {
  plan: 'purple',
  shoot: 'blue',
  edit: 'teal',
  fx: 'pink',
  grade: 'orange',
  sound: 'green',
  sub: 'yellow',
  deliver: 'red',
};

/** The edge colour, one per theme: neutral, never a type's. */
export const EDGE: Record<Theme, string> = { light: '#a3a8ae', dark: '#5f656c' };

/** The critical path's line: Studio's lit edge (`--cv-edge-lit`). */
export const CRIT: Record<Theme, string> = { light: '#2160be', dark: '#3b82f6' };

export const HUES: readonly Hue[] = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'];
const TONES: readonly Tone[] = [1, 2, 3, 4, 5];

/** `--plan-cat-blue-4`: the variable plan-theme.css defines for both themes. */
export const catVar = (hue: Hue, tone: Tone): string => `var(--plan-cat-${hue}-${tone})`;

/** A task type's raw tones for a theme, for what has no page: an exported SVG, a Markdown table. */
export const pal = (cat: CategoryKey, theme: Theme): [string, string, string, string, string] => PAL[theme][CAT_HUE[cat]];

/**
 * A style setting `--pc1`…`--pc5` to a type's variables, for an element coloured by its type: a card, a row, a chip.
 * Its CSS then reads `var(--pc1)` for the fill, `var(--pc4)` for the border, `var(--pc5)` for the subcategory text.
 */
export const catStyle = (cat: CategoryKey): Record<string, string> =>
  Object.fromEntries(TONES.map((tone) => [`--pc${tone}`, catVar(CAT_HUE[cat], tone)]));

/** Every variable for both themes, as the CSS plan-theme.css holds. */
export const paletteCss = (): string => {
  const block = (theme: Theme): string =>
    `${theme === 'light' ? ':root, [data-theme=\'light\']' : '[data-theme=\'dark\']'} {\n${HUES.flatMap((hue) =>
      TONES.map((tone) => `  --plan-cat-${hue}-${tone}: ${PAL[theme][hue][tone - 1]};`),
    ).join('\n')}\n}\n`;
  return block('light') + '\n' + block('dark');
};

/** The four presets of full-auto limits; `0` is no limit. The person may change any number before starting. */
export const LIMIT_PRESETS: Record<Limits['preset'], Omit<Limits, 'preset' | 'askBeforePublish'>> = {
  conservative: { videos: 1, dubs: 2, tasks: 6, minutes: 15, fails: 1 },
  standard: { videos: 3, dubs: 5, tasks: 12, minutes: 40, fails: 2 },
  open: { videos: 10, dubs: 20, tasks: 40, minutes: 120, fails: 5 },
  none: { videos: 0, dubs: 0, tasks: 0, minutes: 0, fails: 0 },
};

export const DEFAULT_LIMITS: Limits = { preset: 'standard', askBeforePublish: true, ...LIMIT_PRESETS.standard };

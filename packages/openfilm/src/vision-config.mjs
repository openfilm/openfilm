/** Ordinary clip CSS is the single source of truth for preview, undo, saved projects and export. */
export const BEAUTY_KEYS = Object.freeze([
  'smooth',
  'light',
  'warm',
  'rosy',
  'detail',
  'even',
  'darkCircles',
  'eyeBright',
  'teeth',
  'slim',
  'jaw',
  'chin',
  'eyes',
  'nose',
  'lip',
  'blush',
  'shadow',
  'blemish',
  'highlights',
  'smileLines',
  'smallFace',
  'cheekbones',
  'forehead',
  'eyeDistance',
  'eyeHeight',
  'browHeight',
  'noseWing',
  'noseLength',
  'mouthSize',
  'mouthHeight',
  'smile',
]);
/** A person's build, set by hand over a part of the picture (see bodyArea). It needs no model. */
export const BODY_KEYS = Object.freeze(['bodyLegs', 'bodySlim', 'bodyZoom']);
/**
 * Where a body control works unless the clip says so, in parts of the width and height of a picture `ratio` times as
 * wide as it is high: the legs' top and bottom; the middle, width and height of what is made slimmer (somebody standing
 * is as wide in a wide picture as in a tall one); the middle of what is enlarged and its radius (a part of the height).
 */
export const bodyArea = (key, ratio = 1) => (key === 'bodyLegs' ? [0.55, 0.95]
  : key === 'bodySlim' ? [0.5, 0.5, Math.round(Math.min(0.9, 0.7 / ratio) * 1000) / 1000, 0.6] : [0.5, 0.3, 0.2]);
/** How the line around a cutout is drawn. */
export const OUTLINE_STYLES = Object.freeze(['solid', 'dashed', 'glow']);
/** The controls that go both ways, -1 to 1. Every other one is 0 to 1. */
export const SIGNED_KEYS = Object.freeze([
  'warm', 'shrink', 'chin', 'jaw', 'cheekbones', 'forehead', 'eyes', 'eyeDistance', 'eyeHeight', 'browHeight',
  'nose', 'noseWing', 'noseLength', 'mouthSize', 'mouthHeight', 'bodySlim', 'bodyZoom',
]);
export const VISION_DEFAULTS = Object.freeze({
  cutout: 0,
  mode: 1,
  edge: 0.25,
  shrink: 0,
  despill: 0.35,
  keyTolerance: 0.25,
  keySoftness: 0.15,
  outline: 0,
  outlineOffset: 0,
  ...Object.fromEntries(BEAUTY_KEYS.map((key) => [key, 0])),
  ...Object.fromEntries(BODY_KEYS.map((key) => [key, 0])),
  quality: 0,
  texture: 0.6,
  protectGlasses: 1,
  bypass: 0,
});
const kebab = (key) => key.replace(/[A-Z]/g, (s) => `-${s.toLowerCase()}`);
const CUTOUT_KEYS = ['mode', 'edge', 'shrink', 'despill', 'keyTolerance', 'keySoftness', 'outline', 'outlineOffset'];
export const VISION_PROPERTIES = Object.freeze(
  Object.fromEntries(
    Object.keys(VISION_DEFAULTS).map((key) => [
      key,
      key === 'bypass' ? '--of-vision-bypass'
        : key === 'cutout' ? '--of-cutout'
          : CUTOUT_KEYS.includes(key) ? `--of-cutout-${kebab(key)}`
            : BODY_KEYS.includes(key) ? `--of-${kebab(key)}`
              : `--of-beauty-${kebab(key)}`,
    ]),
  ),
);
const hexColor = (value, fallback) => {
  const color = value?.trim();
  if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(color ?? '')) return color.slice(0, 7);
  if (/^#[0-9a-f]{3}$/i.test(color ?? ''))
    return (
      '#' +
      color
        .slice(1)
        .split('')
        .map((c) => c + c)
        .join('')
    );
  return fallback;
};
/** Numbers of a property that says a part of the picture, or null where it does not say as many as it must. */
function area(value, length) {
  const numbers = (value ?? '').trim().split(/[\s,]+/).map(Number.parseFloat);
  return numbers.length === length && numbers.every(Number.isFinite) ? numbers.map((n) => Math.min(1, Math.max(0, n))) : null;
}
export function videoEffects(read) {
  const value = Object.fromEntries(
    Object.entries(VISION_DEFAULTS).map(([key, fallback]) => {
      const n = Number.parseFloat(read(VISION_PROPERTIES[key]) ?? '');
      return [
        key,
        Number.isFinite(n)
          ? Math.min(key === 'mode' ? (n === 5 ? 5 : 4) : 1, Math.max(SIGNED_KEYS.includes(key) ? -1 : 0, n))
          : fallback,
      ];
    }),
  );
  const color = read('--of-cutout-color')?.trim();
  const outlineStyle = read('--of-cutout-outline-style')?.trim();
  return {
    ...value,
    mode: Math.round(value.mode),
    ...(Math.round(value.mode) === 5 ? { track: read('--of-cutout-track')?.trim() ?? '' } : {}),
    cutout: value.cutout >= 0.5,
    bypass: value.bypass >= 0.5,
    keyColor: hexColor(color, '#00ff00'),
    outlineColor: hexColor(read('--of-cutout-outline-color'), '#ffffff'),
    outlineStyle: OUTLINE_STYLES.includes(outlineStyle) ? outlineStyle : 'solid',
    ...Object.fromEntries(BODY_KEYS.map((key) => [`${key}Area`, area(read(`${VISION_PROPERTIES[key]}-area`), bodyArea(key).length)])),
    ...Object.fromEntries(
      [
        ['lipColor', '#a62138'],
        ['blushColor', '#c45970'],
        ['shadowColor', '#72505b'],
      ].map(([key, fallback]) => {
        const value = read(`--of-beauty-${kebab(key)}`)?.trim();
        return [key, hexColor(value, fallback)];
      }),
    ),
  };
}
export const hasBeauty = (value) => BEAUTY_KEYS.some((key) => Math.abs(value[key] ?? 0) > 0);
export const hasBody = (value) => BODY_KEYS.some((key) => Math.abs(value[key] ?? 0) > 0);
/** The retouching with a part of the face of its own to be found; the rest works on the skin and the landmarks. */
const MASKED_KEYS = ['lip', 'eyeBright', 'shadow', 'teeth', 'darkCircles', 'blush', 'smileLines', 'light', 'warm', 'rosy'];
export const faceMaskKey = (value) => `${value.quality ?? 0}:` + MASKED_KEYS.map((key) => (Math.abs(value[key] ?? 0) > 0 ? 1 : 0)).join('');
export const hasVideoEffects = (value) => !value.bypass && (value.cutout || hasBeauty(value) || hasBody(value));
/** Quality modes analyze the actual frame. Only explicit fast preview can reuse for at most one 30fps frame. */
export const reuseAnalysis = (before, time, playing, mode = 0) =>
  mode === 0 && playing && time >= before && time - before <= 1 / 30;
export function analysisKey(src, time, beauty) {
  return `${src}\0${Math.round(time * 1000000)}\0${beauty ? 1 : 0}`;
}
export class AnalysisCache {
  constructor(maxBytes = 48 * 1024 * 1024) {
    this.maxBytes = maxBytes;
    this.bytes = 0;
    this.items = new Map();
  }
  get(key) {
    const item = this.items.get(key);
    if (!item) return null;
    this.items.delete(key);
    this.items.set(key, item);
    return item.value;
  }
  set(key, value, bytes) {
    const old = this.items.get(key);
    if (old) {
      this.bytes -= old.bytes;
      this.items.delete(key);
    }
    if (bytes > this.maxBytes) return;
    this.items.set(key, { value, bytes });
    this.bytes += bytes;
    while (this.bytes > this.maxBytes) {
      const first = this.items.keys().next().value;
      this.bytes -= this.items.get(first).bytes;
      this.items.delete(first);
    }
  }
}

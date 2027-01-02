/**
 * Pure selective color paste engine with per-target overwrite preview and keyframe protection.
 *
 * Shared by both the Color Inspector's selective paste flow and ⌘⇧C / ⌘⇧V Paste Attributes.
 * Zero React or DOM dependencies — runs directly under Node tests.
 */
import { gradeZh } from '../i18n/grading.zh-CN.ts';
import {
  ADJUST_KEYS,
  HSL_COLORS,
  HSL_OP,
  HUE_CURVES,
  HUE_CURVE_SPLINE,
  HUE_OP,
  PRIMARY_ZONES,
  RGB_CURVES,
  ZONES,
  adjustOf,
  applyExtraLook,
  chainOf,
  curvesOf,
  detachedLuts,
  elementsOf,
  extraLookLayerOf,
  filterOfUrl,
  hslOf,
  hueCurvesOf,
  isIdentityCurve,
  isImportedLut,
  lutParts,
  primaryWheelsOf,
  setOp,
  wheelsOf,
  withAdjust,
  withChain,
  withCurves,
  withHsl,
  withHueCurves,
  withLayer,
  withPrimaryWheels,
  withScreen,
  withWheels,
  withoutExtraOperations,
  withoutLayer,
  type Adjust,
  type AdjustKey,
  type HslBand,
  type Wheel,
  type Zone,
} from 'openfilm/color';
import { declared, FINISH_KEYS, withDeclarations, withGrade, type Motion } from '@openfilm/film/page';
import {
  LINE_OF,
  clipFilter,
  clipLut,
  colorBase,
  curvePart,
  finishOf,
  lutName,
  ownPath,
  wornPath,
  type ColorClip,
  type ColorFile,
  type ColorText,
  type ColorWrite,
} from './clip-color.ts';
import { colorProp, type ColorProp } from './color-keys.ts';

export type SelectiveColorKey =
  | AdjustKey
  | 'filter'
  | 'lut'
  | 'hsl'
  | 'curves'
  | 'hueCurves'
  | 'wheels'
  | 'primaryWheels'
  | 'finish'
  | 'extra'
  | 'local';

export type SelectiveColorGroup = 'base' | 'style' | 'local';

export interface SelectiveColorItemMeta {
  key: SelectiveColorKey;
  group: SelectiveColorGroup;
  zh: string;
  en: string;
}

export const BASE_COLOR_KEYS: readonly SelectiveColorKey[] = [
  'exposure', 'highlights', 'shadows', 'whites', 'blacks', 'contrast', 'soft-contrast', 'brilliance', 'temperature', 'tint',
];

export const STYLE_COLOR_KEYS: readonly SelectiveColorKey[] = [
  'saturation', 'vibrance', 'fade', 'filter', 'lut', 'hsl', 'curves', 'hueCurves', 'wheels', 'primaryWheels', 'finish', 'extra',
];

/** Default full-paste keys (local spatial color is opt-in only, never copied silently). */
export const ALL_COLOR_KEYS: readonly SelectiveColorKey[] = [
  ...BASE_COLOR_KEYS,
  ...STYLE_COLOR_KEYS,
];

export const SELECTIVE_COLOR_ITEMS: readonly SelectiveColorItemMeta[] = [
  { key: 'exposure', group: 'base', zh: '曝光', en: 'Exposure' },
  { key: 'highlights', group: 'base', zh: '高光', en: 'Highlights' },
  { key: 'shadows', group: 'base', zh: '阴影', en: 'Shadows' },
  { key: 'whites', group: 'base', zh: '白色', en: 'Whites' },
  { key: 'blacks', group: 'base', zh: '黑色', en: 'Blacks' },
  { key: 'contrast', group: 'base', zh: '对比度', en: 'Contrast' },
  { key: 'soft-contrast', group: 'base', zh: '柔和对比度', en: 'Soft contrast' },
  { key: 'brilliance', group: 'base', zh: '明亮度', en: 'Brilliance' },
  { key: 'temperature', group: 'base', zh: '色温', en: 'Temperature' },
  { key: 'tint', group: 'base', zh: '色调', en: 'Tint' },
  { key: 'saturation', group: 'style', zh: '饱和度', en: 'Saturation' },
  { key: 'vibrance', group: 'style', zh: '自然饱和度', en: 'Vibrance' },
  { key: 'fade', group: 'style', zh: '褪色', en: 'Fade' },
  { key: 'filter', group: 'style', zh: '滤镜', en: 'Filter' },
  { key: 'lut', group: 'style', zh: 'LUT', en: 'LUT' },
  { key: 'hsl', group: 'style', zh: 'HSL 八色', en: 'HSL' },
  { key: 'curves', group: 'style', zh: 'RGB 曲线', en: 'RGB curves' },
  { key: 'hueCurves', group: 'style', zh: '定向曲线', en: 'Hue curves' },
  { key: 'wheels', group: 'style', zh: 'Log 色轮', en: 'Log wheels' },
  { key: 'primaryWheels', group: 'style', zh: '主色轮', en: 'Primary wheels' },
  { key: 'finish', group: 'style', zh: gradeZh.finishGroup, en: 'Finish' },
  { key: 'extra', group: 'style', zh: gradeZh.extraGroup, en: 'Extra grading' },
  { key: 'local', group: 'local', zh: gradeZh.localWindowGroup, en: 'Local color (with window)' },
];

const ITEM_BY_KEY = new Map<SelectiveColorKey, SelectiveColorItemMeta>(SELECTIVE_COLOR_ITEMS.map((item) => [item.key, item]));
const ADJUST_SET = new Set<string>(ADJUST_KEYS);
const HSL_PROPS_KEYS: readonly (keyof HslBand)[] = ['hue', 'saturation', 'lightness'];
const PLAIN_WHEEL: Wheel = { r: 1, g: 1, b: 1, m: 1 };
const SAME = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const layerName = (path: string) => path.split('/').pop()!.replace(/\.ctf$/, '');
const named = (layer: string, id: string) => layer.replace(/<ProcessList([^>]*)id="[^"]*"/, `<ProcessList$1id="${id}"`);
const isAdjustKey = (k: SelectiveColorKey): k is AdjustKey => ADJUST_SET.has(k);

export function selectiveColorLabel(key: SelectiveColorKey, zh: boolean): string {
  const item = ITEM_BY_KEY.get(key);
  return item ? (zh ? item.zh : item.en) : key;
}

/** Exact keyframe props owned by a single selective color key (Log wheels never own light-slider keyframes). */
export function colorPropsForKey(key: SelectiveColorKey): ColorProp[] {
  if (isAdjustKey(key)) return [colorProp(key)];
  switch (key) {
    case 'filter': return ['color-filter'];
    case 'lut': return ['color-lut'];
    case 'hsl': return HSL_COLORS.flatMap((c) => HSL_PROPS_KEYS.map((p) => colorProp(`${c}-${p}`)));
    case 'curves': return RGB_CURVES.map((c) => colorProp(curvePart(c)));
    case 'wheels': return ZONES.map((z) => colorProp(`wheel-${z}`));
    case 'primaryWheels': return PRIMARY_ZONES.map((z) => colorProp(z));
    case 'finish': return FINISH_KEYS.map((k) => `of-${k}` as ColorProp);
    case 'hueCurves':
    case 'extra':
    case 'local':
      return [];
  }
}

export function colorPropsForSelectiveKeys(keys: ReadonlySet<SelectiveColorKey>): ColorProp[] {
  const out = new Set<ColorProp>();
  for (const key of keys) for (const prop of colorPropsForKey(key)) out.add(prop);
  return [...out];
}

/** Every color file path that must be read before inspecting or selectively pasting between clips. */
export function selectiveColorPaths(clips: readonly ColorClip[]): string[] {
  const paths = new Set<string>();
  for (const clip of clips) {
    const own = ownPath(clip);
    if (own) paths.add(own);
    const worn = wornPath(clip);
    if (worn) paths.add(worn);
    for (const p of chainOf(clip.style)) {
      paths.add(p);
      if (isImportedLut(p)) paths.add(lutParts(p).file);
    }
  }
  return [...paths];
}

function fmtNumber(key: AdjustKey, v: number): string {
  const n = Object.is(v, -0) ? 0 : v;
  const sign = n > 0 && key !== 'fade' ? '+' : '';
  if (key === 'exposure') return `${sign}${n.toFixed(2)} EV`;
  if (key === 'fade') return `${Math.round(n)}%`;
  return `${sign}${Math.round(n)}`;
}

export interface KeyValueSnapshot {
  key: SelectiveColorKey;
  touched: boolean;
  animated: boolean;
  display: string;
  signature: string;
}

function clipOwnText(clip: ColorClip, text: ColorText): string | null {
  const worn = wornPath(clip);
  return worn ? (text(worn, clip.id) ?? null) : null;
}

function wheelsRgbOnly(layer: string | null): Record<Zone, [number, number, number]> {
  const w = wheelsOf(layer);
  return {
    shadows: [w.shadows.r, w.shadows.g, w.shadows.b],
    midtones: [w.midtones.r, w.midtones.g, w.midtones.b],
    highlights: [w.highlights.r, w.highlights.g, w.highlights.b],
  };
}

function motionSlice(motion: Motion, props: readonly ColorProp[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of props) {
    const keys = motion[p];
    if (keys?.length) out[p] = keys;
  }
  return out;
}

/** Read every selective key's static state, animation state, display string, and equality signature for one clip. */
export function inspectClipColorKey(
  clip: ColorClip,
  key: SelectiveColorKey,
  text: ColorText,
  motion: Motion = {},
  zh = true,
): KeyValueSnapshot {
  const own = clipOwnText(clip, text);
  const props = colorPropsForKey(key);
  const anim = motionSlice(motion, props);
  const animated = Object.keys(anim).length > 0;
  const animSuffix = animated ? (zh ? ' · 动画' : ' · keyed') : '';

  if (isAdjustKey(key)) {
    const v = adjustOf(own)[key];
    const touched = v !== 0 || animated;
    return {
      key,
      touched,
      animated,
      display: `${fmtNumber(key, v)}${animSuffix}`,
      signature: JSON.stringify([v, anim]),
    };
  }

  switch (key) {
    case 'filter': {
      const f = clipFilter(clip);
      const touched = Boolean(f) || animated;
      const display = f ? `${f.slug} ${Math.round(f.amount * 100)}%${animSuffix}` : (zh ? '无' : 'None');
      return { key, touched, animated, display, signature: JSON.stringify([f?.url ?? null, anim]) };
    }
    case 'lut': {
      const lut = clipLut(clip);
      const touched = Boolean(lut) || animated;
      let display = zh ? '无' : 'None';
      if (lut) {
        const parts = lutParts(lut);
        const skinPart = parts.skin ? (zh ? ` 肤色${parts.skin}%` : ` skin ${parts.skin}%`) : '';
        display = `${lutName(lut)} ${parts.strength}%${skinPart}${animSuffix}`;
      }
      return { key, touched, animated, display, signature: JSON.stringify([lut ?? null, anim]) };
    }
    case 'hsl': {
      const bands = hslOf(own);
      const activeBands = bands
        ? HSL_COLORS.filter((c) => HSL_PROPS_KEYS.some((p) => (bands[c]?.[p] ?? 0) !== 0))
        : [];
      const touched = activeBands.length > 0 || animated;
      const display = activeBands.length
        ? `${zh ? `${activeBands.length} 色` : `${activeBands.length} bands`}${animSuffix}`
        : (animated ? (zh ? '动画' : 'Keyed') : (zh ? '默认' : 'Default'));
      return { key, touched, animated, display, signature: JSON.stringify([activeBands.length ? bands : null, anim]) };
    }
    case 'curves': {
      const c = curvesOf(own);
      const active = RGB_CURVES.filter((k) => !isIdentityCurve({ points: c[k], slopes: c[k].map(() => 0) }, 'rgb'));
      const touched = active.length > 0 || animated;
      const display = active.length
        ? `${zh ? `${active.length} 条` : `${active.length} ch`}${animSuffix}`
        : (animated ? (zh ? '动画' : 'Keyed') : (zh ? '默认' : 'Default'));
      return { key, touched, animated, display, signature: JSON.stringify([active.map((k) => [k, c[k]]), anim]) };
    }
    case 'hueCurves': {
      const hc = hueCurvesOf(own);
      const active = HUE_CURVES.filter((k) => !isIdentityCurve({ points: hc[k], slopes: hc[k].map(() => 0) }, HUE_CURVE_SPLINE[k]));
      const touched = active.length > 0;
      const display = active.length ? (zh ? `${active.length} 条` : `${active.length} curves`) : (zh ? '默认' : 'Default');
      return { key, touched, animated: false, display, signature: JSON.stringify(active.map((k) => [k, hc[k]])) };
    }
    case 'wheels': {
      const rgb = wheelsRgbOnly(own);
      const active = ZONES.filter((z) => rgb[z].some((v) => v !== 1));
      const touched = active.length > 0 || animated;
      const display = active.length
        ? `${zh ? `${active.length} 区` : `${active.length} zones`}${animSuffix}`
        : (animated ? (zh ? '动画' : 'Keyed') : (zh ? '默认' : 'Default'));
      return { key, touched, animated, display, signature: JSON.stringify([rgb, anim]) };
    }
    case 'primaryWheels': {
      const pw = primaryWheelsOf(own);
      const active = PRIMARY_ZONES.filter((z) => !SAME(pw[z], PLAIN_WHEEL));
      const touched = active.length > 0 || animated;
      const display = active.length
        ? `${zh ? `${active.length} 轮` : `${active.length} wheels`}${animSuffix}`
        : (animated ? (zh ? '动画' : 'Keyed') : (zh ? '默认' : 'Default'));
      return { key, touched, animated, display, signature: JSON.stringify([pw, anim]) };
    }
    case 'finish': {
      const fin = finishOf(clip);
      const active = FINISH_KEYS.filter((k) => Number(fin[`--of-${k}`] ?? 0) !== 0);
      const touched = active.length > 0 || animated;
      const display = active.length
        ? `${zh ? `${active.length} 项` : `${active.length} set`}${animSuffix}`
        : (animated ? (zh ? '动画' : 'Keyed') : (zh ? '无' : 'None'));
      return { key, touched, animated, display, signature: JSON.stringify([fin, anim]) };
    }
    case 'extra': {
      const ex = extraLookLayerOf(own);
      const touched = Boolean(ex);
      const parts: string[] = [];
      if (ex?.channelMixer) parts.push(zh ? '混色' : 'Mixer');
      if (ex?.contrastPivot !== undefined) parts.push(zh ? '支点' : 'Pivot');
      if (ex?.hueCurves) parts.push(zh ? '扩展曲线' : 'Curves');
      if (ex?.monochrome) parts.push(zh ? '黑白' : 'Mono');
      return {
        key,
        touched,
        animated: false,
        display: parts.length ? parts.join('/') : (zh ? '默认' : 'Default'),
        signature: JSON.stringify(ex ?? null),
      };
    }
    case 'local': {
      const raw = declared(clip.style ?? '', '--of-local') ?? null;
      const parts = raw ? raw.trim().split(/\s+/).map(Number) : [];
      const valid = parts.length === 11 && parts.every(Number.isFinite);
      const touched = valid;
      const display = valid
        ? (zh ? `色相 ${Math.round(parts[0]!)}°${parts[10] ? ' 柔边' : ''}` : `Hue ${Math.round(parts[0]!)}°${parts[10] ? ' window' : ''}`)
        : (zh ? '无' : 'None');
      return { key, touched, animated: false, display, signature: JSON.stringify(raw) };
    }
  }
}

export interface OverwriteFieldDiff {
  key: SelectiveColorKey;
  label: string;
  before: string;
  after: string;
  replacesAnimation: boolean;
}

export interface TargetOverwriteSummary {
  clipId: string;
  name: string;
  changedKeys: SelectiveColorKey[];
  overwrites: OverwriteFieldDiff[];
  preserves: { key: SelectiveColorKey; label: string; value: string; animated: boolean }[];
  noop: boolean;
}

export interface SelectiveOverwriteReport {
  targets: TargetOverwriteSummary[];
  hasConflict: boolean;
  hasAnyChange: boolean;
  selectedCount: number;
  targetCount: number;
  warnings: string[];
}

export interface TargetEntry {
  clip: ColorClip;
  name: string;
  motion?: Motion;
}

/**
 * Build a human-readable, verifiable overwrite preview before any disk write happens.
 */
export function summarizeSelectiveOverwrite(
  source: { clip: ColorClip; motion?: Motion },
  targets: readonly TargetEntry[],
  selected: ReadonlySet<SelectiveColorKey>,
  text: ColorText,
  zh = true,
): SelectiveOverwriteReport {
  const validTargets = targets.filter((t) => t.clip.id !== source.clip.id);
  const orderedSelected = SELECTIVE_COLOR_ITEMS.map((i) => i.key).filter((k) => selected.has(k));
  const srcSnaps = new Map<SelectiveColorKey, KeyValueSnapshot>();
  for (const item of SELECTIVE_COLOR_ITEMS) {
    srcSnaps.set(item.key, inspectClipColorKey(source.clip, item.key, text, source.motion ?? {}, zh));
  }

  const warnings: string[] = [];
  if (selected.has('lut')) {
    const lut = clipLut(source.clip);
    if (lut) {
      const { file } = lutParts(lut);
      if (file !== lut && text(file) === null) {
        warnings.push(zh
          ? gradeZh.bakedLut
          : 'The source clip is missing its original LUT file; targets will receive the baked LUT only.');
      }
    }
  }
  if (selected.has('local') && srcSnaps.get('local')?.touched) {
    warnings.push(zh
      ? gradeZh.copiedWindow
      : 'Local color is selected: hue selection, soft-window position, and feather will be copied to targets.');
  }

  let hasConflict = false;
  let hasAnyChange = false;
  const summaries: TargetOverwriteSummary[] = [];

  for (const target of validTargets) {
    const changedKeys: SelectiveColorKey[] = [];
    const overwrites: OverwriteFieldDiff[] = [];
    const preserves: TargetOverwriteSummary['preserves'] = [];

    for (const item of SELECTIVE_COLOR_ITEMS) {
      const k = item.key;
      const tgtSnap = inspectClipColorKey(target.clip, k, text, target.motion ?? {}, zh);
      if (selected.has(k)) {
        const srcSnap = srcSnaps.get(k)!;
        if (srcSnap.signature !== tgtSnap.signature) {
          changedKeys.push(k);
          if (tgtSnap.touched) {
            hasConflict = true;
            overwrites.push({
              key: k,
              label: selectiveColorLabel(k, zh),
              before: tgtSnap.display,
              after: srcSnap.display,
              replacesAnimation: tgtSnap.animated,
            });
          }
        }
      } else if (tgtSnap.touched) {
        preserves.push({
          key: k,
          label: selectiveColorLabel(k, zh),
          value: tgtSnap.display,
          animated: tgtSnap.animated,
        });
      }
    }

    if (changedKeys.length) hasAnyChange = true;
    summaries.push({
      clipId: target.clip.id,
      name: target.name,
      changedKeys,
      overwrites,
      preserves,
      noop: changedKeys.length === 0,
    });
  }

  return {
    targets: summaries,
    hasConflict,
    hasAnyChange,
    selectedCount: orderedSelected.length,
    targetCount: validTargets.length,
    warnings,
  };
}

function neededStandard(
  chain: readonly string[],
  text: ColorText,
  standard: Readonly<Record<string, string>>,
): { path: string; text: string }[] {
  return chain.flatMap((p) => (standard[p] != null && text(p) == null ? [{ path: p, text: standard[p]! }] : []));
}

/**
 * Build one atomic `ColorWrite` applying ONLY `selected` color items from `source` onto `targets`.
 * Unselected keys, unselected clips, target measured ops (Auto/Match), and non-selected keyframes
 * are strictly preserved. Throws synchronously if a required source color file is unreadable.
 */
export function buildSelectiveColorPasteWrite(
  source: { clip: ColorClip; motion?: Motion },
  targets: readonly { clip: ColorClip; motion?: Motion }[],
  selected: ReadonlySet<SelectiveColorKey>,
  text: ColorText,
  standard: Readonly<Record<string, string>>,
): { write: ColorWrite; changedClipIds: string[] } {
  const validTargets = targets.filter((t) => t.clip.id !== source.clip.id);
  if (!selected.size || !validTargets.length) {
    return { write: { styles: [], files: [] }, changedClipIds: [] };
  }

  const srcOwnPath = wornPath(source.clip);
  const srcOwn = srcOwnPath ? (text(srcOwnPath, source.clip.id) ?? null) : null;
  if (srcOwnPath && !srcOwn?.trim()) {
    throw new Error(`Missing source color layer: ${srcOwnPath}`);
  }
  const srcAdjust = adjustOf(srcOwn);
  const srcCurves = curvesOf(srcOwn);
  const srcHueCurves = hueCurvesOf(srcOwn);
  const srcHsl = hslOf(srcOwn);
  const srcWheels = wheelsOf(srcOwn);
  const srcPrimary = primaryWheelsOf(srcOwn);
  const srcExtra = extraLookLayerOf(srcOwn);
  const srcFilter = clipFilter(source.clip);
  const srcLut = clipLut(source.clip);
  const srcFinish = finishOf(source.clip);
  const srcLocal = declared(source.clip.style ?? '', '--of-local') ?? null;
  const srcMotion = source.motion ?? {};

  const srcFilterText = selected.has('filter') && srcFilter ? text(srcFilter.url) : null;
  if (selected.has('filter') && srcFilter && srcFilterText == null) {
    throw new Error(`Missing source filter file: ${srcFilter.url}`);
  }
  const srcLutText = selected.has('lut') && srcLut ? text(srcLut) : null;
  if (selected.has('lut') && srcLut && srcLutText == null) {
    throw new Error(`Missing source LUT file: ${srcLut}`);
  }
  const srcLutOrigPath = selected.has('lut') && srcLut ? lutParts(srcLut).file : null;
  const srcLutOrigText = srcLutOrigPath && srcLutOrigPath !== srcLut ? text(srcLutOrigPath) : null;

  const selectedAdjustKeys = ADJUST_KEYS.filter((k) => selected.has(k));
  const hasLayerSelection =
    selectedAdjustKeys.length > 0
    || selected.has('hsl')
    || selected.has('curves')
    || selected.has('hueCurves')
    || selected.has('wheels')
    || selected.has('primaryWheels')
    || selected.has('extra');
  const affectedProps = colorPropsForSelectiveKeys(selected);

  const files: ColorFile[] = [];
  const seenShared = new Set<string>();
  const addSharedFile = (path: string, content: string) => {
    if (seenShared.has(path)) return;
    seenShared.add(path);
    files.push({ path, text: content });
  };

  const styles: ColorWrite['styles'] = [];
  const motions: NonNullable<ColorWrite['motions']> = [];
  const changedTargets: ColorClip[] = [];

  for (const target of validTargets) {
    const clip = target.clip;
    const tgtMotion = target.motion ?? {};
    const origStyle = clip.style ?? '';
    const origChain = chainOf(origStyle);
    const tgtWorn = wornPath(clip);
    const hadOwn = tgtWorn ? (text(tgtWorn, clip.id) ?? null) : null;
    const own = ownPath(clip);
    if (tgtWorn && !hadOwn?.trim()) throw new Error(`Missing target color layer: ${tgtWorn}`);
    const id = layerName(own);

    let nextOwn: string | null = hadOwn;
    let nextChain: string[] = [...origChain];
    let nextStyle: string = origStyle;

    if (hasLayerSelection) {
      let working = hadOwn;
      if (selectedAdjustKeys.length > 0) {
        const patch: Partial<Adjust> = {};
        for (const k of selectedAdjustKeys) patch[k] = srcAdjust[k];
        working = withAdjust(working, patch, id);
      }
      if (selected.has('wheels')) {
        const tgtNow = wheelsOf(working);
        const merged: Partial<Record<Zone, Wheel>> = {};
        for (const z of ZONES) {
          const lineKey = LINE_OF[z];
          merged[z] = {
            r: srcWheels[z].r,
            g: srcWheels[z].g,
            b: srcWheels[z].b,
            m: selected.has(lineKey) ? srcWheels[z].m : tgtNow[z].m,
          };
        }
        working = withWheels(working, merged, id);
      }
      if (selected.has('primaryWheels')) {
        working = withPrimaryWheels(working, srcPrimary, id);
      }
      if (selected.has('hsl')) {
        const hasSrcHsl = Boolean(srcHsl && HSL_COLORS.some((c) => HSL_PROPS_KEYS.some((p) => (srcHsl[c]?.[p] ?? 0) !== 0)));
        if (hasSrcHsl && srcHsl) {
          working = withHsl(working, srcHsl, id);
        } else if (working) {
          working = setOp(working, HSL_OP, null);
        }
      }
      if (selected.has('curves')) {
        working = withCurves(working, srcCurves, id);
      }
      if (selected.has('hueCurves')) {
        const hasSrcHue = HUE_CURVES.some((k) => !isIdentityCurve({ points: srcHueCurves[k], slopes: srcHueCurves[k].map(() => 0) }, HUE_CURVE_SPLINE[k]));
        if (hasSrcHue) {
          working = withHueCurves(working, srcHueCurves, id);
        } else if (working) {
          working = setOp(working, HUE_OP, null);
        }
      }
      if (selected.has('extra')) {
        if (srcExtra) {
          working = applyExtraLook(working, srcExtra, id, { allowHue: true }).text;
        } else if (working) {
          working = applyExtraLook(withoutExtraOperations(working), {}, id, { allowHue: true }).text;
        }
      }

      if (working != null) {
        const normalized = tgtWorn && tgtWorn !== own ? named(working, id) : working;
        nextOwn = normalized;
        const empty = elementsOf(normalized).length === 0;
        if (tgtWorn && tgtWorn !== own && normalized !== hadOwn) {
          nextChain = nextChain.map((p) => (p === tgtWorn ? own : p));
        }
        nextChain = empty ? withoutLayer(nextChain, own) : withLayer(nextChain, own);
      }
    }

    if (selected.has('filter')) {
      const url = srcFilter?.url ?? null;
      const withoutLut = nextChain.filter((p) => !isImportedLut(p));
      const luts = nextChain.filter(isImportedLut);
      nextChain = [...withScreen(withoutLut, url, (u) => filterOfUrl(u) != null), ...luts];
      const cssFilter = declared(nextStyle, 'filter');
      if (cssFilter != null) {
        nextStyle = withDeclarations(nextStyle, { filter: withGrade(cssFilter, null) });
      }
      if (srcFilter && srcFilterText != null && text(srcFilter.url) == null) {
        addSharedFile(srcFilter.url, srcFilterText);
      }
    }

    let detached: string[] | undefined;
    if (selected.has('lut')) {
      const beforeLut = nextChain;
      const withoutLut = nextChain.filter((p) => !isImportedLut(p));
      nextChain = srcLut ? [...withoutLut, srcLut] : withoutLut;
      const lutChanged = beforeLut.length !== nextChain.length || beforeLut.some((p, i) => p !== nextChain[i]);
      if (lutChanged) {
        detached = [...new Set([...detachedLuts(nextStyle), ...beforeLut.flatMap((path) => {
          const fx = /^looks\/fx-([a-z0-9-]+)\.ctf$/i.exec(path);
          return fx ? [fx[1]!] : [];
        })])];
      }
      if (srcLut && srcLutText != null && text(srcLut) == null) {
        addSharedFile(srcLut, srcLutText);
      }
      if (srcLutOrigPath && srcLutOrigText != null && text(srcLutOrigPath) == null) {
        addSharedFile(srcLutOrigPath, srcLutOrigText);
      }
    }

    // Keep non-SDR input transforms intact and ensure standard transforms exist when chain needs them.
    const chainChanged = origChain.length !== nextChain.length || origChain.some((p, i) => p !== nextChain[i]);
    if (chainChanged) {
      for (const f of neededStandard(nextChain, text, standard)) addSharedFile(f.path, f.text);
      nextStyle = withChain(nextStyle, nextChain, detached) ?? '';
    } else if (nextChain.length) {
      for (const f of neededStandard(nextChain, text, standard)) addSharedFile(f.path, f.text);
    }

    if (selected.has('finish')) {
      nextStyle = withDeclarations(nextStyle, srcFinish);
    }

    if (selected.has('local')) {
      nextStyle = withDeclarations(nextStyle, { '--of-local': srcLocal });
    }

    // Keyframe merge: ONLY update props owned by `selected`; preserve every other keyframe verbatim.
    let nextMotion: Motion = tgtMotion;
    let motionChanged = false;
    if (affectedProps.length) {
      const copy: Motion = { ...tgtMotion };
      for (const prop of affectedProps) {
        const srcKeys = srcMotion[prop];
        if (srcKeys?.length) {
          const cloned = srcKeys.map((k) => ({ ...k, v: Array.isArray(k.v) ? [...k.v] : k.v })) as Motion[typeof prop];
          if (!SAME(copy[prop], cloned)) {
            copy[prop] = cloned;
            motionChanged = true;
          }
        } else if (copy[prop]?.length) {
          delete copy[prop];
          motionChanged = true;
        }
      }
      if (motionChanged) nextMotion = copy;
    }

    const ownEmpty = nextOwn == null || elementsOf(nextOwn).length === 0;
    const ownFileChanged = hasLayerSelection && nextOwn != null && nextOwn !== hadOwn && !(ownEmpty && hadOwn == null);
    const styleChanged = nextStyle !== origStyle;

    if (ownFileChanged || styleChanged || motionChanged) {
      changedTargets.push(clip);
      if (ownFileChanged && nextOwn != null) {
        files.push({ path: own, text: nextOwn, clipId: clip.id });
      }
      if (styleChanged || ownFileChanged) {
        styles.push({ id: clip.id, style: nextStyle || null, expect: origStyle || null });
      }
      if (motionChanged) {
        motions.push({ id: clip.id, motion: nextMotion });
      }
    }
  }

  if (!changedTargets.length) {
    return { write: { styles: [], files: [] }, changedClipIds: [] };
  }

  const base = colorBase([source.clip, ...changedTargets], text);
  const origin = base[0]!;
  origin.motion = srcMotion;
  origin.props = affectedProps;
  for (const path of [selected.has('filter') && srcFilter?.url, selected.has('lut') && srcLut, srcLutOrigPath]) {
    if (!path || origin.revisions.some(([p]) => p === path)) continue;
    const rev = text.revisions?.get(path);
    if (rev !== undefined) origin.revisions.push([path, rev]);
  }
  for (const entry of base.slice(1)) {
    const target = validTargets.find(t => t.clip.id === entry.id)!;
    entry.motion = target.motion ?? {};
  }
  const write: ColorWrite = {
    base,
    files,
    styles,
    ...(motions.length ? { motions } : {}),
  };
  return { write, changedClipIds: changedTargets.map((c) => c.id) };
}

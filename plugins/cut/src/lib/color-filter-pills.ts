/** Shot corrections follow their clips. Film color layers have their own time and a single span for all steps. */
import { OUTPUT, SDR_INPUT } from 'openfilm/color';
import { orderColorSteps } from 'openfilm/kernel/color-ledger-params';
import type { ColorLayer } from '@openfilm/film/film-doc';

/** The attribute every filter part carries, so the key guard can tell it from a clip. */
export const COLOR_FILTER_UI_ATTR = 'data-color-filter-ui';

export type ColorFilterOrigin = 'agent' | 'user' | 'unknown';

export interface ColorFilterBaseParams {
  adjust?: Record<string, number>;
  curves?: Record<string, unknown>;
  hsl?: Record<string, { hue?: number; saturation?: number; lightness?: number } | null>;
  wheels?: Record<string, unknown>;
  hueCurves?: Record<string, unknown>;
}

/** An entry of the color ledger as GET `/color-filters` returns it (Rust serde camelCase). */
export interface ColorFilterEntry {
  filterId: string;
  layerPath: string;
  label: string;
  origin: ColorFilterOrigin;
  agentId?: string | null;
  presetId?: string | null;
  baseParams?: ColorFilterBaseParams;
  manualZeroKeys?: string[];
  familyId?: string;
  styleClipIds?: string[];
  lockedClipIds?: string[];
  positions?: Record<string, number>;
  amount: number;
  reason?: string | null;
  scopeClipIds: string[];
  disabledClipIds: string[];
  groupScope: 'clip' | 'film';
  editedByPerson: boolean;
  linkedAfterUrls: string[];
  lutSources?: string[];
  paramsDigest?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ColorFilterRemoveClipAction = { kind: 'remove'; filterId: string; clipId: string };
export type ColorFilterRemoveAllAction = { kind: 'remove'; filterId: string; allClips: true };
export type ColorFilterRemoveClipsAction = { kind: 'remove'; filterId: string; clipIds: string[] };
export type ColorFilterRestoreAction = { kind: 'restore'; filterId: string; clipIds: string[] };
export type ColorFilterToggleAction = { kind: 'toggle'; filterId: string; clipId?: string; enabled: boolean };
export type ColorFilterAmountAction = { kind: 'amount'; filterId: string; amount: number };
export type ColorFilterParamGroup = 'adjust' | 'curves';
export type ColorFilterParamValue = number | [number, number][];
export type ColorFilterParamAction = {
  kind: 'adjust-param'; filterId: string; paramGroup: ColorFilterParamGroup; paramKey: string;
  value: ColorFilterParamValue; sourceClipId?: string;
};
export type ColorStepAction = { filterId: string; clipId: string; clipIds?: string[] } & (
  | { kind: 'toggle'; enabled: boolean } | { kind: 'lock'; locked: boolean } | { kind: 'lock-manual' }
  | { kind: 'move'; direction: -1 | 1 } | { kind: 'replace-style'; presetId: string }
);
export type ColorFilterAction =
  | { kind: 'toggle-row'; items: readonly ColorFilterRowToggle[]; receiptOnly?: boolean }
  | ColorFilterRemoveClipAction | ColorFilterRemoveAllAction | ColorFilterRemoveClipsAction
  | ColorFilterRestoreAction | ColorFilterToggleAction | (ColorFilterAmountAction & { clipId?: string; clipIds?: string[] })
  | (ColorFilterParamAction & { clipIds?: string[] }) | ColorStepAction | { kind: 'undo-step'; eventId: string; ifCommitted?: boolean };

/** One filter projected onto one clip: enabled from the chain URL, else disabled from the ledger. */
export interface ClipColorFilter {
  filterId: string;
  entry: ColorFilterEntry;
  enabled: boolean;
  /** Other clips the same filter is attached to (scopeClipIds without this clip). */
  sharedWith: string[];
}

export type EntriesLike = Record<string, ColorFilterEntry> | readonly ColorFilterEntry[] | null | undefined;
export type ChainLookup = ReadonlyMap<string, readonly string[]> | ((clipId: string) => readonly string[] | undefined);

/** The adjust sliders in the editor's order (color, light, colour, print), then any unknown keys. */
export const COLOR_FILTER_ADJUST_ORDER: readonly string[] = [
  'temperature', 'tint', 'exposure', 'contrast', 'soft-contrast', 'highlights', 'shadows', 'whites', 'blacks', 'brilliance', 'saturation', 'vibrance', 'fade',
];

export const COLOR_FILTER_ADJUST_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  temperature: { zh: '色温', en: 'Temp' },
  tint: { zh: '色调', en: 'Tint' },
  exposure: { zh: '曝光', en: 'Exposure' },
  contrast: { zh: '对比度', en: 'Contrast' },
  'soft-contrast': { zh: '柔和对比度', en: 'Soft contrast' },
  highlights: { zh: '高光', en: 'Highlights' },
  shadows: { zh: '阴影', en: 'Shadows' },
  whites: { zh: '白色', en: 'Whites' },
  blacks: { zh: '黑色', en: 'Blacks' },
  brilliance: { zh: '通透', en: 'Brilliance' },
  saturation: { zh: '饱和度', en: 'Saturation' },
  vibrance: { zh: '鲜艳度', en: 'Vibrance' },
  fade: { zh: '褪色', en: 'Fade' },
};

export const COLOR_FILTER_HSL_BANDS: Readonly<Record<string, { zh: string; en: string; dot: string }>> = {
  red: { zh: '红', en: 'Red', dot: '#ef4444' },
  orange: { zh: '橙', en: 'Orange', dot: '#f97316' },
  yellow: { zh: '黄', en: 'Yellow', dot: '#eab308' },
  green: { zh: '绿', en: 'Green', dot: '#22c55e' },
  cyan: { zh: '青', en: 'Cyan', dot: '#06b6d4' },
  blue: { zh: '蓝', en: 'Blue', dot: '#3b82f6' },
  purple: { zh: '紫', en: 'Purple', dot: '#a855f7' },
  magenta: { zh: '品红', en: 'Magenta', dot: '#ec4899' },
};

/** Whether the page's language is Chinese (document root's `lang`, as Studio sets it). */
export function cfLangIsZh(lang: string | null | undefined): boolean {
  return String(lang ?? '').toLowerCase().startsWith('zh');
}

/** Whether the current document is Chinese; safe outside a browser (false). */
export function colorFilterIsZh(): boolean {
  return typeof document !== 'undefined' && cfLangIsZh(document.documentElement?.lang);
}

/** Pick the Chinese or English string for the page's language. */
export function cfPick(zh: string, en: string, zhPage = colorFilterIsZh()): string {
  return zhPage ? zh : en;
}

function entryList(entries: EntriesLike): ColorFilterEntry[] {
  if (!entries) return [];
  return Array.isArray(entries) ? [...entries] : Object.values(entries);
}

function sharedOf(entry: ColorFilterEntry, clipId: string): string[] {
  const scope = Array.isArray(entry.scopeClipIds) ? entry.scopeClipIds : [];
  return scope.filter((id) => id !== clipId);
}

function chainOfLookup(lookup: ChainLookup, clipId: string): readonly string[] {
  if (typeof lookup === 'function') return lookup(clipId) ?? [];
  return lookup.get(clipId) ?? [];
}

/**
 * The filters shown on `clipId` (a video clip's `clipId`, not a TimelineBlock id):
 * 1. entries whose `layerPath` is in the clip's chain, in chain order, enabled (deduped) — the chain URL is the truth;
 * 2. entries whose `scopeClipIds` and `disabledClipIds` both hold the clip and whose URL is absent from the chain,
 *    disabled. Chain URLs with no ledger entry are ignored (no invented pill).
 */
export function projectClipFiltersForClip(
  clipId: string,
  chainUrls: readonly string[] | null | undefined,
  entries: EntriesLike,
): ClipColorFilter[] {
  if (!clipId) return [];
  const list = entryList(entries);
  const byLayer = new Map<string, ColorFilterEntry>();
  for (const entry of list) {
    if (entry && typeof entry.layerPath === 'string') byLayer.set(entry.layerPath, entry);
  }
  const chain = Array.isArray(chainUrls) ? chainUrls : [];
  const seen = new Set<string>();
  const out: ClipColorFilter[] = [];
  for (const url of chain) {
    const entry = byLayer.get(url);
    if (!entry || seen.has(entry.filterId)) continue;
    seen.add(entry.filterId);
    out.push({ filterId: entry.filterId, entry, enabled: true, sharedWith: sharedOf(entry, clipId) });
  }
  for (const entry of list) {
    if (!entry || seen.has(entry.filterId)) continue;
    const scope = Array.isArray(entry.scopeClipIds) ? entry.scopeClipIds : [];
    const disabled = Array.isArray(entry.disabledClipIds) ? entry.disabledClipIds : [];
    if (scope.includes(clipId) && disabled.includes(clipId) && !chain.includes(entry.layerPath)) {
      seen.add(entry.filterId);
      out.push({ filterId: entry.filterId, entry, enabled: false, sharedWith: sharedOf(entry, clipId) });
    }
  }
  return orderColorSteps(out, Object.fromEntries(list.map(e => [e.filterId, e])), clipId);
}

/** A split step retains its family for explicit linking. Never preview a
 * shared path on clips outside the selection, even for a single frame. */
export function colorStepTargets(entry: ColorFilterEntry, entries: Record<string, ColorFilterEntry>, ids: readonly string[]): ColorFilterEntry[] {
  const family = entry.familyId || entry.filterId;
  return Object.values(entries).filter(e => (e.familyId || e.filterId) === family)
    .map(e => ({ ...e, scopeClipIds: e.scopeClipIds.filter(id => ids.includes(id)) }))
    .filter(e => e.scopeClipIds.length > 0);
}

export function stepLocked(targets: readonly ColorFilterEntry[]): boolean {
  return targets.some(e => e.scopeClipIds.some(id => e.lockedClipIds?.includes(id)));
}

export type ColorFilterBadgeKind = 'ai' | 'ai-edited' | 'user' | 'unknown';

export interface ColorFilterBadgeInfo {
  kind: ColorFilterBadgeKind;
  text: string;
  /** Cyan thin border + ✦ (origin 'agent'). */
  agent: boolean;
  /** Amber dot for a hand-edited AI filter. */
  amberDot: boolean;
  /** Disabled: 0.45 opacity + diagonal light stripes (no line-through). */
  disabled: boolean;
  opacity: number;
  stripes: boolean;
}

/** The badge a filter pill shows (contract §1): AI / AI·已手调 / 人工 / 滤镜, and the disabled look. */
export function filterBadge(
  entry: Pick<ColorFilterEntry, 'origin' | 'editedByPerson'>,
  enabled = true,
): ColorFilterBadgeInfo {
  const origin = entry.origin === 'agent' || entry.origin === 'user' ? entry.origin : 'unknown';
  const kind: ColorFilterBadgeKind = origin === 'agent' ? (entry.editedByPerson ? 'ai-edited' : 'ai') : origin === 'user' ? 'user' : 'unknown';
  const text = kind === 'ai' ? 'AI' : kind === 'ai-edited' ? 'AI·已手调' : kind === 'user' ? '人工' : '滤镜';
  return { kind, text, agent: origin === 'agent', amberDot: kind === 'ai-edited', disabled: !enabled, opacity: enabled ? 1 : 0.45, stripes: !enabled };
}

export interface ColorFilterChip {
  kind: 'adjust' | 'hsl' | 'curves' | 'preset';
  key: string;
  label: string;
  text: string;
  dot?: string;
}

function signed(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  if (Math.abs(rounded) < 1e-9) return '0';
  const text = Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toFixed(2)));
  return rounded > 0 ? `+${text}` : text;
}

/** Parameter chips for a filter card: active and manually zeroed adjust items, non-zero HSL bands as dots, curve point count, presetId. */
export function paramChips(entry: Pick<ColorFilterEntry, 'baseParams' | 'presetId' | 'manualZeroKeys'>, zh = true): ColorFilterChip[] {
  const out: ColorFilterChip[] = [];
  const params = entry.baseParams;
  if (params && typeof params === 'object') {
    if (params.adjust && typeof params.adjust === 'object') {
      const keys = [...COLOR_FILTER_ADJUST_ORDER, ...Object.keys(params.adjust).filter((k) => !COLOR_FILTER_ADJUST_ORDER.includes(k))];
      const seenKeys = new Set<string>();
      for (const key of keys) {
        if (seenKeys.has(key) || !(key in params.adjust)) continue;
        seenKeys.add(key);
        const value = Number(params.adjust[key]);
        if (!Number.isFinite(value) || (Math.abs(value) < 1e-9 && !entry.manualZeroKeys?.includes(key))) continue;
        const names = COLOR_FILTER_ADJUST_LABELS[key];
        const label = names ? (zh ? names.zh : names.en) : key;
        out.push({ kind: 'adjust', key, label, text: `${label} ${signed(value)}` });
      }
    }
    if (params.hsl && typeof params.hsl === 'object') {
      for (const [band, props] of Object.entries(params.hsl)) {
        if (!props || typeof props !== 'object') continue;
        const active = (['hue', 'saturation', 'lightness'] as const).some((k) => {
          const value = Number(props[k]);
          return Number.isFinite(value) && Math.abs(value) >= 1e-9;
        });
        if (!active) continue;
        const names = COLOR_FILTER_HSL_BANDS[band];
        out.push({ kind: 'hsl', key: band, label: names ? (zh ? names.zh : names.en) : band, text: names ? (zh ? names.zh : names.en) : band, dot: names?.dot ?? '#888888' });
      }
    }
    if (params.curves && typeof params.curves === 'object') {
      let points = 0;
      for (const pts of Object.values(params.curves)) {
        if (Array.isArray(pts)) points += pts.length;
      }
      if (points > 0) out.push({ kind: 'curves', key: 'curves', label: zh ? '曲线' : 'Curves', text: zh ? `曲线 ${points} 点` : `Curves ${points} pts` });
    }
  }
  if (entry.presetId) out.push({ kind: 'preset', key: String(entry.presetId), label: zh ? '预设' : 'Preset', text: zh ? `预设 ${entry.presetId}` : `Preset ${entry.presetId}` });
  return out;
}

export function shotMarkers(blocks: readonly { id: string; clipId?: string }[], chains: ChainLookup, entries: EntriesLike) {
  const markers = new Map<string, ClipColorFilter[]>();
  for (const block of blocks) {
    if (!block.clipId) continue;
    const chain = chainOfLookup(chains, block.clipId);
    const filters = projectClipFiltersForClip(block.clipId, chain, entries);
    if (filters.length || chain.some(url => url !== SDR_INPUT && url !== OUTPUT)) markers.set(block.id, filters);
  }
  return markers;
}

/** Lowest free lane first. The document order, and therefore the processing order, never changes here. */
export function colorLayerRows(layers: readonly ColorLayer[]): ColorLayer[][] {
  const rows: ColorLayer[][] = [];
  for (const layer of layers) {
    const free = rows.find(row => row.every(other => other.endMs <= layer.startMs || other.startMs >= layer.endMs));
    if (free) free.push(layer);
    else rows.push([layer]);
  }
  return rows.map(row => row.sort((a, b) => a.startMs - b.startMs));
}

export type ColorDrag = 'start' | 'end' | 'move';
export function dragColorLayer(layer: ColorLayer, edge: ColorDrag, delta: number, duration: number, fps: number): ColorLayer {
  const { startMs, endMs } = layer;
  const frame = 1000 / Math.max(1, fps);
  const min = Math.max(1, Math.floor(frame));
  // Never round a fractional boundary past the first frame it should affect.
  const snap = (time: number) => Math.floor(Math.round(time / frame) * frame + 1e-6);
  const last = Math.round(duration);
  if (edge === 'start') return { ...layer, startMs: Math.max(0, Math.min(endMs - min, snap(startMs + delta))) };
  if (edge === 'end') return { ...layer, endMs: Math.max(startMs + min, Math.min(last, snap(endMs + delta))) };
  const shift = Math.max(-startMs, Math.min(last - endMs, snap(startMs + delta) - startMs));
  return { ...layer, startMs: startMs + shift, endMs: endMs + shift };
}

export interface RowColorFilterItem {
  blockId: string;
  clipId: string;
  filter: ClipColorFilter;
}

/** All filter items of a row's clips (for the row head's eye toggle). */
export function rowColorFilterItems(
  blocks: readonly { id: string; clipId?: string }[],
  chains: ChainLookup,
  entries: EntriesLike,
): RowColorFilterItem[] {
  const out: RowColorFilterItem[] = [];
  for (const block of blocks) {
    if (!block || !block.clipId) continue;
    for (const filter of projectClipFiltersForClip(block.clipId, chainOfLookup(chains, block.clipId), entries)) {
      out.push({ blockId: block.id, clipId: block.clipId, filter });
    }
  }
  return out;
}

/** Whether a row has ledger-backed shot corrections. */
export function rowHasColorFilters(blocks: readonly { clipId?: string }[], chains: ChainLookup, entries: EntriesLike): boolean {
  for (const block of blocks) {
    if (!block?.clipId) continue;
    if (projectClipFiltersForClip(block.clipId, chainOfLookup(chains, block.clipId), entries).length) return true;
  }
  return false;
}

/** What a row's eye button does: all enabled → disable all; anything disabled → enable all. */
export function rowBulkToggleEnabled(filters: readonly Pick<ClipColorFilter, 'enabled'>[]): boolean {
  return !filters.every((f) => f.enabled);
}

export interface ColorFilterRowToggle {
  filterId: string;
  clipId: string;
  enabled: boolean;
}

/** Keep already enabled clips out of the undo step when turning a mixed row on. */
export function rowBulkToggleActions(items: readonly RowColorFilterItem[]): ColorFilterRowToggle[] {
  const enabled = rowBulkToggleEnabled(items.map(item => item.filter));
  return items.filter(item => item.filter.enabled !== enabled).map(({ clipId, filter }) => ({ filterId: filter.filterId, clipId, enabled }));
}

export interface ColorFilterRemoveResult {
  affectedClipIds: string[];
  remainingClipIds: string[];
}

/** Only the latest preview of a gesture can be cancelled, without a ledger write. */
type PreviewHandle = { current: (() => void) | null };

/** What a filter pill, card or menu can do; made in ProjectView (POST + undo step + refresh) and passed down. */
export interface ColorFilterActions {
  toggle: (entry: ColorFilterEntry, clipId: string, enabled: boolean) => Promise<boolean>;
  step: (action: ColorStepAction, label: string) => Promise<boolean>;
  setAmount: (entry: ColorFilterEntry, clipId: string, amount: number, targets: ColorFilterEntry[], preview?: boolean | PreviewHandle) => Promise<boolean>;
  removeClip: (entry: ColorFilterEntry, clipId: string) => Promise<ColorFilterRemoveResult | null>;
  removeAll: (entry: ColorFilterEntry) => Promise<boolean>;
  toggleRow: (items: readonly ColorFilterRowToggle[]) => Promise<void>;
  /** Manual numeric adjust or curve parameter edit on the card; records into ledger and syncs to agent. */
  setParam?: (entry: ColorFilterEntry, clipId: string, paramGroup: ColorFilterParamGroup, paramKey: string, value: ColorFilterParamValue, opts?: { recordUndo?: boolean; fromValue?: ColorFilterParamValue; trailing?: boolean; targets?: ColorFilterEntry[]; preview?: PreviewHandle }) => Promise<boolean>;
  notify: (message: string, kind?: 'info' | 'error') => void;
}

/** What Timeline needs to draw the color strip: ledger entries, clip chains and the action host. */
export interface TimedColors {
  layers: ColorLayer[];
  rows: ColorLayer[][];
  selected?: string;
  select: (id: string | null) => void;
  add: () => void;
  preview: (draft: ColorLayer | null) => void;
  save: (from: ColorLayer, to: ColorLayer | null) => Promise<void>;
}

export interface ColorFilterTrackView {
  timed: TimedColors;
  inspectShot: () => void;
  entries: Record<string, ColorFilterEntry>;
  clipChains: ReadonlyMap<string, readonly string[]>;
  actions: ColorFilterActions;
}

/* ── action builders (remove only-current vs all clips must not blur) ── */

export function toggleAction(filterId: string, clipId: string | undefined, enabled: boolean): ColorFilterToggleAction {
  return clipId === undefined ? { kind: 'toggle', filterId, enabled } : { kind: 'toggle', filterId, clipId, enabled };
}

export function amountAction(filterId: string, amount: number): ColorFilterAmountAction {
  return { kind: 'amount', filterId, amount };
}

/** Same signed formatting paramChips uses on its text (shared so live draft chip text never drifts). */
export function signedParamNumber(value: number): string {
  return signed(value);
}

export function adjustParamAction(filterId: string, paramGroup: ColorFilterParamGroup, paramKey: string, value: ColorFilterParamValue, sourceClipId?: string): ColorFilterParamAction {
  const v: ColorFilterParamValue = Array.isArray(value) ? value.map((p) => [Number(p[0]), Number(p[1])] as [number, number]) : Number(value);
  return { kind: 'adjust-param', filterId, paramGroup, paramKey, value: v, ...(sourceClipId ? { sourceClipId } : {}) };
}

/** Remove only from one clip (`clipId`, no `allClips`); the other clips keep it. */
export function removeClipAction(filterId: string, clipId: string): ColorFilterRemoveClipAction {
  return { kind: 'remove', filterId, clipId };
}

/** Remove from every clip carrying it. */
export function removeAllAction(filterId: string): ColorFilterRemoveAllAction {
  return { kind: 'remove', filterId, allClips: true };
}

/** Remove from an explicit set of clips (undo of a restore). */
export function removeClipsAction(filterId: string, clipIds: readonly string[]): ColorFilterRemoveClipsAction {
  return { kind: 'remove', filterId, clipIds: [...clipIds] };
}

/** Put the filter's layer URL back into these clips (undo of a remove). */
export function restoreAction(filterId: string, clipIds: readonly string[]): ColorFilterRestoreAction {
  return { kind: 'restore', filterId, clipIds: [...clipIds] };
}

/* ── keyboard guard (Delete / Backspace in a filter UI never deletes clips) ── */

/** Whether `target` is (or is inside) a color filter part marked `[data-color-filter-ui]`. */
export function isColorFilterFocusTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false;
  const closest = (target as { closest?: unknown }).closest;
  if (typeof closest !== 'function') return false;
  try {
    return Boolean((closest as (selector: string) => unknown).call(target, `[${COLOR_FILTER_UI_ATTR}]`));
  } catch {
    return false;
  }
}

/** True when the key would remove a clip but belongs to a filter pill, card, menu or dot. */
export function shouldBlockColorFilterKey(target: EventTarget | null | undefined, key: string, action?: string | null): boolean {
  if (key !== 'Delete' && key !== 'Backspace' && action !== 'remove' && action !== 'ripple-delete') return false;
  return isColorFilterFocusTarget(target);
}

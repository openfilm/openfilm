/** Shot corrections are edited in the inspector. The marker also retains the legacy context actions. */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Blend, ChevronRight, Eye, EyeOff, Link2, Lock, LockOpen, Sparkles, Trash2, X } from 'lucide-react';
import { ADJUST_RANGE, OFFICIAL_LOOKS, type Points } from 'openfilm/color';
import { hasFixedCtfStrength } from 'openfilm/kernel/color-ledger-params';
import { CurveEditor } from '../adjust/CurveEditor';
import { SliderField } from './inspector-fields';

import {
  COLOR_FILTER_ADJUST_LABELS, colorStepTargets, stepLocked, cfPick, colorFilterIsZh, filterBadge, paramChips, projectClipFiltersForClip, rowBulkToggleActions, signedParamNumber,
  type ClipColorFilter, type ColorFilterActions, type ColorFilterTrackView, type ColorFilterChip, type ColorFilterEntry, type ColorFilterParamGroup, type ColorFilterParamValue, type ColorFilterRemoveResult,
  type RowColorFilterItem,
} from '../lib/color-filter-pills';

export type ColorFilterOverlay =
  | { kind: 'card'; filterId: string; clipId: string; x: number; y: number; anchorTop?: number }
  | { kind: 'list'; clipId: string; x: number; y: number }
  | { kind: 'menu'; filterId: string; clipId: string; x: number; y: number };

/** Anchor a card or list under a pill / dot element. */
export function overlayAtElement(el: Element, kind: 'card' | 'list', filterId: string, clipId: string): ColorFilterOverlay {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.bottom;
  return kind === 'card' ? { kind: 'card', filterId, clipId, x, y, anchorTop: r.top } : { kind: 'list', clipId, x, y };
}

/** A right-click menu at the pointer. */
export function overlayMenuAt(event: { clientX: number; clientY: number }, filterId: string, clipId: string): ColorFilterOverlay {
  return { kind: 'menu', filterId, clipId, x: event.clientX, y: event.clientY };
}

function swallowDeleteKey(e: React.KeyboardEvent): boolean {
  if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
  e.preventDefault();
  e.stopPropagation();
  (e.nativeEvent as KeyboardEvent | undefined)?.stopImmediatePropagation?.();
  return true;
}

/** Esc / press elsewhere closes a popover, as components/TimelineMarkers.tsx's card does. */
function usePopoverLifecycle(box: React.RefObject<HTMLElement | null>, onClose: () => void, embedded = false): void {
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;
  React.useEffect(() => {
    if (embedded) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) closeRef.current(); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [box, embedded]);
}

function clampAmount(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.01, Math.min(1, n));
}

const CARD_WIDTH = 346;
const CARD_MARGIN = 8;
const CARD_ANCHOR_GAP = 6;

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function cardSizeLimits(vw: number, vh: number): { width: number; maxHeight: number } {
  return {
    width: Math.max(120, Math.min(CARD_WIDTH, vw - CARD_MARGIN * 2)),
    maxHeight: Math.max(100, vh - CARD_MARGIN * 2),
  };
}

/** Initial spot for the card: under the anchor if it fits, else above it, else fitted inside the window. */
function placeCardNearAnchor(x: number, y: number, anchorTop: number | undefined, height: number, vw: number, vh: number): { left: number; top: number } {
  const { width, maxHeight } = cardSizeLimits(vw, vh);
  const h = Math.min(height, maxHeight);
  const left = clampNumber(Math.round(x - width / 2), CARD_MARGIN, vw - CARD_MARGIN - width);
  const belowTop = y + CARD_ANCHOR_GAP;
  const topAnchor = typeof anchorTop === 'number' && Number.isFinite(anchorTop) ? anchorTop : y - 28;
  if (belowTop + h <= vh - CARD_MARGIN) return { left, top: belowTop };
  const aboveTop = topAnchor - CARD_ANCHOR_GAP - h;
  if (aboveTop >= CARD_MARGIN) return { left, top: aboveTop };
  return { left, top: clampNumber(belowTop, CARD_MARGIN, vh - CARD_MARGIN - h) };
}

function BadgeChips({ entry, enabled, variant = 'default' }: { entry: ColorFilterEntry; enabled: boolean; variant?: 'default' | 'card' }) {
  const badge = filterBadge(entry, enabled);
  if (variant === 'card') {
    return (
      <span
        data-color-filter-badge={badge.kind}
        className="inline-flex h-[18px] shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-[10px] font-medium leading-none"
        style={{ background: badge.agent ? 'var(--accent-soft)' : 'var(--bg-field)', color: badge.agent ? 'var(--accent)' : 'var(--text-muted)' }}
      >
        {badge.agent ? <Sparkles size={11} aria-hidden /> : null}
        {badge.amberDot ? <span className="inline-block h-[5px] w-[5px] rounded-full" style={{ background: '#f59e0b' }} aria-hidden /> : null}
        {badge.text}
      </span>
    );
  }
  return (
    <span
      data-color-filter-badge={badge.kind}
      className="inline-flex shrink-0 items-center gap-[2px] rounded-[3px] px-1 py-[1px] text-[9px] font-semibold leading-none"
      style={{ background: 'rgba(0,0,0,.32)', color: '#fff' }}
    >
      {badge.agent ? <Sparkles size={8} aria-hidden className="text-[#67e8f9]" /> : null}
      {badge.amberDot ? <span className="inline-block h-[6px] w-[6px] rounded-full" style={{ background: '#f59e0b' }} aria-hidden /> : null}
      {badge.text}
    </span>
  );
}

export function ShotRowToggle({ lane, items, locked, actions }: {
  lane: string; items: readonly RowColorFilterItem[]; locked?: boolean; actions: ColorFilterActions;
}) {
  if (!items.length) return null;
  const allOn = items.every(item => item.filter.enabled);
  const title = allOn ? cfPick('停用本行镜头校色', 'Disable shot corrections on this row') : cfPick('启用本行镜头校色', 'Enable shot corrections on this row');
  return <button type="button" data-color-filter-ui="" data-color-filter-head-toggle={lane} data-color-filter-head-state={allOn ? 'on' : 'off'}
    className="grid h-4 w-5 place-items-center rounded hover:bg-[var(--bg-hover)] disabled:opacity-40" aria-label={title} title={title} disabled={locked}
    onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); void actions.toggleRow(rowBulkToggleActions(items)); }}>
    {allOn ? <Blend size={12} /> : <EyeOff size={12} />}
  </button>;
}

export function ShotMarker({ clipId, filters, width, height, bottom, interactive, onInspect, onMenu }: {
  clipId: string; filters: ClipColorFilter[]; width: number; height: number; bottom: number; interactive: boolean;
  onInspect: () => void; onMenu: (e: React.MouseEvent) => void;
}) {
  const label = cfPick('镜头校色', 'Shot color');
  const wide = height >= 10 && width >= (colorFilterIsZh() ? 44 : 52);
  const size = Math.min(10, width, height);
  const modified = (e: React.MouseEvent) => e.altKey || e.shiftKey || e.ctrlKey || e.metaKey;
  return (
    <button type="button" data-color-filter-ui="" data-shot-grade={clipId} disabled={!interactive}
      aria-label={label} title={label} className="absolute inset-x-0 flex items-center overflow-hidden"
      style={{ height, bottom, background: '#255862', color: '#98f5dc', justifyContent: wide ? 'flex-start' : 'center',
        paddingLeft: wide ? 5 : 0, pointerEvents: interactive ? 'auto' : 'none', opacity: filters.length && filters.every(f => !f.enabled) ? 0.55 : 1 }}
      onPointerDown={e => { if (!modified(e)) e.stopPropagation(); }} onDoubleClick={e => e.stopPropagation()}
      onClick={e => { e.stopPropagation(); if (!modified(e)) onInspect(); }}
      onContextMenu={e => { if (filters.length) { e.preventDefault(); e.stopPropagation(); onMenu(e); } }}>
      <span data-zoom-keep="" className="pointer-events-none flex shrink-0 items-center gap-[3px]" style={{ transformOrigin: wide ? 'left' : 'center' }}>
        <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden><path fill="currentColor" d="M0 1h6V0h2v1h2v1H8v1H6V2H0zm0 3.5h2v-1h2v1h6v1H4v1H2v-1H0zM0 8h6V7h2v1h2v1H8v1H6V9H0z" /></svg>
        {wide ? <span className="whitespace-nowrap text-[10px] font-medium leading-[12px] tracking-[.02em] text-[#c0f7e7]">{cfPick('校色', 'Grade')}</span> : null}
      </span>
    </button>
  );
}

/** The same step controls and provenance as the legacy popover, scoped to the selected shot. */
export function ShotFilterSteps({ clipId, track }: { clipId: string; track: ColorFilterTrackView }) {
  const [picked, setPicked] = React.useState<string | null>(null);
  const filters = projectClipFiltersForClip(clipId, track.clipChains.get(clipId), track.entries);
  const current = filters.find(f => (f.entry.familyId || f.filterId) === picked) ?? filters[0];
  if (!current) return null;
  return <ColorFilterCard key={clipId} embedded entry={current.entry} filter={current} clipId={clipId}
    filters={filters} entries={track.entries} onSelect={id => setPicked(track.entries[id]?.familyId || id)}
    x={0} y={0} actions={track.actions} onClose={() => setPicked(null)} onRemoved={(entry, result) => {
      if (result.remainingClipIds.length) window.dispatchEvent(new CustomEvent('of:color-filter-remaining', { detail: {
        filterId: entry.filterId, label: entry.label, count: result.remainingClipIds.length, entry,
      } }));
    }} />;
}

const ADJUST_RANGES = ADJUST_RANGE as Readonly<Record<string, { min: number; max: number; step: number }>>;
const PARAM_CURVE_CHANNELS = ['master', 'red', 'green', 'blue'] as const;
type ParamCurveChannel = (typeof PARAM_CURVE_CHANNELS)[number];

function isPointsArray(v: unknown): v is Points {
  return Array.isArray(v) && v.length >= 2 && v.every((p) => Array.isArray(p) && p.length === 2 && typeof p[0] === 'number' && Number.isFinite(p[0]) && typeof p[1] === 'number' && Number.isFinite(p[1]));
}

function editableCurveChannels(entry: ColorFilterEntry): ParamCurveChannel[] {
  const curves = entry.baseParams?.curves;
  if (!curves || typeof curves !== 'object') return [];
  return PARAM_CURVE_CHANNELS.filter((k) => isPointsArray(curves[k]));
}

function chipIsParamEditable(entry: ColorFilterEntry, chip: ColorFilterChip): boolean {
  if (chip.kind === 'adjust') return Object.prototype.hasOwnProperty.call(ADJUST_RANGES, chip.key);
  if (chip.kind === 'curves') return editableCurveChannels(entry).length > 0;
  return false;
}

function chipDomKey(chip: ColorFilterChip): string {
  return chip.kind === 'adjust' ? `adjust:${chip.key}` : chip.kind === 'curves' ? 'curves' : `${chip.kind}:${chip.key}`;
}

function snapAdjustValue(key: string, raw: number): number {
  const r = ADJUST_RANGES[key];
  if (!r || !Number.isFinite(raw)) return Number(raw) || 0;
  const snapped = Math.round(raw / r.step) * r.step;
  const clean = Math.round(snapped * 10000) / 10000;
  return Math.min(r.max, Math.max(r.min, clean));
}

function StepAmount({ entry, clipId, selected, disabled, targets, actions, active, onActivate }: {
  entry: ColorFilterEntry; clipId: string; selected: boolean; disabled: boolean; targets: ColorFilterEntry[]; onActivate: () => void;
  actions: ColorFilterActions; active: React.MutableRefObject<boolean>;
}) {
  const zh = colorFilterIsZh();
  const fixed = targets.some(hasFixedCtfStrength);
  const reasonId = React.useId();
  const label = cfPick('强度', 'Strength', zh);
  const value = Math.round(clampAmount(entry.amount) * 100);
  const [draft, setDraft] = React.useState<number | null>(null);
  const preview = React.useRef<(() => void) | null>(null);
  React.useEffect(() => { if (!preview.current) setDraft(null); }, [value, entry.filterId]);
  const cancel = () => {
    active.current = false;
    preview.current?.();
    preview.current = null;
    setDraft(null);
  };
  React.useEffect(() => () => {
    if (preview.current) { preview.current(); active.current = false; }
  }, []);
  return (
    <div data-color-step-strength="" onFocusCapture={onActivate}
      onPointerDownCapture={e => {
        if (disabled || fixed || e.button !== 0) return;
        // Commit a typed value before replacing the old family's parameter editor.
        const previous = document.activeElement;
        if (!selected && previous instanceof HTMLInputElement && previous.closest('[data-color-filter-param-editor]')) previous.blur();
        onActivate();
      }}>
      <SliderField coalesceClicks label={label} value={draft ?? value} min={1} max={100} neutral={100} unit="%" disabled={disabled || fixed}
        rangeAttrs={{ 'data-color-step-amount': entry.filterId, 'data-color-filter-amount': selected ? '' : undefined,
          'aria-label': `${entry.label} · ${label}`, 'aria-describedby': fixed ? reasonId : undefined }}
        valueAttrs={{ 'data-color-filter-amount-value': selected ? '' : undefined }}
        onPreview={n => {
          active.current = true;
          setDraft(Math.round(n));
          void actions.setAmount(entry, clipId, Math.round(n) / 100, targets, preview);
        }}
        onCommit={n => {
          const next = Math.round(n);
          if (next === value) { cancel(); return; }
          active.current = false;
          preview.current = null;
          setDraft(next);
          void actions.setAmount(entry, clipId, next / 100, targets).then(ok => {
            if (!ok && !preview.current) setDraft(null);
          });
        }} onRevert={cancel} />
      {fixed ? (
        <div id={reasonId} className="pb-1.5 text-[10px] text-[var(--text-muted)]">
          {cfPick('外链 CTF 滤镜没有可调参数，无法调整强度。', 'This linked CTF has no adjustable parameters, so its strength is fixed.', zh)}
        </div>
      ) : null}
    </div>
  );
}

function StepParameters({ entry, filter, clipId, actions, targets, active }: {
  entry: ColorFilterEntry; filter: ClipColorFilter; clipId: string; actions: ColorFilterActions;
  targets: ColorFilterEntry[]; active: React.MutableRefObject<boolean>;
}) {
  const zh = colorFilterIsZh();
  const targetRef = React.useRef(targets);
  targetRef.current = targets;
  const locked = stepLocked(targets);
  const canSetParam = !locked && filter.enabled && typeof actions.setParam === 'function';
  const [openParamKey, setOpenParamKey] = React.useState<string | null>(null);
  const [keepAdjustKeys, setKeepAdjustKeys] = React.useState<string[]>([]);
  const [activeCurveCh, setActiveCurveCh] = React.useState<string>('master');
  const [paramDraft, setParamDraft] = React.useState<{ group: ColorFilterParamGroup; key: string; value: ColorFilterParamValue } | null>(null);
  const liveActionsRef = React.useRef(actions);
  liveActionsRef.current = actions;
  const entryRef = React.useRef(entry);
  entryRef.current = entry;
  const numSessionStartRef = React.useRef<number | null>(null);
  const numLatestRef = React.useRef<number | null>(null);
  const numTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const numNextPreviewAtRef = React.useRef(0);
  const numDirectionRef = React.useRef(0);
  const numTouchedRef = React.useRef(false);
  const numEditKeyRef = React.useRef('');
  const numPreview = React.useRef<(() => void) | null>(null);
  const curveSessionStartRef = React.useRef<Points | null>(null);
  const curveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const curveLastSentAtRef = React.useRef(0);
  const curveLatestRef = React.useRef<{ ch: string; pts: Points } | null>(null);
  const curvePendingRef = React.useRef<{ ch: string; pts: Points } | null>(null);

  React.useEffect(() => () => {
    if (numTimerRef.current !== null) clearTimeout(numTimerRef.current);
    if (curveTimerRef.current !== null) clearTimeout(curveTimerRef.current);
    if (numTouchedRef.current) finishNumSession(false);
    const curve = curveLatestRef.current;
    if (curve && curveSessionStartRef.current) curveCommitChange(curve.ch, curveSessionStartRef.current, curve.pts);
    active.current = false;
  }, []);

  React.useEffect(() => {
    setParamDraft((d) => {
      if (!d) return null;
      const cur = d.group === 'adjust' ? Number(entry.baseParams?.adjust?.[d.key] ?? 0) : (entry.baseParams?.curves?.[d.key] ?? null);
      return JSON.stringify(cur) === JSON.stringify(d.value) ? null : d;
    });
  }, [entry.baseParams]);

  const chips = React.useMemo(() => {
    const base = paramChips(entry, zh);
    const out: ColorFilterChip[] = base.map((c) => ({ ...c }));
    for (const key of keepAdjustKeys) {
      if (out.some((c) => c.kind === 'adjust' && c.key === key)) continue;
      const v = entry.baseParams?.adjust?.[key];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      const names = COLOR_FILTER_ADJUST_LABELS[key];
      const label = names ? (zh ? names.zh : names.en) : key;
      const chip: ColorFilterChip = { kind: 'adjust', key, label, text: `${label} ${signedParamNumber(v)}` };
      let at = -1;
      out.forEach((c, i) => { if (c.kind === 'adjust') at = i; });
      out.splice(at + 1, 0, chip);
    }
    return out;
  }, [entry, zh, keepAdjustKeys]);

  const clearTimers = () => {
    if (numTimerRef.current !== null) { clearTimeout(numTimerRef.current); numTimerRef.current = null; }
    if (curveTimerRef.current !== null) { clearTimeout(curveTimerRef.current); curveTimerRef.current = null; }
    curvePendingRef.current = null;
    active.current = false;
  };

  const closeParamEditor = () => {
    if (numSessionStartRef.current !== null) finishNumSession();
    clearTimers();
    setOpenParamKey(null);
    setParamDraft(null);
  };

  const toggleParamChip = (chip: ColorFilterChip) => {
    if (!canSetParam || !chipIsParamEditable(entry, chip)) return;
    const dk = chipDomKey(chip);
    if (openParamKey === dk) { closeParamEditor(); return; }
    clearTimers();
    numSessionStartRef.current = null;
    curveSessionStartRef.current = null;
    setParamDraft(null);
    if (chip.kind === 'adjust') setKeepAdjustKeys((prev) => (prev.includes(chip.key) ? prev : [...prev, chip.key]));
    if (chip.kind === 'curves') {
      const chs = editableCurveChannels(entry);
      setActiveCurveCh((prev) => (chs.includes(prev as ParamCurveChannel) ? prev : (chs[0] || 'master')));
    }
    setOpenParamKey(dk);
  };

  const dispatchLiveParam = (group: ColorFilterParamGroup, key: string, value: ColorFilterParamValue, trailing = false) => {
    const fn = liveActionsRef.current.setParam;
    if (fn) void Promise.resolve(fn(entryRef.current, clipId, group, key, value, { recordUndo: false, trailing, targets: targetRef.current, preview: group === 'adjust' ? numPreview : undefined })).then(() => {}, () => {});
  };

  const sendParamAction = (group: ColorFilterParamGroup, key: string, value: ColorFilterParamValue, opts: { recordUndo?: boolean; fromValue?: ColorFilterParamValue }) => {
    const fn = liveActionsRef.current.setParam;
    if (!fn) return;
    const clearDraftOnFail = () => setParamDraft((d) => (d && d.group === group && d.key === key ? null : d));
    void Promise.resolve(fn(entryRef.current, clipId, group, key, value, { ...opts, targets: targetRef.current })).then((ok) => { if (!ok) clearDraftOnFail(); }, clearDraftOnFail);
  };

  const scheduleNumLive = (key: string, next: number) => {
    numEditKeyRef.current = key;
    setParamDraft({ group: 'adjust', key, value: next });
    // A reversal must invalidate the in-flight preview before the next throttle tick.
    const previous = numLatestRef.current ?? numSessionStartRef.current ?? next;
    const direction = Math.sign(next - previous);
    // A small first move can have the same sign as the jump to the opposite
    // endpoint. Don't let the throttle merge that jump into the return trip.
    const distance = Math.abs(previous - (numSessionStartRef.current ?? previous));
    const jumped = distance > 0 && Math.abs(next - previous) > Math.max(2 * distance, Math.abs(previous) / 2);
    const reversed = numTouchedRef.current && direction * numDirectionRef.current < 0;
    if (direction) numDirectionRef.current = direction;
    numLatestRef.current = next;
    active.current = numTouchedRef.current = true;
    const now = Date.now();
    const interval = 100;
    // With sparse input, dispatch after 64 ms instead of waiting for another move.
    // With a timer pending, prefer the latest pointer sample within one frame of the tick.
    const lead = numTimerRef.current === null ? 36 : 16;
    if (reversed || jumped || now >= numNextPreviewAtRef.current - lead) {
      if (numTimerRef.current !== null) { clearTimeout(numTimerRef.current); numTimerRef.current = null; }
      // After a reversal the worker may have to finish the superseded bake first.
      numNextPreviewAtRef.current = now + (reversed ? 150 : interval);
      dispatchLiveParam('adjust', key, next);
      return;
    }
    if (numTimerRef.current !== null) return;
    // Give the next real input a chance to replace this queued sample. A timer
    // firing mid-drag on every tick would turn continuous movement into flushes.
    const wait = Math.max(interval, numNextPreviewAtRef.current - now);
    numTimerRef.current = setTimeout(() => {
      numTimerRef.current = null;
      numNextPreviewAtRef.current = Date.now() + interval;
      if (numLatestRef.current !== null) dispatchLiveParam('adjust', key, numLatestRef.current, true);
    }, wait);
  };

  function finishNumSession(commit = true) {
    const startV = numSessionStartRef.current;
    if (startV === null) return;
    if (numTimerRef.current !== null) { clearTimeout(numTimerRef.current); numTimerRef.current = null; }
    const key = numEditKeyRef.current;
    const finalV = numLatestRef.current ?? startV;
    const touched = numTouchedRef.current;
    numSessionStartRef.current = null;
    numLatestRef.current = null;
    active.current = numTouchedRef.current = false;
    numNextPreviewAtRef.current = 0;
    numDirectionRef.current = 0;
    if (!commit || finalV === startV) {
      numPreview.current?.();
      setParamDraft(null);
    } else if (touched && key) {
      sendParamAction('adjust', key, finalV, { recordUndo: true, fromValue: startV });
    }
    numPreview.current = null;
  }

  const curvePreviewChange = (ch: string, basePts: Points, nextPts: Points) => {
    active.current = true;
    if (curveSessionStartRef.current === null) curveSessionStartRef.current = basePts.map((p) => [p[0], p[1]] as [number, number]);
    setParamDraft({ group: 'curves', key: ch, value: nextPts });
    curveLatestRef.current = curvePendingRef.current = { ch, pts: nextPts };
    const now = Date.now();
    if (curveTimerRef.current === null && now - curveLastSentAtRef.current >= 85) {
      curveLastSentAtRef.current = now;
      curvePendingRef.current = null;
      dispatchLiveParam('curves', ch, nextPts);
      return;
    }
    if (curveTimerRef.current !== null) return;
    const wait = Math.max(20, 85 - (now - curveLastSentAtRef.current));
    curveTimerRef.current = setTimeout(() => {
      curveTimerRef.current = null;
      curveLastSentAtRef.current = Date.now();
      const pend = curvePendingRef.current;
      curvePendingRef.current = null;
      if (pend) dispatchLiveParam('curves', pend.ch, pend.pts);
    }, wait);
  };

  const curveCommitChange = (ch: string, basePts: Points, nextPts: Points) => {
    active.current = false;
    if (curveTimerRef.current !== null) { clearTimeout(curveTimerRef.current); curveTimerRef.current = null; }
    curvePendingRef.current = null;
    const startPts = curveSessionStartRef.current ?? basePts.map((p) => [p[0], p[1]] as [number, number]);
    curveSessionStartRef.current = null;
    setParamDraft(JSON.stringify(startPts) === JSON.stringify(nextPts) ? null : { group: 'curves', key: ch, value: nextPts });
    sendParamAction('curves', ch, nextPts, { recordUndo: true, fromValue: startPts });
  };

  const activeEditChip = canSetParam && openParamKey ? chips.find((c) => chipDomKey(c) === openParamKey && chipIsParamEditable(entry, c)) ?? null : null;
  return (
    <>
      {chips.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-[10px] font-medium leading-[14px] text-[var(--text-muted)]">{cfPick('参数', 'Parameters', zh)}</span>
          <div className="flex flex-wrap gap-1.5" data-color-filter-chips="">
            {chips.map((chip) => {
              const editable = canSetParam && chipIsParamEditable(entry, chip);
              const dk = chipDomKey(chip);
              const isOpen = editable && openParamKey === dk;
              let text = chip.text;
              if (paramDraft && paramDraft.group === 'adjust' && chip.kind === 'adjust' && paramDraft.key === chip.key) {
                text = `${chip.label} ${signedParamNumber(Number(paramDraft.value))}`;
              } else if (paramDraft && paramDraft.group === 'curves' && chip.kind === 'curves') {
                const allCurves = { ...(entry.baseParams?.curves || {}), [paramDraft.key]: paramDraft.value } as Record<string, unknown>;
                const totalPts = Object.values(allCurves).reduce<number>((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);
                text = `${chip.label} ${totalPts} ${zh ? '点' : 'pts'}`;
              }
              return (
                <span key={`${chip.kind}:${chip.key}`} data-color-filter-chip={chip.kind}
                  data-color-filter-chip-key={editable ? dk : undefined}
                  data-color-filter-param-editable={editable ? '1' : undefined}
                  role={editable ? 'button' : undefined}
                  tabIndex={editable ? -1 : undefined}
                  aria-expanded={editable ? isOpen : undefined}
                  title={editable ? cfPick('点击调整参数，拖动预览，松手保存', 'Click to adjust this parameter manually', zh) : undefined}
                  onClick={editable ? (e) => { e.stopPropagation(); toggleParamChip(chip); } : undefined}
                  className={`inline-flex h-[20px] items-center gap-1.5 rounded-[4px] px-1.5 text-[11px] font-medium leading-none tabular-nums text-[var(--text)]${editable ? ' cursor-pointer' : ''}`}
                  style={{ background: 'var(--bg-field)', ...(isOpen ? { outline: '1px solid var(--accent)', outlineOffset: '0' } : null) }}>
                  {chip.dot ? <span data-color-filter-chip-dot={chip.dot} className="inline-block h-[7px] w-[7px] rounded-full" style={{ background: chip.dot }} /> : null}
                  {text}
                </span>
              );
            })}
          </div>
        </div>
      ) : null}
      {activeEditChip && activeEditChip.kind === 'adjust' && ADJUST_RANGES[activeEditChip.key] ? (() => {
        const key = activeEditChip.key;
        const range = ADJUST_RANGES[key];
        const baseVal = Number(entry.baseParams?.adjust?.[key] ?? 0);
        const curVal = paramDraft && paramDraft.group === 'adjust' && paramDraft.key === key ? Number(paramDraft.value) : baseVal;
        const commit = (value: number) => {
          const next = snapAdjustValue(key, value);
          if (numSessionStartRef.current !== null) {
            numLatestRef.current = next;
            finishNumSession();
            return;
          }
          if (next === curVal) return;
          setParamDraft({ group: 'adjust', key, value: next });
          sendParamAction('adjust', key, next, { recordUndo: true, fromValue: curVal });
        };
        const smallBtn = 'inline-flex h-6 min-w-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[5px] px-1.5 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-40';
        return (
          <div data-color-filter-param-editor={key} className="flex flex-col gap-1.5 rounded-[6px] px-2 py-2" style={{ background: 'var(--bg-field)' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-[11px] font-medium leading-[14px] text-[var(--text)]" onDoubleClick={() => commit(0)}>
                {activeEditChip.label}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" data-color-filter-param-dec="" aria-label={cfPick('减少', 'Decrease', zh)} className={smallBtn} style={{ background: 'var(--bg-raised)', color: 'var(--text)' }} disabled={curVal <= range.min} onClick={() => commit(curVal - range.step)}>-</button>
                <button type="button" data-color-filter-param-inc="" aria-label={cfPick('增加', 'Increase', zh)} className={smallBtn} style={{ background: 'var(--bg-raised)', color: 'var(--text)' }} disabled={curVal >= range.max} onClick={() => commit(curVal + range.step)}>+</button>
                <button type="button" data-color-filter-param-close="" aria-label={cfPick('收起参数调节', 'Close parameter editor', zh)} className={smallBtn} style={{ background: 'var(--bg-raised)', color: 'var(--text-muted)' }} onClick={() => closeParamEditor()}><X size={12} /></button>
              </div>
            </div>
            <SliderField key={key} coalesceClicks nameless label={activeEditChip.label} value={curVal} {...range} neutral={0}
              unit={key === 'exposure' ? ' EV' : undefined}
              rangeAttrs={{ 'data-color-filter-param-slider': key }} valueAttrs={{ 'data-color-filter-param-editor-value': '' }}
              onPreview={n => {
                if (numSessionStartRef.current === null) numSessionStartRef.current = curVal;
                scheduleNumLive(key, snapAdjustValue(key, n));
              }}
              onCommit={commit} onRevert={() => finishNumSession(false)} />
            <div className="text-[10px] leading-[13px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {zh ? `范围 ${range.min} ~ ${range.max} · 步长 ${range.step} · 拖动实时预览，松手记一次` : `Range ${range.min}..${range.max} · step ${range.step} · live preview, save on release`}
            </div>
          </div>
        );
      })() : activeEditChip && activeEditChip.kind === 'curves' ? (() => {
        const chs = editableCurveChannels(entry);
        const ch: ParamCurveChannel = (chs.includes(activeCurveCh as ParamCurveChannel) ? activeCurveCh : chs[0]) as ParamCurveChannel || 'master';
        const basePts = (entry.baseParams?.curves?.[ch] as Points | undefined) || [[0, 0], [1, 1]];
        const curvePts: Points = paramDraft && paramDraft.group === 'curves' && paramDraft.key === ch && isPointsArray(paramDraft.value)
          ? (paramDraft.value as Points) : basePts;
        const chLabel = (k: ParamCurveChannel) => ({ master: cfPick('主曲线', 'Master', zh), red: cfPick('红曲线', 'Red', zh), green: cfPick('绿曲线', 'Green', zh), blue: cfPick('蓝曲线', 'Blue', zh) } as const)[k];
        return (
          <div data-color-filter-param-editor="curves" className="flex flex-col gap-1.5 rounded-[6px] px-2 py-2" style={{ background: 'var(--bg-field)' }}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {chs.length > 1 ? chs.map((k) => (
                  <button key={k} type="button" data-color-filter-curve-channel={k} className="h-5 cursor-pointer rounded-[4px] px-1.5 text-[10px] font-medium" style={{ background: k === ch ? 'var(--accent)' : 'var(--bg-raised)', color: k === ch ? 'var(--accent-fg, #fff)' : 'var(--text)' }} onClick={() => { clearTimers(); curveSessionStartRef.current = null; setParamDraft(null); setActiveCurveCh(k); }}>{chLabel(k)}</button>
                )) : <span className="text-[10.5px] font-medium text-[var(--text)]">{chLabel(ch)}</span>}
              </div>
              <button type="button" data-color-filter-param-close="" aria-label={cfPick('收起曲线编辑', 'Close curve editor', zh)} className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[5px]" style={{ background: 'var(--bg-raised)', color: 'var(--text-muted)' }} onClick={() => { clearTimers(); setOpenParamKey(null); setParamDraft(null); }}><X size={12} /></button>
            </div>
            <div data-color-filter-curve-editor={ch} style={{ background: '#232428', borderRadius: 8, padding: 4 }}>
              <CurveEditor key={ch} kind={ch} points={curvePts}
                onPreview={(p) => curvePreviewChange(ch, basePts, p as Points)}
                onCommit={(p) => curveCommitChange(ch, basePts, p as Points)} />
            </div>
            <div className="text-[10px] leading-[13px]" style={{ color: 'var(--text-muted)' }}>{cfPick('点击加点，拖动调整，双击或拖出框外删除。', 'Click to add a point, drag to move it, double-click or drag it out to remove it.', zh)}</div>
          </div>
        );
      })() : null}
    </>
  );
}

function ColorFilterCard({ entry, filter, clipId, x, y, anchorTop, actions, onClose, onRemoved, filters, entries, onSelect, embedded = false }: {
  embedded?: boolean;
  filters: ClipColorFilter[];
  entries: Record<string, ColorFilterEntry>;
  onSelect: (filterId: string) => void;
  entry: ColorFilterEntry;
  filter: ClipColorFilter;
  clipId: string;
  x: number;
  y: number;
  anchorTop?: number;
  actions: ColorFilterActions;
  onClose: () => void;
  onRemoved: (entry: ColorFilterEntry, result: ColorFilterRemoveResult) => void;
}) {
  const zh = colorFilterIsZh();
  const box = React.useRef<HTMLDivElement | null>(null);
  usePopoverLifecycle(box, onClose, embedded);
  React.useEffect(() => { if (!embedded) box.current?.focus(); }, [embedded]);
  const amountActive = React.useRef(false);
  const [linkedFamily, setLinkedFamily] = React.useState<string | null>(null);
  const familyId = entry.familyId || entry.filterId;
  const sharedIds = Object.values(entries).filter(e => (e.familyId || e.filterId) === familyId).flatMap(e => e.scopeClipIds);
  const linkedIds = [...new Set([clipId, ...sharedIds])];
  const ids = linkedFamily === familyId && linkedIds.length > 1 ? linkedIds : [clipId];
  const targets = colorStepTargets(entry, entries, ids);
  const paramActive = React.useRef(false);
  const locked = stepLocked(targets);
  // Changing steps must not replace the range under the pointer. Reset only the
  // selected family's editor and its explicit opt-in to editing other clips.
  const pick = (id: string) => {
    if (id === filter.filterId) return;
    setLinkedFamily(null);
    onSelect(id);
  };
  const last = filters.at(-1)!;
  const style = filters.find(node => node.entry.styleClipIds?.includes(clipId)) ?? last;
  const unavailable = (node: ClipColorFilter) => {
    const group = colorStepTargets(node.entry, entries, ids);
    return group.flatMap(e => e.scopeClipIds).length !== ids.length || stepLocked(group);
  };
  const scope = (node: ClipColorFilter) => ({ filterId: node.filterId, clipId, clipIds: ids });
  const toggleNode = (node: ClipColorFilter) => void actions.step({ ...scope(node), kind: 'toggle', enabled: !node.enabled },
    `${node.enabled ? cfPick('停用', 'Disable', zh) : cfPick('启用', 'Enable', zh)} · ${node.entry.label}`);
  const tool = 'grid h-6 w-6 shrink-0 place-items-center rounded hover:bg-[var(--bg-hover)] disabled:opacity-30';
  const doDelete = React.useCallback(() => {
    void actions.removeClip(entry, clipId).then((res) => {
      if (!res) return;
      onRemoved(entry, res);
      onClose();
    });
  }, [actions, entry, clipId, onRemoved, onClose]);
  const [viewport, setViewport] = React.useState(() => ({
    vw: typeof window === 'undefined' ? 1024 : window.innerWidth,
    vh: typeof window === 'undefined' ? 768 : window.innerHeight,
  }));
  const sizeLimits = cardSizeLimits(viewport.vw, viewport.vh);
  const [pos, setPos] = React.useState<{ left: number; top: number }>(() => {
    const vw = typeof window === 'undefined' ? 1024 : window.innerWidth;
    const vh = typeof window === 'undefined' ? 768 : window.innerHeight;
    return placeCardNearAnchor(x, y, anchorTop, cardSizeLimits(vw, vh).maxHeight, vw, vh);
  });
  const [headerDragging, setHeaderDragging] = React.useState(false);
  const placedRef = React.useRef(false);
  const dragRef = React.useRef<{ pointerId: number; startX: number; startY: number; origLeft: number; origTop: number } | null>(null);

  // Place once from the anchor with the measured height, before paint; never re-anchor afterwards.
  React.useLayoutEffect(() => {
    if (embedded || placedRef.current || !box.current || typeof window === 'undefined') return;
    const vw = window.innerWidth, vh = window.innerHeight;
    setPos(placeCardNearAnchor(x, y, anchorTop, box.current.offsetHeight, vw, vh));
    placedRef.current = true;
  }, []);

  // Clamp back inside the window only when window or content size pushes the card out of view (never on its own).
  const clampPosInsideWindow = React.useCallback(() => {
    if (!placedRef.current || dragRef.current || !box.current || typeof window === 'undefined') return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const cw = box.current.offsetWidth, ch = box.current.offsetHeight;
    setPos((prev) => {
      const nl = clampNumber(prev.left, CARD_MARGIN, vw - CARD_MARGIN - cw);
      const nt = clampNumber(prev.top, CARD_MARGIN, vh - CARD_MARGIN - ch);
      return nl === prev.left && nt === prev.top ? prev : { left: nl, top: nt };
    });
  }, []);

  React.useLayoutEffect(() => { clampPosInsideWindow(); }, [viewport.vw, viewport.vh, clampPosInsideWindow]);

  React.useEffect(() => {
    if (embedded || typeof window === 'undefined' || !box.current) return undefined;
    const onResize = () => {
      setViewport({ vw: window.innerWidth, vh: window.innerHeight });
      clampPosInsideWindow();
    };
    window.addEventListener('resize', onResize);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => clampPosInsideWindow()) : null;
    if (ro && box.current) ro.observe(box.current);
    return () => {
      window.removeEventListener('resize', onResize);
      if (ro) ro.disconnect();
      dragRef.current = null;
    };
  }, [clampPosInsideWindow, embedded]);

  const onHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !box.current) return;
    e.preventDefault();
    const r = box.current.getBoundingClientRect();
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origLeft: r.left, origTop: r.top };
    setHeaderDragging(true);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
  };

  const onHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId || !box.current || typeof window === 'undefined') return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const cw = box.current.offsetWidth, ch = box.current.offsetHeight;
    const nl = clampNumber(st.origLeft + (e.clientX - st.startX), CARD_MARGIN, vw - CARD_MARGIN - cw);
    const nt = clampNumber(st.origTop + (e.clientY - st.startY), CARD_MARGIN, vh - CARD_MARGIN - ch);
    setPos((prev) => (prev.left === nl && prev.top === nt ? prev : { left: nl, top: nt }));
  };

  const onHeaderDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setHeaderDragging(false);
    try { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
  };
  const card = (
    <div
      ref={box}
      tabIndex={-1}
      role={embedded ? 'group' : 'dialog'}
      aria-label={entry.label || entry.filterId}
      data-color-fields={embedded ? undefined : ''}
      data-color-filter-card={entry.filterId}
      data-filter-clip={clipId}
      data-color-filter-ui=""
      className={embedded ? 'mb-2 flex min-w-0 flex-col rounded-md border text-[11px] outline-none' : 'fixed z-[10001] flex flex-col overflow-hidden rounded-[8px] border text-[11px] shadow-[var(--shadow-lg)] outline-none'}
      style={{ ...(embedded ? {} : { left: pos.left, top: pos.top, width: sizeLimits.width, maxHeight: sizeLimits.maxHeight }), background: 'var(--bg-raised)', borderColor: 'var(--border)', color: 'var(--text)' }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement && e.target.hasAttribute('data-insp-field')) { e.stopPropagation(); return; }
        if (swallowDeleteKey(e)) { doDelete(); return; }
        if ((e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) {
          // Never undo the preceding timeline edit in the middle of an unfinished gesture.
          if (amountActive.current || paramActive.current) { e.preventDefault(); e.stopPropagation(); }
          return;
        }
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      }}
    >
      {!embedded && <div
        data-color-filter-drag-handle=""
        className={`mx-3 mt-3 flex shrink-0 select-none touch-none items-center gap-2 border-b pb-2.5 ${headerDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        style={{ borderColor: 'var(--border)' }}
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderDragEnd}
        onPointerCancel={onHeaderDragEnd}
        onLostPointerCapture={onHeaderDragEnd}
      >
        <BadgeChips entry={entry} enabled={filter.enabled} variant="card" />
        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold leading-[18px] text-[var(--text)]" title={entry.label}>{entry.label || entry.filterId}</span>
        {filter.sharedWith.length > 0 ? (
          <span className="inline-flex h-[18px] shrink-0 items-center gap-1 text-[10px] leading-none tabular-nums" style={{ color: 'var(--text-muted)' }}
            title={cfPick(`其它 ${filter.sharedWith.length} 个片段也在使用`, `${filter.sharedWith.length} other clip(s) share this filter`, zh)}>
            <Link2 size={11} aria-hidden />{filter.sharedWith.length + 1}
          </span>
        ) : null}
      </div>}
      <div data-color-filter-scroll-body="" className="flex min-h-0 shrink flex-col gap-2.5 overflow-y-auto px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <strong>{embedded ? cfPick('镜头校色', 'Shot grade', zh) : cfPick('串联步骤', 'Filter chain', zh)}</strong>
          <button type="button" className="rounded px-1.5 py-1 text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-40" data-color-lock-manual=""
            disabled={!filters.some(n => (n.entry.editedByPerson || n.entry.origin === 'user') && !n.entry.lockedClipIds?.includes(clipId))}
            onClick={() => void actions.step({ ...scope(filter), kind: 'lock-manual' }, cfPick('锁住手调', 'Lock manual steps', zh))}>
            {cfPick('锁住手调', 'Lock manual steps', zh)}
          </button>
        </div>
        <div className="flex rounded-md bg-[var(--bg-field)] p-0.5" data-color-step-scope="">
          {[false, true].map(all => (
            <button type="button" key={String(all)} className="flex-1 truncate rounded px-2 py-1.5 aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)] disabled:opacity-40"
              disabled={all && linkedIds.length < 2} aria-pressed={all === (ids.length > 1)} title={all ? linkedIds.join(', ') : clipId} onClick={() => setLinkedFamily(all ? familyId : null)}>
              {all ? cfPick(`联动 ${linkedIds.length} 个镜头`, `Link ${linkedIds.length} clips`, zh) : cfPick(`只改镜头 ${clipId}`, `Only ${clipId}`, zh)}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-1.5" data-color-steps="">
          {filters.map((node, i) => {
            const selected = node.filterId === filter.filterId;
            const group = selected ? targets : colorStepTargets(node.entry, entries, [clipId]);
            const frozen = stepLocked(colorStepTargets(node.entry, entries, ids));
            const blocked = unavailable(node);
            const name = node.entry.label || node.filterId;
            const lockLabel = frozen ? cfPick('解锁', 'Unlock', zh) : cfPick('锁定', 'Lock', zh);
            return (
              <div key={node.entry.familyId || node.filterId} data-color-step={node.filterId}
                onClick={e => { if (!(e.target as HTMLElement).closest('button, input')) pick(node.filterId); }}
                className="rounded-md border px-2 pt-1.5" style={{ borderColor: selected ? 'var(--accent)' : 'var(--border)', background: selected ? 'var(--accent-soft)' : 'var(--bg-field)' }}>
                <div data-color-step-header="" className="mb-1 flex items-center gap-0.5">
                  <button type="button" className={tool} disabled={blocked} aria-pressed={node.enabled} aria-label={`${node.enabled ? cfPick('停用', 'Disable', zh) : cfPick('启用', 'Enable', zh)} ${name}`} onClick={() => toggleNode(node)}>
                    {node.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                  <button type="button" className="min-w-0 flex-1 truncate px-1 text-left font-medium" aria-pressed={selected} title={name} onClick={() => pick(node.filterId)}>{i + 1} · {name}</button>
                  <BadgeChips entry={node.entry} enabled={node.enabled} variant="card" />
                  {([-1, 1] as const).map(direction => {
                    const adjacent = filters[i + direction];
                    const label = direction < 0 ? cfPick('上移', 'Move up', zh) : cfPick('下移', 'Move down', zh);
                    return <button type="button" key={direction} className={tool} disabled={blocked || !adjacent || unavailable(adjacent)} aria-label={`${label} ${name}`}
                      onClick={() => void actions.step({ ...scope(node), kind: 'move', direction }, `${label} · ${name}`)}>{direction < 0 ? <ArrowUp size={13} /> : <ArrowDown size={13} />}</button>;
                  })}
                  <button type="button" className={tool} aria-label={`${lockLabel} ${name}`} aria-pressed={frozen} disabled={blocked && !frozen}
                    onClick={() => void actions.step({ ...scope(node), kind: 'lock', locked: !frozen }, `${lockLabel} · ${name}`)}>
                    {frozen ? <Lock size={13} className="text-[var(--accent)]" /> : <LockOpen size={13} />}
                  </button>
                </div>
                <StepAmount entry={node.entry} targets={group} selected={selected} disabled={(selected ? blocked : !group.length || stepLocked(group)) || !node.enabled}
                  clipId={clipId} actions={actions} active={amountActive} onActivate={() => pick(node.filterId)} />
              </div>
            );
          })}
        </div>
        <label className="flex items-center justify-between gap-2">
          <span className="shrink-0">{cfPick('只换末步风格', 'Last step style', zh)}</span>
          <select data-color-step-style="" className="min-w-0 rounded bg-[var(--bg-field)] px-2 py-1.5 disabled:opacity-40" disabled={style !== last || unavailable(last) || !last.enabled} value=""
            onChange={ev => void actions.step({ ...scope(last), kind: 'replace-style', presetId: ev.target.value }, cfPick('只换末步风格', 'Replace final style', zh))}>
            <option disabled value="">{style.entry.label}</option>
            {OFFICIAL_LOOKS.map(p => <option key={p.id} value={p.id}>{zh ? p.names?.['zh-CN'] || p.name : p.name}</option>)}
          </select>
        </label>

      <div className="flex flex-col gap-1">
        <div className="text-[10px] font-medium leading-[14px] text-[var(--text-muted)]">{cfPick('作用片段', 'Applies to clips', zh)}</div>
        <div className="flex max-h-[62px] flex-wrap gap-1 overflow-auto" data-color-filter-scope="">
          {(Array.isArray(entry.scopeClipIds) ? entry.scopeClipIds : []).map((id) => {
            const disabled = (Array.isArray(entry.disabledClipIds) ? entry.disabledClipIds : []).includes(id) || (id === clipId && !filter.enabled);
            return (
              <span key={id} data-color-filter-scope-clip={id} data-color-filter-scope-enabled={disabled ? '0' : '1'}
                className="inline-flex h-[18px] max-w-full items-center gap-1 rounded-[4px] px-1.5 text-[10px] leading-none"
                style={{ background: 'var(--bg-field)', color: disabled ? 'var(--text-faint)' : 'var(--text)', opacity: disabled ? 0.7 : 1 }}>
                <span className="h-[6px] w-[6px] shrink-0 rounded-full" style={{ background: disabled ? 'var(--text-faint)' : '#22c55e' }} />
                <span className="min-w-0 truncate">{id}</span>
                <span className="shrink-0 text-[var(--text-muted)]">{disabled ? cfPick('停用', 'off', zh) : cfPick('启用', 'on', zh)}</span>
              </span>
            );
          })}
        </div>
      </div>
      <StepParameters key={familyId} entry={entry} filter={filter} clipId={clipId} actions={actions} targets={targets} active={paramActive} />
      {entry.reason ? (
        <div className="flex flex-col gap-1" data-color-filter-reason="">
          <span className="text-[10px] font-medium leading-[14px] text-[var(--text-muted)]">{cfPick('AI 调色说明', 'AI color note', zh)}</span>
          <span className="whitespace-pre-wrap text-[11px] leading-[17px]" style={{ color: 'var(--text-muted)' }}>{entry.reason}</span>
        </div>
      ) : null}
      </div>
      <div className="mx-3 mb-3 flex shrink-0 items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: 'var(--border)' }}>
        <button
          type="button"
          data-color-filter-toggle=""
          disabled={locked}
          className={`group inline-flex h-7 shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] border px-3 text-[11.5px] font-medium leading-none transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.98] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-40 ${
            filter.enabled
              ? 'border-[var(--border)]! bg-[var(--bg-field)] text-[var(--text)] hover:border-[var(--border-strong)]! hover:bg-[color-mix(in_srgb,var(--text)_9%,transparent)] focus-visible:border-[var(--border-strong)]! active:border-[var(--border-strong)]! active:bg-[var(--bg-pressed)]'
              : 'border-[color-mix(in_srgb,var(--accent)_28%,transparent)]! bg-[var(--accent-soft)] text-[var(--accent)] hover:border-[color-mix(in_srgb,var(--accent)_42%,transparent)]! hover:bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] focus-visible:border-[color-mix(in_srgb,var(--accent)_45%,transparent)]! active:bg-[color-mix(in_srgb,var(--accent)_22%,transparent)]'
          }`}
          onClick={() => toggleNode(filter)}
        >
          {filter.enabled
            ? <EyeOff size={13} strokeWidth={1.75} aria-hidden className="shrink-0 text-[var(--text-muted)] transition-colors group-hover:text-[var(--text)]" />
            : <Eye size={13} strokeWidth={1.75} aria-hidden className="shrink-0" />}
          {filter.enabled ? cfPick('停用', 'Disable', zh) : cfPick('启用', 'Enable', zh)}
        </button>
        <button
          type="button"
          data-color-filter-delete=""
          disabled={locked}
          className="group inline-flex h-7 shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] border border-transparent! bg-transparent px-2.5 text-[11.5px] font-medium leading-none text-[var(--err)] transition-[background-color,border-color,color,transform] duration-150 ease-out hover:border-[color-mix(in_srgb,var(--err)_22%,transparent)]! hover:bg-[color-mix(in_srgb,var(--err)_9%,transparent)] focus-visible:border-[color-mix(in_srgb,var(--err)_28%,transparent)]! focus-visible:bg-[color-mix(in_srgb,var(--err)_9%,transparent)] active:scale-[0.98] active:border-[color-mix(in_srgb,var(--err)_32%,transparent)]! active:bg-[color-mix(in_srgb,var(--err)_15%,transparent)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-40"
          onClick={doDelete}
        >
          <Trash2 size={13} strokeWidth={1.75} aria-hidden className="shrink-0 opacity-85 transition-opacity group-hover:opacity-100" />
          {ids.length > 1 ? cfPick('删除滤镜（仅当前镜头）', 'Remove filter (this clip only)', zh) : cfPick('删除滤镜', 'Remove filter', zh)}
        </button>
      </div>
    </div>
  );
  return embedded ? card : createPortal(card, document.body);
}

function ColorFilterContextMenu({ entry, filter, clipId, x, y, actions, onClose, onRemoved }: {
  entry: ColorFilterEntry;
  filter: ClipColorFilter;
  clipId: string;
  x: number;
  y: number;
  actions: ColorFilterActions;
  onClose: () => void;
  onRemoved: (entry: ColorFilterEntry, result: ColorFilterRemoveResult) => void;
}) {
  const zh = colorFilterIsZh();
  const box = React.useRef<HTMLDivElement | null>(null);
  usePopoverLifecycle(box, onClose);
  React.useEffect(() => { box.current?.focus(); }, []);
  const shared = filter.sharedWith.length > 0 || (Array.isArray(entry.scopeClipIds) && entry.scopeClipIds.length > 1);
  const W = 200;
  const left = typeof window === 'undefined' ? x : Math.max(8, Math.min(x, window.innerWidth - W - 8));
  const top = typeof window === 'undefined' ? y : Math.max(8, Math.min(y, window.innerHeight - 150));
  const rowClass = 'flex w-full items-center gap-1.5 rounded-[4px] px-1.5 py-1 text-left text-[11px] outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]';
  return createPortal(
    <div
      ref={box}
      tabIndex={-1}
      role="menu"
      aria-label={entry.label || entry.filterId}
      data-color-filter-menu={entry.filterId}
      data-filter-clip={clipId}
      data-color-filter-ui=""
      className="fixed z-[10001] flex flex-col gap-0.5 rounded-[8px] border p-1 shadow-[var(--shadow-lg)] outline-none"
      style={{ left, top, width: W, background: 'var(--bg-raised)', borderColor: 'var(--border)' }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}
    >
      <button
        type="button"
        role="menuitem"
        data-color-filter-menu-item="toggle"
        className={rowClass}
        style={{ color: 'var(--text)' }}
        onClick={() => { onClose(); void actions.toggle(entry, clipId, !filter.enabled); }}
      >
        {filter.enabled ? <EyeOff size={12} aria-hidden /> : <Eye size={12} aria-hidden />}
        {filter.enabled ? cfPick('停用', 'Disable', zh) : cfPick('启用', 'Enable', zh)}
      </button>
      <button
        type="button"
        role="menuitem"
        data-color-filter-menu-item="remove-clip"
        className={rowClass}
        style={{ color: '#ef4444' }}
        onClick={() => {
          onClose();
          void actions.removeClip(entry, clipId).then((res) => { if (res && res.remainingClipIds.length > 0) onRemoved(entry, res); });
        }}
      >
        <Trash2 size={12} aria-hidden />{cfPick('删除滤镜（仅当前片段）', 'Remove filter (this clip only)', zh)}
      </button>
      {shared ? (
        <button
          type="button"
          role="menuitem"
          data-color-filter-menu-item="remove-all"
          className={rowClass}
          style={{ color: '#ef4444' }}
          onClick={() => { onClose(); void actions.removeAll(entry); }}
        >
          <Trash2 size={12} aria-hidden />{cfPick('从全部片段移除', 'Remove from all clips', zh)}
        </button>
      ) : null}
    </div>,
    document.body,
  );
}

function ColorFilterDotList({ clipId, filters, x, y, actions, onClose, onOpenCardAt, onRemoved }: {
  clipId: string;
  filters: readonly ClipColorFilter[];
  x: number;
  y: number;
  actions: ColorFilterActions;
  onClose: () => void;
  onOpenCardAt: (el: Element, filterId: string, clipId: string) => void;
  onRemoved: (entry: ColorFilterEntry, result: ColorFilterRemoveResult) => void;
}) {
  const zh = colorFilterIsZh();
  const box = React.useRef<HTMLDivElement | null>(null);
  usePopoverLifecycle(box, onClose);
  React.useEffect(() => { box.current?.focus(); }, []);
  const W = 252;
  const left = typeof window === 'undefined' ? x : Math.max(8, Math.min(x - W / 2, window.innerWidth - W - 8));
  const top = typeof window === 'undefined' ? y : Math.max(8, Math.min(y + 6, window.innerHeight - 260));
  return createPortal(
    <div
      ref={box}
      tabIndex={-1}
      role="dialog"
      aria-label={cfPick('该片段的调色滤镜', 'Color filters on this clip', zh)}
      data-color-filter-list={clipId}
      data-color-filter-ui=""
      className="fixed z-[10001] flex max-h-[280px] flex-col gap-1.5 overflow-auto rounded-[8px] border p-2 shadow-[var(--shadow-lg)] outline-none"
      style={{ left, top, width: W, background: 'var(--bg-raised)', borderColor: 'var(--border)', color: 'var(--text)' }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}
    >
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold">{cfPick('该片段的调色滤镜', 'Color filters on this clip', zh)}</span>
        <button type="button" data-color-filter-list-close="" aria-label={cfPick('关闭', 'Close', zh)}
          className="grid h-5 w-5 place-items-center rounded-[4px] hover:bg-[var(--bg-hover)]" onClick={onClose}>
          <X size={12} aria-hidden />
        </button>
      </div>
      <div className="truncate text-[10px]" style={{ color: 'var(--text-faint)' }} title={clipId}>{clipId}</div>
      {filters.map((filter) => {
        const entry = filter.entry;
        return (
          <div key={filter.filterId} data-color-filter-list-item={filter.filterId} data-color-filter-list-enabled={filter.enabled ? '1' : '0'}
            className="flex items-center gap-1 rounded-[5px] border px-1.5 py-1" style={{ borderColor: 'var(--border)', background: 'var(--bg-panel)' }}>
            <button
              type="button"
              data-color-filter-list-open={filter.filterId}
              className="flex min-w-0 flex-1 items-center gap-1 text-left outline-none"
              onClick={(e) => { onOpenCardAt(e.currentTarget, filter.filterId, clipId); }}
            >
              <BadgeChips entry={entry} enabled={filter.enabled} />
              <span className="min-w-0 flex-1 truncate text-[11px]">{entry.label || filter.filterId}</span>
              <ChevronRight size={11} aria-hidden className="shrink-0 opacity-70" />
            </button>
            <button
              type="button"
              data-color-filter-list-toggle={filter.filterId}
              aria-label={filter.enabled ? cfPick('停用', 'Disable', zh) : cfPick('启用', 'Enable', zh)}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[4px] hover:bg-[var(--bg-hover)]"
              onClick={() => { void actions.toggle(entry, clipId, !filter.enabled); }}
            >
              {filter.enabled ? <Eye size={13} aria-hidden /> : <EyeOff size={13} aria-hidden />}
            </button>
            <button
              type="button"
              data-color-filter-list-delete={filter.filterId}
              aria-label={cfPick('删除', 'Remove', zh)}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[4px] hover:bg-[var(--bg-hover)]"
              style={{ color: '#ef4444' }}
              onClick={() => { void actions.removeClip(entry, clipId).then((res) => { if (res) onRemoved(entry, res); }); }}
            >
              <Trash2 size={13} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

function ColorFilterRemainingTip({ bulk, entry, actions, onDismiss }: {
  bulk: { filterId: string; label: string; count: number };
  entry: ColorFilterEntry | undefined;
  actions: ColorFilterActions;
  onDismiss: () => void;
}) {
  const zh = colorFilterIsZh();
  const [busy, setBusy] = React.useState(false);
  return createPortal(
    <div
      data-color-filter-remaining-tip=""
      data-color-filter-ui=""
      role="status"
      className="fixed bottom-6 left-1/2 z-[10002] flex max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-[8px] border px-3 py-2 text-[12px] shadow-[var(--shadow-lg)]"
      style={{ background: 'var(--bg-raised)', borderColor: 'var(--border)', color: 'var(--text)' }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="min-w-0 truncate">
        {cfPick(`滤镜「${bulk.label}」仍在其它 ${bulk.count} 个片段上使用`, `Filter "${bulk.label}" is still used on ${bulk.count} other clip(s)`, zh)}
      </span>
      <button
        type="button"
        data-color-filter-remove-all=""
        disabled={busy}
        className="shrink-0 rounded-[4px] px-2 py-1 text-[11px] font-medium disabled:opacity-50"
        style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
        onClick={() => {
          if (!entry || busy) return;
          setBusy(true);
          void actions.removeAll(entry).finally(() => { setBusy(false); onDismiss(); });
        }}
      >
        {cfPick(`同时从其它 ${bulk.count} 个片段移除`, `Remove from the other ${bulk.count} clip(s)`, zh)}
      </button>
      <button
        type="button"
        data-color-filter-dismiss=""
        aria-label={cfPick('关闭', 'Dismiss', zh)}
        className="grid h-5 w-5 shrink-0 place-items-center rounded-[4px] hover:bg-[var(--bg-hover)]"
        onClick={onDismiss}
      >
        <X size={12} aria-hidden />
      </button>
    </div>,
    document.body,
  );
}

export interface ColorFilterOverlayHostProps {
  overlay: ColorFilterOverlay | null;
  onChange: (next: ColorFilterOverlay | null) => void;
  onClose: () => void;
  entries: Record<string, ColorFilterEntry>;
  clipChains: ReadonlyMap<string, readonly string[]>;
  pillKeys: ReadonlySet<string>;
  actions: ColorFilterActions;
}

/** The single portal host: one card / list / menu at a time, closed when its filter or clip's pills go. */
export function ColorFilterOverlayHost({ overlay, onChange, onClose, entries, clipChains, pillKeys, actions }: ColorFilterOverlayHostProps) {
  const activeClipIds = React.useMemo(() => {
    const out = new Set<string>();
    for (const key of pillKeys) {
      const at = key.lastIndexOf('@');
      if (at >= 0) out.add(key.slice(at + 1));
    }
    return out;
  }, [pillKeys]);
  React.useEffect(() => {
    if (!overlay) return;
    if (overlay.kind === 'list') {
      if (!activeClipIds.has(overlay.clipId)) onClose();
      return;
    }
    if (pillKeys.has(`${overlay.filterId}@${overlay.clipId}`)) return;
    const family = entries[overlay.filterId]?.familyId || overlay.filterId;
    if (overlay.kind === 'card' && Object.values(entries).some(e => (e.familyId || e.filterId) === family && e.scopeClipIds.includes(overlay.clipId))) return;
    onClose();
  }, [overlay, activeClipIds, pillKeys, entries, onClose]);

  const [bulk, setBulk] = React.useState<{ filterId: string; label: string; count: number; entry?: ColorFilterEntry } | null>(null);
  React.useEffect(() => {
    const onRemaining = (ev: Event) => {
      const d = (ev as CustomEvent<{ filterId: string; label: string; count: number; entry?: ColorFilterEntry }>).detail;
      if (d && d.count > 0) setBulk({ filterId: d.filterId, label: d.label, count: d.count, entry: d.entry });
    };
    window.addEventListener('of:color-filter-remaining', onRemaining);
    return () => window.removeEventListener('of:color-filter-remaining', onRemaining);
  }, []);
  const onRemoved = React.useCallback((entry: ColorFilterEntry, result: ColorFilterRemoveResult) => {
    if (result.remainingClipIds.length > 0) setBulk({ filterId: entry.filterId, label: entry.label || entry.filterId, count: result.remainingClipIds.length });
  }, []);
  React.useEffect(() => {
    if (!bulk) return undefined;
    const timer = setTimeout(() => setBulk(null), 8000);
    return () => clearTimeout(timer);
  }, [bulk]);
  React.useEffect(() => {
    if (bulk && !entries[bulk.filterId]) setBulk(null);
  }, [bulk, entries]);

  const openCardAt = React.useCallback((el: Element, filterId: string, clipId: string) => {
    onChange(overlayAtElement(el, 'card', filterId, clipId));
  }, [onChange]);

  const chainOf = (clipId: string) => clipChains.get(clipId) ?? [];
  let popup: React.ReactNode = null;
  if (overlay && overlay.kind === 'card') {
    const filters = projectClipFiltersForClip(overlay.clipId, chainOf(overlay.clipId), entries);
    const family = entries[overlay.filterId]?.familyId || overlay.filterId;
    const filter = filters.find(f => (f.entry.familyId || f.filterId) === family);
    if (filter) {
      popup = (
        <ColorFilterCard key={`card:${overlay.clipId}`} entry={filter.entry} filter={filter} clipId={overlay.clipId}
          filters={filters} entries={entries} onSelect={filterId => onChange({ ...overlay, filterId })}
          x={overlay.x} y={overlay.y} anchorTop={overlay.anchorTop} actions={actions} onClose={onClose} onRemoved={onRemoved} />
      );
    }
  } else if (overlay && overlay.kind === 'list') {
    const filters = projectClipFiltersForClip(overlay.clipId, chainOf(overlay.clipId), entries);
    if (filters.length) {
      popup = (
        <ColorFilterDotList key={`list:${overlay.clipId}`} clipId={overlay.clipId} filters={filters} x={overlay.x} y={overlay.y}
          actions={actions} onClose={onClose} onOpenCardAt={openCardAt} onRemoved={onRemoved} />
      );
    }
  } else if (overlay && overlay.kind === 'menu') {
    const entry = entries[overlay.filterId];
    const filter = entry ? projectClipFiltersForClip(overlay.clipId, chainOf(overlay.clipId), entries).find((f) => f.filterId === overlay.filterId) : undefined;
    if (entry && filter) {
      popup = (
        <ColorFilterContextMenu key={`menu:${overlay.filterId}@${overlay.clipId}`} entry={entry} filter={filter} clipId={overlay.clipId}
          x={overlay.x} y={overlay.y} actions={actions} onClose={onClose} onRemoved={onRemoved} />
      );
    }
  }
  return (
    <>
      {popup}
      {bulk ? (
        <ColorFilterRemainingTip bulk={bulk} entry={entries[bulk.filterId] ?? bulk.entry} actions={actions} onDismiss={() => setBulk(null)} />
      ) : null}
    </>
  );
}

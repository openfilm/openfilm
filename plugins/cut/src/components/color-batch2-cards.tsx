/** Exposure checks, white balance sampling and selective grade transfer. */
import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ClipboardPaste, Eye, Pipette, ScanEye } from 'lucide-react';
import { EXPOSURE_RANGE, type ExposureMode } from 'openfilm/color';
import { Card, CardActions, CardButton } from 'openfilm/studio/ui';
import type { Motion } from '@openfilm/film/page';
import {
  ALL_COLOR_KEYS,
  SELECTIVE_COLOR_ITEMS,
  STYLE_COLOR_KEYS,
  buildSelectiveColorPasteWrite,
  inspectClipColorKey,
  selectiveColorPaths,
  summarizeSelectiveOverwrite,
  type SelectiveColorKey,
} from '../lib/color-selective-paste';
import type { ColorClip, ColorText } from '../lib/clip-color';
import { STANDARD, readColorTexts, type ColorHost } from '../lib/color-files';
import { Note, Segmented, SliderField } from './inspector-fields';

/* ─────────────────────────── 1. Exposure Check Card ─────────────────────────── */

function ExposureHistogram({ hist128, high, low }: { hist128: readonly number[]; high: number; low: number }) {
  const ref = React.useRef<HTMLCanvasElement | null>(null);
  React.useLayoutEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (!hist128.length) return;
    let maxVal = 1;
    for (let i = 0; i < hist128.length; i++) if (hist128[i]! > maxVal) maxVal = hist128[i]!;
    const maxRoot = Math.sqrt(maxVal);
    for (let i = 0; i < 128; i++) {
      const frac = i / 128;
      ctx.fillStyle = frac >= high / 100 ? '#ffcf66' : frac <= low / 100 ? '#6eabff' : '#9fb8b8';
      const barH = (Math.sqrt(hist128[i] ?? 0) / maxRoot) * (cv.height - 4);
      ctx.fillRect(i * 4, cv.height, 3.6, -barH);
    }
  }, [hist128, high, low]);

  return (
    <canvas
      ref={ref}
      width={512}
      height={72}
      data-exposure-hist="1"
      className="block h-[54px] w-full rounded-[4px] border border-[var(--border)] bg-[#141618]"
      style={{ backgroundImage: 'repeating-linear-gradient(90deg, transparent 0 calc(25% - 1px), rgba(255,255,255,0.08) calc(25% - 1px) 25%)' }}
    />
  );
}

export function ExposureCheckCard({
  host,
  clipCount,
  ungraded,
  zh,
}: {
  host: ColorHost;
  clipCount: number;
  ungraded: boolean;
  zh: boolean;
}) {
  const assist = host.assist;
  const snap = React.useSyncExternalStore(
    assist ? assist.subscribe : () => () => {},
    assist ? assist.getSnapshot : () => null,
  );
  if (!assist || !snap) return null;
  const { exposure, exposureStats } = snap;
  const modeOptions: { value: ExposureMode; label: string }[] = [
    { value: 'both', label: zh ? '同时显示' : 'Both' },
    { value: 'high', label: zh ? '仅高光' : 'High' },
    { value: 'low', label: zh ? '仅暗部' : 'Low' },
  ];

  return (
    <div data-exposure-card="1" className="mt-2 flex flex-col gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]/45 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text)]">
          <ScanEye size={13} className="text-[var(--accent)]" aria-hidden />
          {zh ? gradeZh.exposureCheck : 'Exposure check'}
        </span>
        <button
          type="button"
          data-exposure-toggle="1"
          aria-pressed={exposure.enabled}
          onClick={() => { if (!exposure.enabled && ungraded) host.compare.setMode('on'); assist.setExposure({ enabled: !exposure.enabled }); }}
          className={`rounded-[5px] border px-2 py-0.5 text-[11px] font-medium transition ${
            exposure.enabled
              ? 'border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]'
              : 'border-[var(--border)] bg-[var(--bg-field)] text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}
        >
          {exposure.enabled ? (zh ? '关闭检查' : 'Turn off') : (zh ? '开启检查' : 'Turn on')}
        </button>
      </div>

      <Segmented
        label={zh ? gradeZh.exposureMode : 'Exposure warning mode'}
        value={exposure.mode}
        onChange={(v) => { if (ungraded) host.compare.setMode('on'); assist.setExposure({ mode: v as ExposureMode }); }}
        options={modeOptions}
      />

      <SliderField
        label={zh ? '高光阈值' : 'Highlight'}
        row="exposure-high"
        value={exposure.high}
        min={EXPOSURE_RANGE.high.min}
        max={EXPOSURE_RANGE.high.max}
        step={EXPOSURE_RANGE.high.step}
        neutral={93}
        reset={93}
        unit="%"
        onPreview={(_, apply) => { if (ungraded) host.compare.setMode('on'); assist.setExposure({ high: Math.round(apply(exposure.high)) }); }}
        onCommit={(_, apply) => { if (ungraded) host.compare.setMode('on'); assist.setExposure({ high: Math.round(apply(exposure.high)) }); }}
        onRevert={() => {}}
      />

      <SliderField
        label={zh ? gradeZh.shadowThreshold : 'Shadow'}
        row="exposure-low"
        value={exposure.low}
        min={EXPOSURE_RANGE.low.min}
        max={EXPOSURE_RANGE.low.max}
        step={EXPOSURE_RANGE.low.step}
        neutral={6}
        reset={6}
        unit="%"
        onPreview={(_, apply) => { if (ungraded) host.compare.setMode('on'); assist.setExposure({ low: Math.round(apply(exposure.low)) }); }}
        onCommit={(_, apply) => { if (ungraded) host.compare.setMode('on'); assist.setExposure({ low: Math.round(apply(exposure.low)) }); }}
        onRevert={() => {}}
      />

      {exposure.enabled && ungraded ? (
        <Note role="status">
          <span className="inline-flex items-center gap-1">
            <Eye size={12} aria-hidden />
            {zh ? gradeZh.originalWarnings : 'Viewing original footage; exposure warning overlay is temporarily hidden.'}
          </span>
        </Note>
      ) : null}

      {exposure.enabled && !ungraded && exposureStats && !exposureStats.error ? (
        <div className="flex flex-col gap-1.5">
          <div data-exposure-stats="1" className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            {exposure.mode !== 'low' ? (
              <span data-exposure-over="1" className="flex items-center gap-1.5 text-[#ffce64]">
                <span aria-hidden className="inline-block h-2.5 w-3.5 rounded-[2px]" style={{ background: 'repeating-linear-gradient(-50deg,#ffce64 0 2.5px,#2a2a2a 2.5px 5px)' }} />
                {zh ? '高光' : 'High'} <strong className="font-mono tabular-nums">{exposureStats.overPct.toFixed(2)}%</strong>
              </span>
            ) : null}
            {exposure.mode !== 'high' ? (
              <span data-exposure-under="1" className="flex items-center gap-1.5 text-[#72aaff]">
                <span aria-hidden className="inline-block h-2.5 w-3.5 rounded-[2px]" style={{ background: 'repeating-linear-gradient(-50deg,#72aaff 0 2.5px,#2a2a2a 2.5px 5px)' }} />
                {zh ? '暗部' : 'Low'} <strong className="font-mono tabular-nums">{exposureStats.underPct.toFixed(2)}%</strong>
              </span>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[10px] text-[var(--text-faint)]">
              <span>{zh ? '亮度分布' : 'Luma distribution'}</span>
              <span>{zh ? '调色后 · 不含斜纹' : 'Post-grade · no stripes'}</span>
            </div>
            <ExposureHistogram hist128={exposureStats.hist128} high={exposure.high} low={exposure.low} />
          </div>
        </div>
      ) : null}

      {exposure.enabled && !ungraded && exposureStats?.error ? (
        <Note bad>{exposureStats.error}</Note>
      ) : null}

      <Note>
        {clipCount > 1
          ? (zh ? gradeZh.firstShotWarnings : 'Multi-selection monitors the first selected clip. Monitoring only; never exported.')
          : (zh ? gradeZh.warningLegend : 'Gold marks highlights, blue marks shadows. Computed from the final graded frame; never exported.')}
      </Note>
    </div>
  );
}

/* ─────────────────────────── 2. White Balance Picker Card ─────────────────────────── */

export function WhiteBalancePickerCard({
  host,
  clipId,
  clipCount,
  disabled,
  ungraded,
  zh,
}: {
  host: ColorHost;
  clipId: string;
  clipCount: number;
  disabled: boolean;
  ungraded: boolean;
  zh: boolean;
}) {
  const assist = host.assist;
  const snap = React.useSyncExternalStore(
    assist ? assist.subscribe : () => () => {},
    assist ? assist.getSnapshot : () => null,
  );
  if (!assist || !snap) return null;
  const { wb } = snap;
  const multi = clipCount !== 1;
  const cantPick = multi || disabled;
  const active = wb.active && wb.clipId === clipId;
  const point = wb.clipId === clipId ? wb.point : null;

  return (
    <div data-wb-card="1" className="mb-1.5 flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]/45 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text)]">
          <Pipette size={13} className="text-[var(--accent)]" aria-hidden />
          {zh ? '白平衡取样' : 'White balance picker'}
        </span>
        <button
          type="button"
          data-wb-toggle="1"
          disabled={cantPick}
          aria-pressed={active}
          onClick={() => { if (!active && ungraded) host.compare.setMode('on'); assist.setWbActive(!active, clipId); }}
          className={`rounded-[5px] border px-2 py-0.5 text-[11px] font-medium transition disabled:opacity-45 ${
            active
              ? 'border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]'
              : 'border-[var(--border)] bg-[var(--bg-field)] text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}
        >
          {active ? (zh ? gradeZh.exitPicker : 'Exit picker') : (zh ? gradeZh.pickNeutral : 'Pick neutral')}
        </button>
      </div>

      <p className="text-[11px] leading-snug text-[var(--text-muted)]">
        {multi
          ? (zh ? gradeZh.oneShotWhiteBalance : 'Select a single clip to use the white balance eyedropper.')
          : ungraded && active
            ? (zh ? gradeZh.gradedPicker : 'Viewing original footage; switch back to graded view to sample.')
            : active
              ? (zh ? gradeZh.pickInstruction : 'Click a white or neutral gray area in the viewer. Adjusts temperature and tint only (Esc to exit).')
              : (zh ? gradeZh.neutralOnly : 'Sample a neutral area to correct temperature and tint only, keeping exposure and other grades intact.')}
      </p>

      <div className="flex items-center gap-2">
        <span
          aria-hidden
          data-wb-swatch="1"
          className="h-6 w-6 shrink-0 rounded-[4px] border border-white/25"
          style={{ background: point ? `rgb(${point.rgb[0]}, ${point.rgb[1]}, ${point.rgb[2]})` : '#353535' }}
        />
        <div className="min-w-0 flex-1 leading-tight">
          <div data-wb-rgb="1" className="font-mono text-[11px] tabular-nums text-[var(--text)]">
            {point ? `RGB ${point.rgb.join(' · ')}` : 'RGB — · — · —'}
          </div>
          <div className="text-[10px] text-[var(--text-faint)]">
            {point
              ? (point.source === 'original'
                ? (zh ? gradeZh.sourceSample : 'Last sample · original 9×9')
                : (zh ? gradeZh.copySample : 'Last sample · graded copy 9×9'))
              : (zh ? gradeZh.waitingSample : 'Waiting for sample · 9×9 average')}
          </div>
        </div>
      </div>

      {wb.notice ? (
        <div
          data-wb-status="1"
          role="status"
          className={`rounded-[4px] border-l-2 bg-black/25 px-2 py-1 text-[11px] leading-snug ${
            wb.tone === 'warn'
              ? 'border-[#ffca78] text-[#ffca78]'
              : wb.tone === 'ok'
                ? 'border-[#66dadd] text-[#66dadd]'
                : 'border-[var(--border)] text-[var(--text-muted)]'
          }`}
        >
          {wb.notice}
        </div>
      ) : null}
    </div>
  );
}

/* ─────────────────────────── 3. Selective Color Paste Dialog ─────────────────────────── */

type SelectivePasteProps = {
  open: boolean;
  source: ColorClip;
  sourceName: string;
  sourceMotion: Motion;
  copiedText?: Promise<ColorText>;
  targetIds?: ReadonlySet<string>;
  host: ColorHost;
  onClose: () => void;
  onDone: (summary: string) => void;
  zh: boolean;
};

export function SelectiveColorPasteDialog(props: SelectivePasteProps) {
  if (!props.open || typeof document === 'undefined') return null;
  return <SelectivePasteModal {...props} />;
}

const emptyText: ColorText = () => null;
const focusDialog = (el: HTMLDivElement | null) => { el?.focus({ preventScroll: true }); };

function SelectivePasteModal(props: SelectivePasteProps) {
  // Keep the reviewed targets fixed until confirmation. A changed or missing clip
  // must fail the existing commit checks, never shrink the batch silently.
  const [{ source, sourceName, sourceMotion, copiedText, targetIds, host, onClose, onDone, zh }] = React.useState(props);
  const [allTargets] = React.useState(() => {
    const named = new Map((host.others?.([source.id]) ?? []).map((o) => [o.clip.id, o.name]));
    return (host.clips?.() ?? [])
      .filter((c) => c.id !== source.id && (!targetIds || targetIds.has(c.id)))
      .map((clip) => ({ clip, name: named.get(clip.id) || clip.id, motion: host.motion?.(clip.id) ?? {} }));
  });
  const [selectedTargets, setSelectedTargets] = React.useState<ReadonlySet<string>>(
    () => new Set(allTargets.map((t) => t.clip.id)),
  );
  const [selectedKeys, setSelectedKeys] = React.useState<ReadonlySet<SelectiveColorKey>>(
    () => new Set(ALL_COLOR_KEYS),
  );
  const [mergedText, setMergedText] = React.useState<ColorText | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [applying, setApplying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        if (!applying) onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [applying, onClose]);

  React.useEffect(() => {
    let cancelled = false;
    const paths = selectiveColorPaths([source, ...allTargets.map((t) => t.clip)]);
    void Promise.all([readColorTexts(host.projectId, paths), copiedText]).then(
      ([read, copy]) => {
        if (cancelled) return;
        const combined: ColorText = copy ? Object.assign(
          (path: string, clipId?: string) => copy.revisions?.has(path) ? copy(path, clipId) : read(path, clipId),
          { revisions: new Map([...(read.revisions ?? []), ...(copy.revisions ?? [])]), groups: read.groups },
        ) : read;
        setMergedText(() => combined);
        setLoading(false);
      },
      (e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      },
    );
    return () => { cancelled = true; };
  }, [host.projectId, source, allTargets, copiedText]);

  const activeText = mergedText ?? emptyText;

  const sourceSnaps = React.useMemo(() => {
    const map = new Map<SelectiveColorKey, ReturnType<typeof inspectClipColorKey>>();
    for (const item of SELECTIVE_COLOR_ITEMS) {
      map.set(item.key, inspectClipColorKey(source, item.key, activeText, sourceMotion, zh));
    }
    return map;
  }, [source, activeText, sourceMotion, zh]);

  const hasAnyLocal = React.useMemo(() => {
    if (sourceSnaps.get('local')?.touched) return true;
    return allTargets.some((t) => inspectClipColorKey(t.clip, 'local', activeText, t.motion, zh).touched);
  }, [sourceSnaps, allTargets, activeText, zh]);

  const chosenTargets = React.useMemo(
    () => allTargets.filter((t) => selectedTargets.has(t.clip.id)),
    [allTargets, selectedTargets],
  );

  const report = React.useMemo(
    () => summarizeSelectiveOverwrite({ clip: source, motion: sourceMotion }, chosenTargets, selectedKeys, activeText, zh),
    [source, sourceMotion, chosenTargets, selectedKeys, activeText, zh],
  );

  const isAllPreset = selectedKeys.size === ALL_COLOR_KEYS.length && ALL_COLOR_KEYS.every((k) => selectedKeys.has(k));
  const isStylePreset = selectedKeys.size === STYLE_COLOR_KEYS.length && STYLE_COLOR_KEYS.every((k) => selectedKeys.has(k));
  const isNonePreset = selectedKeys.size === 0;

  // A failed rollback leaves the preview's file revisions stale. Reopen to read the actual files.
  const rollbackFailed = error?.includes('\nRollback failed (') ?? false;
  const locked = applying || rollbackFailed;

  const toggleTarget = (id: string) => {
    setError(null);
    setSelectedTargets((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleKey = (key: SelectiveColorKey) => {
    setError(null);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const applyPreset = (preset: 'all' | 'style' | 'none') => {
    setError(null);
    if (preset === 'all') setSelectedKeys(new Set(ALL_COLOR_KEYS));
    else if (preset === 'style') setSelectedKeys(new Set(STYLE_COLOR_KEYS));
    else setSelectedKeys(new Set());
  };

  const confirmPaste = async () => {
    if (locked || loading || !mergedText || !report.hasAnyChange) return;
    setApplying(true);
    setError(null);
    try {
      const { write: colorWrite, changedClipIds } = buildSelectiveColorPasteWrite(
        { clip: source, motion: sourceMotion },
        chosenTargets,
        selectedKeys,
        activeText,
        STANDARD,
      );
      if (!changedClipIds.length) {
        setApplying(false);
        return;
      }
      const failed = await host.commit(colorWrite, 'plugin.cut.history.stepSelectiveColorPaste');
      if (failed) {
        setError(failed);
        setApplying(false);
        return;
      }
      const names = chosenTargets.filter((t) => changedClipIds.includes(t.clip.id)).map((t) => t.name).join('、');
      const doneMsg = isAllPreset
        ? (zh ? gradeZh.pastedGrade(names) : `Pasted full grade to ${names} (⌘Z to undo).`)
        : isStylePreset
          ? (zh ? gradeZh.pastedStyle(names) : `Pasted style to ${names}, keeping each clip's base exposure & balance (⌘Z to undo).`)
          : (zh ? gradeZh.pastedSelection(names, selectedKeys.size) : `Pasted ${selectedKeys.size} color item(s) to ${names} (⌘Z to undo).`);
      onDone(doneMsg);
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      setApplying(false);
    }
  };

  const targetNames = chosenTargets.length === 1 && chosenTargets[0]!.name.length <= 22
    ? chosenTargets[0]!.name
    : (zh ? `${chosenTargets.length} 个镜头` : `${chosenTargets.length} clips`);
  const buttonLabel = applying
    ? (zh ? gradeZh.applying : 'Applying…')
    : !chosenTargets.length || !selectedKeys.size
      ? (zh ? gradeZh.chooseTargets : 'Select targets and parameters')
      : !report.hasAnyChange
        ? (zh ? gradeZh.sameParameters : 'Already matches source')
        : `${isAllPreset ? (zh ? gradeZh.pasteAll : 'Paste full grade') : isStylePreset ? (zh ? gradeZh.pasteStyle : 'Paste style only') : (zh ? gradeZh.pasteSelected : 'Paste selected')} → ${targetNames}`;

  const groups: readonly { id: 'base' | 'style' | 'local'; title: string }[] = [
    { id: 'base', title: zh ? gradeZh.baseGroup : 'Base correction (usually per-clip)' },
    { id: 'style', title: zh ? gradeZh.styleGroup : 'Style / look (safe to unify)' },
    ...(hasAnyLocal ? [{ id: 'local' as const, title: zh ? gradeZh.localGroup : 'Local color (opt-in only)' }] : []),
  ];

  return createPortal(
    <div
      data-selective-paste-backdrop="1"
      className="fixed inset-0 z-[10120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={() => { if (!applying) onClose(); }}
    >
      <div
        data-selective-paste-dialog="1"
        tabIndex={-1}
        ref={focusDialog}
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '选择性粘贴调色' : 'Selective color paste'}
        className="w-full max-w-[520px]"
        onClick={(e) => e.stopPropagation()}
      >
        <Card title={zh ? '选择性粘贴调色' : 'Selective color paste'} onClose={() => { if (!applying) onClose(); }}>
          <div className="mt-2 flex max-h-[min(76vh,620px,calc(100vh-128px))] flex-col gap-3 text-[12px]">
            <div className="max-h-[15vh] shrink-0 overflow-y-auto rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]/50 p-2.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--text)]">{zh ? '目标镜头' : 'Target clips'}</span>
                <span title={sourceName} className="max-w-[72%] truncate rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                  {zh ? `复制来源：${sourceName}` : `Source: ${sourceName}`}
                </span>
              </div>
              {allTargets.length ? (
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  {allTargets.map((t) => (
                    <label key={t.clip.id} className="flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--text)]">
                      <input
                        type="checkbox"
                        data-sp-target={t.clip.id}
                        checked={selectedTargets.has(t.clip.id)}
                        disabled={locked}
                        onChange={() => toggleTarget(t.clip.id)}
                      />
                      <span title={t.name} className="break-all">{t.name}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">{zh ? '当前时间线没有其他可调色的未锁定镜头。' : 'No other unlocked gradeable clips on this timeline.'}</p>
              )}
            </div>

            <div className="flex min-h-0 flex-col gap-2 overflow-y-auto pr-0.5">
              <div className="sticky top-0 z-10 flex shrink-0 items-center justify-between gap-2 bg-[var(--bg-raised)] pb-1">
                <span className="font-medium text-[var(--text)]">{zh ? '临时选择参数' : 'Select parameters'}</span>
                <div className="flex items-center gap-1 rounded-[6px] bg-[var(--bg-field)] p-0.5">
                  {([
                    ['all', zh ? '整组粘贴' : 'All', isAllPreset],
                    ['style', zh ? '只复制风格' : 'Style only', isStylePreset],
                    ['none', zh ? '清空选择' : 'None', isNonePreset],
                  ] as const).map(([id, label, pressed]) => (
                    <button
                      key={id}
                      type="button"
                      data-sp-preset={id}
                      aria-pressed={pressed}
                      disabled={locked}
                      onClick={() => applyPreset(id)}
                      className={`rounded-[4px] px-2 py-0.5 text-[11px] font-medium transition ${
                        pressed
                          ? 'bg-[var(--bg-picked)] text-[var(--accent)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {groups.map((g) => {
                const items = SELECTIVE_COLOR_ITEMS.filter((item) => item.group === g.id);
                return (
                  <div key={g.id} className="flex shrink-0 flex-col gap-1">
                    <div className="text-[11px] text-[var(--text-faint)]">{g.title}</div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                      {items.map((item) => {
                        const snap = sourceSnaps.get(item.key)!;
                        return (
                          <label
                            key={item.key}
                            className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-[11.5px] hover:bg-[var(--bg-hover)]/50"
                          >
                            <input
                              type="checkbox"
                              data-sp-key={item.key}
                              checked={selectedKeys.has(item.key)}
                              disabled={locked}
                              onChange={() => toggleKey(item.key)}
                            />
                            <span className="truncate text-[var(--text)]">{zh ? item.zh : item.en}</span>
                            <span className={`ml-auto shrink-0 font-mono text-[10.5px] tabular-nums ${snap.touched ? 'text-[var(--accent)]' : 'text-[var(--text-faint)]'}`}>
                              {snap.display}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="shrink-0 rounded-[6px] border border-[var(--border)] bg-black/25 p-2.5">
              <div className="mb-1 flex items-center justify-between gap-2">
                <strong className="text-[11.5px] text-[var(--text)]">{zh ? '覆盖提醒' : 'Overwrite notice'}</strong>
                <span data-sp-count="1" className="text-[10.5px] text-[var(--text-muted)]">
                  {zh ? `${selectedKeys.size} 项 · ${chosenTargets.length} 个目标` : `${selectedKeys.size} items · ${chosenTargets.length} targets`}
                </span>
              </div>
              {loading ? (
                <p className="text-[11px] text-[var(--text-muted)]">{zh ? '正在读取目标镜头参数…' : 'Reading target clip grades…'}</p>
              ) : (
                <div
                  data-sp-notice="1"
                  aria-live="polite"
                  className={`max-h-[min(18vh,135px)] overflow-y-auto border-l-2 pl-2 text-[11px] leading-[1.6] ${
                    report.hasConflict ? 'border-[#ffca78] text-[#ffca78]' : 'border-[#66dadd] text-[#66dadd]'
                  }`}
                >
                  {!chosenTargets.length ? (
                    <span>{zh ? gradeZh.noTargets : 'Select at least one target clip.'}</span>
                  ) : !selectedKeys.size ? (
                    <span>{zh ? '请勾选需要粘贴的参数。' : 'Check at least one color parameter to paste.'}</span>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {report.targets.map((t) => {
                        const overwriteText = t.overwrites.length
                          ? `${zh ? '将覆盖 ' : 'Will overwrite '}${t.overwrites.map((o) => `${o.label} ${o.before} → ${o.after}`).join(zh ? '、' : ', ')}`
                          : (zh ? '无已有调节被替换' : 'No existing adjustments overwritten');
                        const preserveText = t.preserves.length
                          ? `${zh ? '。保留 ' : '. Keeps '}${t.preserves.slice(0, 6).map((p) => `${p.label} ${p.value}`).join(zh ? '、' : ', ')}${t.preserves.length > 6 ? (zh ? ` 等 ${t.preserves.length} 项` : ` +${t.preserves.length - 6} more`) : ''}`
                          : '';
                        return (
                          <div key={t.clipId} data-sp-target-notice={t.clipId} className="[overflow-wrap:anywhere]">
                            <strong className="text-[var(--text)]">{t.name}</strong>{' '}
                            {t.noop
                              ? (zh ? gradeZh.alreadyMatches : 'Selected parameters already match source.')
                              : `${overwriteText}${preserveText}`}
                          </div>
                        );
                      })}
                      {report.warnings.map((w, i) => (
                        <div key={i} className="text-[#ffca78]">{w}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {error ? (
              <div data-sp-error="1" role="alert" className="max-h-[18vh] shrink-0 overflow-y-auto whitespace-pre-line rounded-[6px] border border-[var(--err)] bg-[color-mix(in_srgb,var(--err)_12%,transparent)] px-2.5 py-1.5 text-[11.5px] text-[var(--err)] [overflow-wrap:anywhere]">
                {rollbackFailed && <strong className="block">{zh ? gradeZh.rollbackWarning : 'Rollback failed. Some grades may have changed. Check these files and reopen to refresh.'}</strong>}
                {error}
              </div>
            ) : null}
          </div>

          <CardActions>
            <CardButton weight="quiet" disabled={applying} onClick={onClose}>
              {zh ? '取消' : 'Cancel'}
            </CardButton>
            <CardButton
              weight="primary"
              data-sp-apply="1"
              disabled={loading || locked || !mergedText || !report.hasAnyChange}
              onClick={() => { void confirmPaste(); }}
            >
              <span className="inline-flex items-center gap-1.5">
                <ClipboardPaste size={13} aria-hidden />
                {buttonLabel}
              </span>
            </CardButton>
          </CardActions>
        </Card>
      </div>
    </div>,
    document.body,
  );
}

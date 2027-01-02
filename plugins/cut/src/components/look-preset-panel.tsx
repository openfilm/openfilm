/**
 * Color look preset browser/manager (`LookPresetPanel`) and before/after compare bar (`ColorCompareBar`)
 * mounted at the top of the inspector's Basic color page.
 */
import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import { Check, Download, FileBox, Pencil, RefreshCw, Save, Star, Trash2, Upload, X } from 'lucide-react';
import type { useT } from 'openfilm/studio/react';
import { numbersAt } from '../lib/color-keys';
import { momentOf } from '../lib/color-moment';
import {
  ADJUST_KEYS,
  MAX_PRESET_LUT_BYTES,
  OFFICIAL_LOOKS,
  chainOf,
  lookLayerOf,
  isImportedLut,
  lutProjectPath,
  sha256Hex,
  validateLookPreset,
  type AdjustKey,
} from 'openfilm/color';
import {
  applyLookWrite,
  clipFilter,
  clipLut,
  lutBasePath,
  lutWrite,
  wornPath,
  type AppliedLook,
  type ColorClip,
  type ColorFilter,
  type ColorWrite,
} from '../lib/clip-color';
import { STANDARD, readColorTexts, type ColorHost } from '../lib/color-files';
import type { CompareMode } from '../lib/color-compare';
import { lookDisplayName, useLookPresets, type LookPreset } from '../lib/look-presets';
import {
  captureLookLut,
  captureLookPreset,
  chainInputSpaceHint,
  exportChainCube,
  exportLookPresetJson,
  lutTextOfPreset,
  readLookPresetJson,
  suggestNextPresetName,
} from '../lib/look-transfer';
import { fieldStyles } from './inspector-fields';
import type { Motion } from '@openfilm/film/page';

type T = ReturnType<typeof useT>;
type Tab = 'official' | 'mine' | 'fav';
type CubeSize = 17 | 33 | 65;

interface PresetCardItem {
  id: string;
  name: string;
  names?: Record<string, string>;
  category: string;
  tags: readonly string[];
  favorite: boolean;
  inputSpace?: string;
  adjust?: Readonly<Record<string, number>>;
  adjustKeys?: readonly string[];
  curves?: Readonly<Record<string, readonly (readonly [number, number])[]>>;
  hueCurves?: Readonly<Record<string, readonly (readonly [number, number])[]>>;
  hsl?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  wheels?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  primaryWheels?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  filter?: { id: string; title: string; grade: any };
  filterAmount?: number;
  includes?: Readonly<Record<string, boolean>>;
  defaultAmount?: number;
  lut?: { name: string; sha256: string; size?: number; strength?: number; skin?: number; text?: string } | null;
  official: boolean;
  raw: Record<string, any>;
}

/** Triggers a browser download of a UTF-8 text file via a temporary object URL. */
export function downloadTextFile(name: string, text: string, mime = 'text/plain;charset=utf-8'): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFileStem(name: string): string {
  const cleaned = name
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || 'openfilm-look';
}

/** Small decorative swatch gradient approximating a look preset's mood. */
function swatchGradientOf(item: PresetCardItem): string {
  const adj = item.adjust ?? {};
  const sat = typeof adj.saturation === 'number' ? adj.saturation : 0;
  const temp = typeof adj.temperature === 'number' ? adj.temperature : 0;
  const exp = typeof adj.exposure === 'number' ? adj.exposure : 0;
  const contrast = typeof adj.contrast === 'number' ? adj.contrast : 0;
  if (sat <= -80) {
    return 'linear-gradient(135deg, #1b1b1d 0%, #7d7d82 52%, #ebebee 100%)';
  }
  const warm = Math.max(-1, Math.min(1, temp / 30));
  const bright = Math.max(-1, Math.min(1, exp / 1.5));
  const h1 = warm >= 0 ? 28 - warm * 12 : 208 + warm * 18;
  const h2 = warm >= 0 ? 196 - warm * 24 : 232 - warm * 18;
  const s1 = Math.max(12, Math.min(82, 48 + sat * 0.4));
  const l1 = Math.max(24, Math.min(72, 44 + bright * 16 - contrast * 0.12));
  const l2 = Math.max(30, Math.min(82, 62 + bright * 14 + contrast * 0.12));
  return `linear-gradient(135deg, hsl(${Math.round(h1)} ${Math.round(s1)}% ${Math.round(l1)}%), hsl(${Math.round(h2)} ${Math.round(s1 * 0.85)}% ${Math.round(l2)}%))`;
}

/** Before / split / after compare control bar shared by the inspector. */
export function ColorCompareBar({
  mode,
  split,
  onMode,
  t,
  compact,
}: {
  mode: CompareMode;
  split: number;
  onMode: (mode: CompareMode, split?: number) => void;
  t: T;
  compact?: boolean;
}) {
  const modes: { id: CompareMode; label: string }[] = [
    { id: 'off', label: t('plugin.cut.lookUi.compareOff') },
    { id: 'split', label: t('plugin.cut.lookUi.compareSplit') },
    { id: 'on', label: t('plugin.cut.lookUi.compareOn') },
  ];
  const splitPct = Math.round(Math.max(0, Math.min(1, split)) * 100);
  return (
    <div className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]/50 p-1.5">
      <div className="flex items-center justify-between gap-1.5">
        {!compact ? (
          <span className="truncate text-[10.5px] text-[var(--text-muted)]">{t('plugin.cut.lookUi.compareTitle')}</span>
        ) : null}
        <span className="ml-auto text-[10px] tabular-nums text-[var(--text-faint)]">Shift+D</span>
      </div>
      <div className="flex items-center gap-0.5 rounded-[5px] bg-[var(--bg-field)] p-0.5">
        {modes.map((m) => {
          const active = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              data-compare-mode={m.id}
              aria-pressed={active}
              onClick={() => onMode(m.id, m.id === 'split' ? split : undefined)}
              className={`flex h-6 min-w-0 flex-1 items-center justify-center truncate rounded-[4px] px-1.5 text-[10.5px] font-medium transition ${
                active
                  ? 'bg-[var(--bg-picked)] font-semibold text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </div>
      {mode === 'split' ? (
        <div className="flex items-center gap-2 px-0.5">
          <span className="shrink-0 text-[10px] text-[var(--text-muted)]">{t('plugin.cut.lookUi.splitPos')}</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={splitPct}
            data-compare-split-slider="1"
            aria-label={t('plugin.cut.lookUi.splitPos')}
            onChange={(e) => onMode('split', Number(e.target.value) / 100)}
            className="h-3 min-w-0 flex-1 cursor-pointer accent-[var(--accent)]"
          />
          <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-[var(--text-muted)]">{splitPct}%</span>
        </div>
      ) : null}
    </div>
  );
}

/** Personal & official look presets panel: browse, apply, save, rename, overwrite, delete+undo, import/export. */
export function LookPresetPanel({
  clips,
  motions, moment, ownText, filterFor,
  host,
  text,
  ready,
  write,
  show,
  revert,
  allowHue,
  t,
  lang,
}: {
  clips: readonly ColorClip[];
  motions: readonly Motion[];
  moment: number;
  ownText: string | null;
  filterFor: (slug: string) => ColorFilter | null;
  host: ColorHost;
  text: (p: string) => string | null | undefined;
  ready: boolean;
  write: (w: ColorWrite) => Promise<boolean>;
  show: (w: ColorWrite) => void;
  revert: () => void;
  allowHue: boolean;
  t: T;
  lang: string;
}) {
  const { presets, loading, refresh, save, patch, remove } = useLookPresets();
  const first = clips[0];
  const motion = motions[0] ?? {};
  // Use the layer already evaluated by the inspector, even on clips with no static file.
  const snapshotText = (path: string) => first && path === wornPath(first) ? ownText : text(path);
  const worn = first && clipFilter(first);
  const filter = worn && filterFor(worn.slug);
  const strength = numbersAt(motion, 'color-filter', moment)?.[0];
  const currentFilterMeta = worn && filter ? { filter, amount: strength == null ? worn.amount : Math.round(strength) / 100 } : null;
  const currentLutPath = first ? clipLut(first) : null;
  const lutAmount = numbersAt(motion, 'color-lut', moment)?.[0];

  const [tab, setTab] = React.useState<Tab>('official');
  const [query, setQuery] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<string | null>(null);
  const [importMsg, setImportMsg] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Inline save-current form state
  const [saveOpen, setSaveOpen] = React.useState(false);
  const [saveName, setSaveName] = React.useState('');
  const [saveCategory, setSaveCategory] = React.useState('custom');
  const [saveAdjustKeys, setSaveAdjustKeys] = React.useState<Set<AdjustKey>>(() => new Set());
  const [saveInc, setSaveInc] = React.useState<Record<string, boolean>>({
    adjust: true,
    hsl: false,
    curves: false,
    wheels: false,
    primaryWheels: false,
    extra: false,
    hueCurves: false,
    filter: false,
    lut: false,
  });

  // Inline rename / overwrite / delete-confirm / undo state
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [renameDraft, setRenameDraft] = React.useState('');
  const [overwriteConfirmId, setOverwriteConfirmId] = React.useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = React.useState<string | null>(null);
  const [undoDeleted, setUndoDeleted] = React.useState<{ preset: LookPreset; lutText?: string } | null>(null);
  const undoTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Export .cube inline box state
  const [cubeSource, setCubeSource] = React.useState<
    | { kind: 'current' }
    | { kind: 'preset'; item: PresetCardItem }
    | null
  >(null);
  const [cubeSize, setCubeSize] = React.useState<CubeSize>(33);

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => () => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
  }, []);

  const officialItems = React.useMemo<PresetCardItem[]>(
    () =>
      OFFICIAL_LOOKS.map((p) => ({
        id: p.id,
        name: p.name,
        names: p.names,
        category: p.category,
        tags: p.tags,
        favorite: false,
        inputSpace: p.inputSpace,
        adjust: p.adjust,
        adjustKeys: p.adjustKeys,
        curves: 'curves' in p ? (p as { curves?: Record<string, [number, number][]> }).curves : undefined,
        includes: p.includes,
        defaultAmount: p.defaultAmount,
        official: true,
        raw: p as unknown as Record<string, any>,
      })),
    [],
  );

  const personalItems = React.useMemo<PresetCardItem[]>(
    () =>
      presets.map((p) => ({
        id: p.id,
        name: p.name,
        names: p.names,
        category: p.category,
        tags: p.tags ?? [],
        favorite: Boolean(p.favorite),
        inputSpace: p.inputSpace,
        adjust: p.adjust,
        adjustKeys: p.adjustKeys,
        curves: p.curves,
        hueCurves: p.hueCurves,
        hsl: p.hsl,
        wheels: p.wheels,
        primaryWheels: p.primaryWheels,
        filter: p.filter,
        filterAmount: p.filterAmount,
        includes: p.includes,
        defaultAmount: p.defaultAmount,
        lut: p.lut ?? null,
        official: false,
        raw: p as unknown as Record<string, any>,
      })),
    [presets],
  );

  const visibleItems = React.useMemo(() => {
    const source = tab === 'official'
      ? officialItems
      : tab === 'fav'
        ? personalItems.filter((p) => p.favorite)
        : personalItems;
    const needle = query.trim().toLowerCase();
    if (!needle) return source;
    return source.filter((item) => {
      const shown = lookDisplayName(item, lang).toLowerCase();
      return (
        shown.includes(needle)
        || item.name.toLowerCase().includes(needle)
        || item.category.toLowerCase().includes(needle)
        || item.tags.some((tag) => tag.toLowerCase().includes(needle))
      );
    });
  }, [tab, officialItems, personalItems, query, lang]);

  /** Reads the first clip's current imported LUT (base file + strength + sha256) for capturing into a preset. */
  const readCurrentLutMeta = React.useCallback(async () => {
    if (!currentLutPath) return null;
    const read = async (path: string) => (await readColorTexts(host.projectId, [path]))(path);
    const lut = await captureLookLut(currentLutPath, read, lutAmount, first, host.lutEntries);
    if (!lut) throw new Error(lang.startsWith('zh')
      ? gradeZh.unverifiedOriginal
      : 'The original LUT is missing or could not be verified. The baked look still plays. Nothing was saved.');
    return lut;
  }, [currentLutPath, host.projectId, host.lutEntries, first, lutAmount, lang]);

  const openSaveForm = () => {
    setError(null);
    setStatus(null);
    setImportMsg(null);
    const layer = lookLayerOf(ownText);
    setSaveName(suggestNextPresetName(presets));
    setSaveCategory('custom');
    setSaveAdjustKeys(new Set(ADJUST_KEYS.filter((k) => layer.adjustKeys.includes(k))));
    setSaveInc({
      adjust: Boolean(layer.adjust),
      hsl: Boolean(layer.hsl),
      curves: Boolean(layer.curves),
      wheels: Boolean(layer.wheels),
      primaryWheels: Boolean(layer.primaryWheels),
      extra: Boolean(layer.extra),
      hueCurves: allowHue && Boolean(layer.hueCurves),
      filter: Boolean(currentFilterMeta),
      lut: Boolean(currentLutPath),
    });
    setSaveOpen(true);
  };

  const handleConfirmSave = async () => {
    setError(null);
    setStatus(null);
    if (!clips.length) return;
    setBusy(true);
    try {
      const lutMeta = saveInc.lut ? await readCurrentLutMeta() : null;
      const pickedKeys = ADJUST_KEYS.filter((k) => saveAdjustKeys.has(k));
      const captured = captureLookPreset(clips, snapshotText, {
        name: saveName.trim(),
        category: saveCategory.trim() || 'custom',
        includes: {
          adjust: Boolean(saveInc.adjust && pickedKeys.length > 0),
          hsl: Boolean(saveInc.hsl),
          curves: Boolean(saveInc.curves),
          wheels: Boolean(saveInc.wheels),
          primaryWheels: Boolean(saveInc.primaryWheels),
          extra: Boolean(saveInc.extra),
          hueCurves: Boolean(allowHue && saveInc.hueCurves),
          filter: Boolean(saveInc.filter && currentFilterMeta),
          lut: Boolean(saveInc.lut && lutMeta),
        },
        adjustKeys: pickedKeys,
        filter: saveInc.filter ? currentFilterMeta?.filter ?? null : null,
        filterAmount: saveInc.filter ? currentFilterMeta?.amount : undefined,
        lut: lutMeta,
      });
      await save({ preset: captured });
      setSaveOpen(false);
      setQuery('');
      setTab('mine');
      setStatus(t('plugin.cut.lookUi.savedOk'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApplyPreset = async (item: PresetCardItem) => {
    setError(null);
    setStatus(null);
    setImportMsg(null);
    if (!clips.length || !ready) return;
    setBusy(true);
    try {
      let lutText: string | null = null;
      let lutPath: string | null = null;
      if (item.lut) {
        lutText = await lutTextOfPreset(item, text);
        if (!lutText) {
          setError(t('plugin.cut.lookUi.applyFail'));
          return;
        }
        lutPath = lutProjectPath(item.lut.name, item.lut.sha256);
      }
      const { write: nextWrite, skipped } = applyLookWrite(
        clips,
        text,
        item.raw as AppliedLook,
        STANDARD,
        { allowHue, lutText, lutPath, motions },
      );
      const changed = nextWrite.styles.length > 0 || nextWrite.files.length > 0 || Boolean(nextWrite.motions?.length);
      if (changed) {
        show(nextWrite);
        if (!await write(nextWrite)) {
          setError(t('plugin.cut.lookUi.applyFail'));
          return;
        }
      }
      if (skipped.length > 0) {
        setStatus(t('plugin.cut.lookUi.skippedParts').replace('{parts}', skipped.join(', ')));
      } else {
        setStatus(changed ? t('plugin.cut.lookUi.appliedOk') : t('plugin.cut.lookUi.alreadyMatches'));
      }
    } catch (err) {
      revert();
      setError(err instanceof Error ? err.message : t('plugin.cut.lookUi.applyFail'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleFav = async (item: PresetCardItem) => {
    setError(null);
    try {
      await patch(item.id, { favorite: !item.favorite });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportPresetJson = async (item: PresetCardItem) => {
    setError(null);
    try {
      let payload: Record<string, any> = item.raw;
      if (item.lut && !item.lut.text) {
        const resolved = await lutTextOfPreset(item, text);
        if (resolved) {
          payload = { ...item.raw, lut: { ...item.lut, text: resolved } };
        }
      }
      const jsonText = exportLookPresetJson(payload);
      downloadTextFile(`${safeFileStem(item.name)}.oflook.json`, jsonText, 'application/json;charset=utf-8');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportCurrentJson = async () => {
    setError(null);
    setStatus(null);
    if (!clips.length) return;
    setBusy(true);
    try {
      const lutMeta = currentLutPath ? await readCurrentLutMeta() : null;
      const captured = captureLookPreset(clips, snapshotText, {
        name: suggestNextPresetName(presets, 'OpenFilm Look'),
        category: 'custom',
        filter: currentFilterMeta?.filter ?? null,
        filterAmount: currentFilterMeta?.amount,
        lut: lutMeta,
      });
      const jsonText = exportLookPresetJson(captured);
      downloadTextFile(`${safeFileStem(captured.name)}.oflook.json`, jsonText, 'application/json;charset=utf-8');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRenameCommit = async (id: string) => {
    setError(null);
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await patch(id, { name: trimmed });
      setRenamingId(null);
      setRenameDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleOverwriteConfirm = async (item: PresetCardItem) => {
    setError(null);
    setStatus(null);
    if (!clips.length) return;
    setBusy(true);
    try {
      const lutMeta = currentLutPath ? await readCurrentLutMeta() : null;
      const captured = captureLookPreset(clips, snapshotText, {
        id: item.id,
        name: item.name,
        category: item.category,
        tags: [...item.tags],
        filter: currentFilterMeta?.filter ?? null,
        filterAmount: currentFilterMeta?.amount,
        lut: lutMeta,
      });
      await patch(item.id, {
        preset: { ...captured, favorite: item.favorite },
      });
      setOverwriteConfirmId(null);
      setStatus(t('plugin.cut.lookUi.savedOk'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteConfirm = async (item: PresetCardItem) => {
    setError(null);
    setStatus(null);
    setBusy(true);
    try {
      const cachedLutText = item.lut ? await lutTextOfPreset(item, text).catch(() => null) : null;
      const deleted = await remove(item.id);
      const snapshot = (deleted ?? (item.raw as LookPreset));
      setDeleteConfirmId(null);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      setUndoDeleted({ preset: snapshot, ...(cachedLutText ? { lutText: cachedLutText } : {}) });
      undoTimerRef.current = setTimeout(() => {
        setUndoDeleted(null);
        undoTimerRef.current = null;
      }, 8000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    setError(null);
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const restore = undoDeleted;
    setUndoDeleted(null);
    setBusy(true);
    try {
      await save({ preset: restore.preset, lutText: restore.lutText, keepId: true });
      setStatus(t('plugin.cut.lookUi.savedOk'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setStatus(null);
    setImportMsg(null);
    setBusy(true);
    let okCount = 0;
    let failCount = 0;
    const reasons: string[] = [];
    try {
      for (const file of Array.from(fileList)) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.cube')) {
          if (file.size > MAX_PRESET_LUT_BYTES) {
            failCount++;
            reasons.push(`${file.name}: ${t('plugin.cut.lookUi.lutTooBig')}`);
            continue;
          }
          try {
            const lutText = await file.text();
            const hash = await sha256Hex(lutText);
            const displayName = file.name.replace(/\.cube$/i, '').trim() || 'LUT';
            const checked = validateLookPreset({
              kind: 'lut3d',
              name: displayName,
              category: 'lut',
              includes: { lut: true },
              lut: { name: file.name, sha256: hash, strength: 1, text: lutText },
            });
            if (!checked.ok) {
              failCount++;
              reasons.push(`${file.name}: ${checked.error}`);
              continue;
            }
            await save({ preset: checked.preset });
            if (clips.length > 0) {
              const targetPath = lutProjectPath(checked.preset.lut.name, hash);
              const nextWrite = lutWrite(clips, { path: targetPath, text: lutText });
              if (nextWrite.styles.length || nextWrite.files.length) {
                if (!(await write(nextWrite))) reasons.push(`${file.name}: ${t('plugin.cut.lookUi.applyFail')}`);
              }
            }
            okCount++;
          } catch (err) {
            failCount++;
            reasons.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
          }
        } else if (lower.endsWith('.json')) {
          try {
            const parsed = await readLookPresetJson(file, t('plugin.cut.lookUi.jsonTooBig'));
            const checked = validateLookPreset(parsed);
            if (!checked.ok) {
              failCount++;
              reasons.push(`${file.name}: ${checked.error}`);
              continue;
            }
            await save({ preset: checked.preset });
            okCount++;
          } catch (err) {
            failCount++;
            reasons.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
          }
        } else {
          failCount++;
          reasons.push(`${file.name}: unsupported file type`);
        }
      }
      const summary = t('plugin.cut.lookUi.importResult')
        .replace('{ok}', String(okCount))
        .replace('{fail}', String(failCount));
      setImportMsg(reasons.length ? `${summary} (${reasons.join('; ')})` : summary);
      if (okCount > 0) {
        setQuery('');
        setTab('mine');
      }
    } finally {
      setBusy(false);
    }
  };

  const currentChain = React.useMemo(() => (first ? chainOf(first.style) : []), [first]);
  const cubeChainInfo = React.useMemo(() => {
    if (!cubeSource) return null;
    if (cubeSource.kind === 'current') {
      return {
        // A keyed adjustment can produce a layer without a static LUT on disk.
        empty: !first || (!currentChain.length && !chainOf(momentOf(first, motion, moment, text, filterFor, STANDARD).clip.style).length),
        inputHint: chainInputSpaceHint(currentChain),
        hasImportedLut: currentChain.some(isImportedLut),
        title: first?.id ? `look-${first.id}` : 'openfilm-look',
      };
    }
    return {
      empty: false,
      inputHint: cubeSource.item.inputSpace === 'rec709-sdr' || !cubeSource.item.inputSpace
        ? 'Rec.709 SDR'
        : cubeSource.item.inputSpace,
      hasImportedLut: Boolean(cubeSource.item.lut),
      title: cubeSource.item.name,
    };
  }, [cubeSource, currentChain, first, motion, moment, text, filterFor]);

  const handleConfirmExportCube = async () => {
    if (!cubeSource || !cubeChainInfo || cubeChainInfo.empty) return;
    setError(null);
    setBusy(true);
    try {
      if (cubeSource.kind === 'current') {
        const paths = currentLutPath ? [...currentChain, lutBasePath(currentLutPath)] : currentChain;
        const freshText = await readColorTexts(host.projectId, paths);
        const now = momentOf(first!, motion, moment, freshText, filterFor, STANDARD);
        const files = new Map(now.files.map((f) => [f.path, f.text]));
        const cube = exportChainCube(chainOf(now.clip.style), (p) => files.get(p) ?? freshText(p), cubeSize, cubeChainInfo.title);
        downloadTextFile(`${safeFileStem(cubeChainInfo.title)}-${cubeSize}.cube`, cube, 'text/plain;charset=utf-8');
      } else {
        const item = cubeSource.item;
        let lutText: string | null = null;
        let lutPath: string | null = null;
        if (item.lut) {
          lutText = await lutTextOfPreset(item, text);
          if (!lutText) {
            setError(t('plugin.cut.lookUi.applyFail'));
            return;
          }
          lutPath = lutProjectPath(item.lut.name, item.lut.sha256);
        }
        const { write: virtualWrite } = applyLookWrite(
          [{ id: 'export-cube', style: undefined }],
          () => null,
          item.raw as AppliedLook,
          STANDARD,
          { allowHue: true, lutText, lutPath },
        );
        const virtualChain = chainOf(virtualWrite.styles[0]?.style);
        const fileMap = new Map(virtualWrite.files.map((f) => [f.path, f.text]));
        const virtualText = (p: string) => fileMap.get(p) ?? STANDARD[p] ?? null;
        const cube = exportChainCube(virtualChain, virtualText, cubeSize, item.name);
        downloadTextFile(`${safeFileStem(item.name)}-${cubeSize}.cube`, cube, 'text/plain;charset=utf-8');
      }
      setCubeSource(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleSaveKey = (key: AdjustKey) => {
    setSaveAdjustKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const incOptions: { key: string; label: string; visible: boolean }[] = [
    { key: 'adjust', label: t('plugin.cut.lookUi.attrAdjust'), visible: true },
    { key: 'hsl', label: t('plugin.cut.lookUi.attrHsl'), visible: true },
    { key: 'curves', label: t('plugin.cut.lookUi.attrCurves'), visible: true },
    { key: 'primaryWheels', label: `${t('plugin.cut.inspector.wheelSets.primary')} ${t('plugin.cut.lookUi.attrWheels')}`, visible: true },
    { key: 'wheels', label: `${t('plugin.cut.inspector.wheelSets.log')} ${t('plugin.cut.lookUi.attrWheels')}`, visible: true },
    { key: 'hueCurves', label: t('plugin.cut.lookUi.attrHueCurves'), visible: allowHue },
    { key: 'extra', label: lang.startsWith('zh') ? '扩展调色' : 'Extra grading', visible: true },
    { key: 'filter', label: t('plugin.cut.lookUi.attrFilter'), visible: Boolean(currentFilterMeta) },
    { key: 'lut', label: t('plugin.cut.lookUi.attrLut'), visible: Boolean(currentLutPath) },
  ];

  return (
    <div className="flex flex-col gap-2 border-b border-[var(--border)] pb-2.5">
      <div className={fieldStyles.part}>
        <h4>{t('plugin.cut.lookUi.title')}</h4>
          <span className="flex items-center gap-1">
            <button
              type="button"
              data-look-action="save-current"
              disabled={!ready || busy || !clips.length}
              onClick={openSaveForm}
              className="flex h-5 items-center gap-1 rounded-[4px] bg-[var(--bg-field)] px-1.5 text-[10px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Save size={10} aria-hidden />
              {t('plugin.cut.lookUi.saveCurrent')}
            </button>
            <button
              type="button"
              data-look-action="import"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="flex h-5 items-center gap-1 rounded-[4px] bg-[var(--bg-field)] px-1.5 text-[10px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Upload size={10} aria-hidden />
              {t('plugin.cut.lookUi.importBtn')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.cube"
              multiple
              hidden
              data-look-file-input="1"
              onChange={(e) => {
                const files = e.currentTarget.files;
                void handleImportFiles(files).finally(() => {
                  if (fileInputRef.current) fileInputRef.current.value = '';
                });
              }}
            />
          </span>
      </div>

      {/* Source tabs */}
      <div className="flex items-center gap-0.5 rounded-[5px] bg-[var(--bg-field)] p-0.5">
        {(['official', 'mine', 'fav'] as const).map((id) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              data-look-tab={id}
              aria-pressed={active}
              onClick={() => {
                setTab(id);
                if (id !== 'official') void refresh().catch((err) => setError(String(err)));
              }}
              className={`flex h-6 min-w-0 flex-1 items-center justify-center truncate rounded-[4px] px-1.5 text-[10.5px] font-medium transition ${
                active
                  ? 'bg-[var(--bg-picked)] font-semibold text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {t(`plugin.cut.lookUi.${id}`)}
            </button>
          );
        })}
      </div>

      {/* Search */}
      <input
        type="search"
        value={query}
        data-look-search="1"
        placeholder={t('plugin.cut.lookUi.search')}
        aria-label={t('plugin.cut.lookUi.search')}
        onChange={(e) => setQuery(e.target.value)}
        className="h-[26px] w-full rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none ring-1 ring-inset ring-transparent placeholder:text-[var(--text-faint)] focus:ring-[var(--accent)]"
      />

      {/* Save-current inline form */}
      {saveOpen ? (
        <div className="flex flex-col gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]/60 p-2">
          <div className="flex flex-col gap-1">
            <label className="text-[10px] text-[var(--text-muted)]">{t('plugin.cut.lookUi.nameLabel')}</label>
            <input
              type="text"
              data-save-name-input="1"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              className="h-6 w-full rounded-[4px] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--accent)]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[10px] text-[var(--text-muted)]">{t('plugin.cut.lookUi.categoryLabel')}</label>
            <input
              type="text"
              data-save-category-input="1"
              value={saveCategory}
              onChange={(e) => setSaveCategory(e.target.value)}
              className="h-6 w-full rounded-[4px] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--accent)]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[10px] text-[var(--text-muted)]">{t('plugin.cut.lookUi.attrsTitle')}</span>
            <div className="flex flex-wrap gap-x-2.5 gap-y-1">
              {incOptions.filter((opt) => opt.visible).map((opt) => (
                <label key={opt.key} className="flex cursor-pointer items-center gap-1 text-[10.5px] text-[var(--text)]">
                  <input
                    type="checkbox"
                    data-save-inc={opt.key}
                    checked={Boolean(saveInc[opt.key])}
                    onChange={(e) => setSaveInc((prev) => ({ ...prev, [opt.key]: e.target.checked }))}
                  />
                  {opt.label}
                </label>
              ))}
            </div>
            {!allowHue ? (
              <p className="text-[10px] leading-[14px] text-[var(--text-faint)]">{t('plugin.cut.lookUi.hueOnlyVideo')}</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[10px] text-[var(--text-muted)]">{t('plugin.cut.lookUi.includeKeysTitle')}</span>
            <div className="flex flex-wrap gap-1">
              {ADJUST_KEYS.map((key) => {
                const checked = saveAdjustKeys.has(key);
                return (
                  <label
                    key={key}
                    className={`flex cursor-pointer items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[10px] transition ${
                      checked ? 'bg-[var(--bg-picked)] text-[var(--accent)]' : 'bg-[var(--bg-panel)] text-[var(--text-muted)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      data-save-adjust-key={key}
                      checked={checked}
                      onChange={() => toggleSaveKey(key)}
                      className="h-3 w-3"
                    />
                    {t(`plugin.cut.inspector.colorKeys.${key}`)}
                  </label>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setSaveOpen(false)}
              className="h-6 rounded-[4px] px-2 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
            >
              {t('plugin.cut.lookUi.cancelBtn')}
            </button>
            <button
              type="button"
              data-look-action="confirm-save"
              disabled={busy || !saveName.trim()}
              onClick={() => { void handleConfirmSave(); }}
              className="h-6 rounded-[4px] bg-[var(--accent)] px-2.5 text-[10.5px] font-medium text-white transition hover:opacity-90 disabled:opacity-45"
            >
              {t('plugin.cut.lookUi.saveBtn')}
            </button>
          </div>
        </div>
      ) : null}

      {/* Undo delete banner */}
      {undoDeleted ? (
        <div className="flex items-center justify-between gap-2 rounded-[5px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1 text-[10.5px] text-[var(--text)]">
          <span className="truncate">{t('plugin.cut.lookUi.deleted')}</span>
          <button
            type="button"
            data-look-action="undo-delete"
            onClick={() => { void handleUndoDelete(); }}
            className="shrink-0 font-medium text-[var(--accent)] hover:underline"
          >
            {t('plugin.cut.lookUi.undoDelete')}
          </button>
        </div>
      ) : null}

      {/* Preset cards */}
      <div className="flex max-h-[210px] flex-col gap-1 overflow-y-auto pr-0.5">
        {loading && tab !== 'official' && visibleItems.length === 0 ? (
          <p className="py-2 text-center text-[10.5px] text-[var(--text-faint)]">…</p>
        ) : visibleItems.length === 0 ? (
          <p className="py-2 text-center text-[10.5px] text-[var(--text-faint)]">{t('plugin.cut.lookUi.noMatch')}</p>
        ) : (
          visibleItems.map((item) => {
            const label = lookDisplayName(item, lang);
            const isRenaming = renamingId === item.id;
            const isOverwriteConfirm = overwriteConfirmId === item.id;
            const isDeleteConfirm = deleteConfirmId === item.id;
            return (
              <div
                key={item.id}
                className="flex flex-col gap-1 rounded-[5px] border border-[var(--border)] bg-[var(--bg-field)]/60 p-1 transition hover:border-[var(--border-strong,var(--border))]"
              >
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-look-card={item.id}
                    disabled={!ready || busy || !clips.length}
                    onClick={() => { void handleApplyPreset(item); }}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-[4px] px-1 py-0.5 text-left transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  >
                    <span
                      className="h-5 w-5 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.2)]"
                      style={{ background: swatchGradientOf(item) }}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-[var(--text)]" title={label}>
                      {label}
                    </span>
                    {item.official ? (
                      <span className="shrink-0 rounded bg-[var(--bg-panel)] px-1 py-px text-[9px] text-[var(--text-faint)]">
                        {t('plugin.cut.lookUi.officialBadge')}
                      </span>
                    ) : null}
                  </button>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {!item.official ? (
                      <button
                        type="button"
                        data-look-btn="fav"
                        data-look-id={item.id}
                        title={t(item.favorite ? 'plugin.cut.lookUi.unfavorite' : 'plugin.cut.lookUi.favorite')}
                        aria-label={t(item.favorite ? 'plugin.cut.lookUi.unfavorite' : 'plugin.cut.lookUi.favorite')}
                        onClick={() => { void handleToggleFav(item); }}
                        className={`flex h-5 w-5 items-center justify-center rounded-[4px] transition hover:bg-[var(--bg-hover)] ${
                          item.favorite ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        <Star size={11} fill={item.favorite ? 'currentColor' : 'none'} />
                      </button>
                    ) : null}

                    <button
                      type="button"
                      data-look-btn="export-json"
                      data-look-id={item.id}
                      title={t('plugin.cut.lookUi.exportJson')}
                      aria-label={t('plugin.cut.lookUi.exportJson')}
                      onClick={() => { void handleExportPresetJson(item); }}
                      className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                    >
                      <Download size={11} />
                    </button>

                    <button
                      type="button"
                      data-look-btn="export-cube"
                      data-look-id={item.id}
                      title={t('plugin.cut.lookUi.exportCube')}
                      aria-label={t('plugin.cut.lookUi.exportCube')}
                      onClick={() => {
                        setError(null);
                        setCubeSource({ kind: 'preset', item });
                      }}
                      className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                    >
                      <FileBox size={11} />
                    </button>

                    {!item.official ? (
                      <>
                        <button
                          type="button"
                          data-look-btn="rename"
                          data-look-id={item.id}
                          title={t('plugin.cut.lookUi.rename')}
                          aria-label={t('plugin.cut.lookUi.rename')}
                          onClick={() => {
                            setRenamingId(isRenaming ? null : item.id);
                            setRenameDraft(item.name);
                            setOverwriteConfirmId(null);
                            setDeleteConfirmId(null);
                          }}
                          className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                        >
                          <Pencil size={11} />
                        </button>

                        <button
                          type="button"
                          data-look-btn="overwrite"
                          data-look-id={item.id}
                          title={t('plugin.cut.lookUi.overwrite')}
                          aria-label={t('plugin.cut.lookUi.overwrite')}
                          onClick={() => {
                            if (isOverwriteConfirm) {
                              void handleOverwriteConfirm(item);
                            } else {
                              setOverwriteConfirmId(item.id);
                              setDeleteConfirmId(null);
                              setRenamingId(null);
                            }
                          }}
                          className={`flex h-5 w-5 items-center justify-center rounded-[4px] transition hover:bg-[var(--bg-hover)] ${
                            isOverwriteConfirm ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                          }`}
                        >
                          <RefreshCw size={11} />
                        </button>

                        <button
                          type="button"
                          data-look-btn="delete"
                          data-look-id={item.id}
                          title={t('plugin.cut.lookUi.deleteBtn')}
                          aria-label={t('plugin.cut.lookUi.deleteBtn')}
                          onClick={() => {
                            setDeleteConfirmId(isDeleteConfirm ? null : item.id);
                            setOverwriteConfirmId(null);
                            setRenamingId(null);
                          }}
                          className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--err,var(--warn))]"
                        >
                          <Trash2 size={11} />
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>

                {/* Inline rename row */}
                {isRenaming ? (
                  <div className="flex items-center gap-1 pt-0.5">
                    <input
                      type="text"
                      data-look-rename-input="1"
                      value={renameDraft}
                      placeholder={t('plugin.cut.lookUi.renamePlaceholder')}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleRenameCommit(item.id);
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      className="h-6 min-w-0 flex-1 rounded-[4px] bg-[var(--bg-panel)] px-1.5 text-[11px] text-[var(--text)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--accent)]"
                    />
                    <button
                      type="button"
                      data-look-btn="rename-ok"
                      data-look-id={item.id}
                      disabled={busy || !renameDraft.trim()}
                      onClick={() => { void handleRenameCommit(item.id); }}
                      className="flex h-6 w-6 items-center justify-center rounded-[4px] bg-[var(--accent)] text-white disabled:opacity-45"
                    >
                      <Check size={11} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingId(null)}
                      className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ) : null}

                {/* Inline overwrite confirmation */}
                {isOverwriteConfirm ? (
                  <div className="flex items-center justify-between gap-1 rounded-[4px] bg-[var(--bg-panel)] px-1.5 py-1 text-[10px]">
                    <span className="truncate text-[var(--text-muted)]">{t('plugin.cut.lookUi.overwriteConfirm')}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        data-look-btn="overwrite-confirm"
                        data-look-id={item.id}
                        disabled={busy}
                        onClick={() => { void handleOverwriteConfirm(item); }}
                        className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] text-white"
                      >
                        {t('plugin.cut.lookUi.saveBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setOverwriteConfirmId(null)}
                        className="rounded px-1 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                      >
                        {t('plugin.cut.lookUi.cancelBtn')}
                      </button>
                    </span>
                  </div>
                ) : null}

                {/* Inline delete confirmation */}
                {isDeleteConfirm ? (
                  <div className="flex items-center justify-end gap-1 rounded-[4px] bg-[var(--bg-panel)] px-1.5 py-1 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmId(null)}
                      className="rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                    >
                      {t('plugin.cut.lookUi.cancelBtn')}
                    </button>
                    <button
                      type="button"
                      data-look-btn="delete-confirm"
                      data-look-id={item.id}
                      disabled={busy}
                      onClick={() => { void handleDeleteConfirm(item); }}
                      className="rounded bg-[var(--err,#d94848)] px-1.5 py-0.5 text-[10px] text-white"
                    >
                      {t('plugin.cut.lookUi.confirmDelete')}
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* Export .cube inline box */}
      {cubeSource && cubeChainInfo ? (
        <div
          data-cube-export-box="1"
          className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]/70 p-2 text-[10.5px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--text)]">{t('plugin.cut.lookUi.exportCube')}</span>
            <button
              type="button"
              onClick={() => setCubeSource(null)}
              aria-label={t('plugin.cut.lookUi.cancelBtn')}
              className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              <X size={11} />
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <label className="text-[var(--text-muted)]">{t('plugin.cut.lookUi.cubeSize')}</label>
            <select
              data-cube-size-select="1"
              value={cubeSize}
              onChange={(e) => setCubeSize(Number(e.target.value) as CubeSize)}
              className="h-6 rounded-[4px] bg-[var(--bg-panel)] px-1.5 text-[10.5px] text-[var(--text)] outline-none ring-1 ring-[var(--border)]"
            >
              <option value={17}>17³</option>
              <option value={33}>33³</option>
              <option value={65}>65³</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">{t('plugin.cut.lookUi.cubeInput')}</span>
            <span className="truncate text-[var(--text)]">{cubeChainInfo.inputHint}</span>
          </div>
          <p className="text-[10px] leading-[14px] text-[var(--text-faint)]">{t('plugin.cut.lookUi.cubeBakeNote')}</p>
          {cubeChainInfo.hasImportedLut ? (
            <p className="text-[10px] leading-[14px] text-[var(--warn,#e5a93c)]">{t('plugin.cut.lookUi.cubeLutRights')}</p>
          ) : null}
          {cubeChainInfo.empty ? (
            <p className="text-[10px] leading-[14px] text-[var(--text-faint)]">{t('plugin.cut.lookUi.emptyChain')}</p>
          ) : null}
          <div className="flex justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setCubeSource(null)}
              className="h-6 rounded-[4px] px-2 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              {t('plugin.cut.lookUi.cancelBtn')}
            </button>
            <button
              type="button"
              data-look-action="confirm-export-cube"
              disabled={busy || cubeChainInfo.empty}
              onClick={() => { void handleConfirmExportCube(); }}
              className="h-6 rounded-[4px] bg-[var(--accent)] px-2.5 text-[10.5px] font-medium text-white transition hover:opacity-90 disabled:opacity-45"
            >
              {t('plugin.cut.lookUi.confirmExportCube')}
            </button>
          </div>
        </div>
      ) : null}

      {/* Bottom fixed row: export current .oflook.json & .cube */}
      <div className="flex items-center gap-1.5 pt-0.5">
        <button
          type="button"
          data-look-action="export-current-json"
          disabled={!ready || busy || !clips.length}
          onClick={() => { void handleExportCurrentJson(); }}
          className="flex h-6 min-w-0 flex-1 items-center justify-center gap-1 truncate rounded-[5px] bg-[var(--bg-field)] px-2 text-[10.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-45"
        >
          <Download size={11} aria-hidden />
          <span className="truncate">{t('plugin.cut.lookUi.exportJson')}</span>
        </button>
        <button
          type="button"
          data-look-action="export-current-cube"
          disabled={!ready || busy || !clips.length}
          onClick={() => {
            setError(null);
            setCubeSource({ kind: 'current' });
          }}
          className="flex h-6 min-w-0 flex-1 items-center justify-center gap-1 truncate rounded-[5px] bg-[var(--bg-field)] px-2 text-[10.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-45"
        >
          <FileBox size={11} aria-hidden />
          <span className="truncate">{t('plugin.cut.lookUi.exportCube')}</span>
        </button>
      </div>

      {/* Feedback messages */}
      {importMsg ? (
        <p data-look-import-result="1" className="text-[10.5px] leading-[15px] text-[var(--text-muted)]">
          {importMsg}
        </p>
      ) : null}
      {error ? (
        <p data-look-error="1" className="text-[10.5px] leading-[15px] text-[var(--warn)]">
          {error}
        </p>
      ) : null}
      {status ? (
        <p data-look-status="1" role="status" className="text-[10.5px] leading-[15px] text-[var(--text-muted)]">
          {status}
        </p>
      ) : null}
    </div>
  );
}

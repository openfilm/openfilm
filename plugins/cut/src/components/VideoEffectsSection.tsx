import * as React from 'react';
import { Ban, BookmarkPlus, Check, Eye, Pencil, RotateCcw, UserRound, X } from 'lucide-react';
import {
  BEAUTY_KEYS, hasBeauty, hasVideoEffects, usePreviewPrefs, videoEffects, VISION_DEFAULTS, VISION_PROPERTIES, writeEffectPreviewMode,
  type BeautyKey, type EffectPreviewMode, type VideoEffects,
} from '@openfilm/film/page';
import type { PreviewRenderControl } from '../editor/use-preview-renders';
import { PreviewRenderControls } from './PreviewRenderControls';
import { useT } from 'openfilm/studio/react';
import { useBeautyPresets, type BeautyPreset } from 'openfilm/studio';
import type { Look } from '../lib/look';
import { MIXED, Section, SectionAction, ColorField, SelectField, SliderField } from './inspector-fields';
import { ColorSwatch } from 'openfilm/studio/ui';
export type VisionStatus = {
  phase: 'idle' | 'loading' | 'processing' | 'ready' | 'error';
  preview?: 'draft' | 'quality' | 'original' | 'cached' | 'export' | null;
  refining?: boolean; backend?: string | null; processingMs?: number | null; fps?: number | null; cache?: string | null;
  faceCount?: number;
  error?: string;
  download?: { received: number; bytes: number };
};
export type VisionStatusReader = (id: string, retry?: boolean) => Promise<VisionStatus | null | undefined>;
export type BeautyPortraitCapture = { faceDetected: boolean; thumbnail: string | null };
export type BeautyPortraitCapturer = (id: string) => Promise<BeautyPortraitCapture | null | undefined>;
type SliderKey = BeautyKey | 'texture' | 'edge' | 'shrink' | 'despill' | 'keyTolerance' | 'keySoftness';
const groups: { name: string; keys: BeautyKey[] }[] = [
  { name: 'skin', keys: ['smooth', 'blemish', 'even', 'highlights', 'light', 'warm', 'rosy', 'detail'] },
  { name: 'features', keys: ['darkCircles', 'eyeBright', 'teeth'] },
  { name: 'reshape', keys: ['slim', 'jaw', 'chin', 'eyes', 'nose'] },
  { name: 'makeup', keys: ['lip', 'blush', 'shadow'] },
];
const makeupStrengths = { lip: 0.45, blush: 0.3, shadow: 0.25 };
const presets: Record<string, Partial<Record<BeautyKey, number>>> = {
  natural: { smooth: 0.28, blemish: .15, highlights: .15, light: 0.1, even: 0.2, darkCircles: 0.25, detail: 0.12 },
  portrait: {
    smooth: 0.4,
    light: 0.16,
    rosy: 0.1,
    even: 0.25,
    darkCircles: 0.35,
    eyeBright: 0.15,
    teeth: 0.2,
    slim: 0.12,
  },
  makeup: { smooth: 0.25, light: 0.1, ...makeupStrengths },
};
const BEAUTY_EXTRA_KEYS = ['quality', 'texture', 'protectGlasses'] as const;
const BEAUTY_COLOR_DEFAULTS = {
  '--of-beauty-lip-color': '#a62138',
  '--of-beauty-blush-color': '#c45970',
  '--of-beauty-shadow-color': '#72505b',
} as const;
const makeupShades = {
  lip: { coral: '#dc604c', rose: '#bf5978', cherry: BEAUTY_COLOR_DEFAULTS['--of-beauty-lip-color'], plum: '#7b304e' },
  blush: { peach: '#e99577', apricot: '#d47755', rose: BEAUTY_COLOR_DEFAULTS['--of-beauty-blush-color'], plum: '#a0546e' },
  shadow: { bronze: '#a8764f', cocoa: '#684437', mauve: BEAUTY_COLOR_DEFAULTS['--of-beauty-shadow-color'], smoke: '#534f64' },
};

export function serializeBeautyVars(settings: VideoEffects): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const key of BEAUTY_KEYS) {
    if (Math.abs(settings[key]) > 0) vars[VISION_PROPERTIES[key]] = String(settings[key]);
  }
  for (const key of BEAUTY_EXTRA_KEYS) {
    vars[VISION_PROPERTIES[key]] = String(settings[key]);
  }
  vars['--of-beauty-lip-color'] = settings.lipColor;
  vars['--of-beauty-blush-color'] = settings.blushColor;
  vars['--of-beauty-shadow-color'] = settings.shadowColor;
  return vars;
}

export function beautyPresetMatches(settings: VideoEffects, vars: Readonly<Record<string, string>>): boolean {
  if (!hasBeauty(settings)) return false;
  for (const key of BEAUTY_KEYS) {
    const expected = Number.parseFloat(vars[VISION_PROPERTIES[key]] ?? '0');
    if (Math.abs(settings[key] - (Number.isFinite(expected) ? expected : 0)) > 0.005) return false;
  }
  for (const key of BEAUTY_EXTRA_KEYS) {
    const fallback = VISION_DEFAULTS[key];
    const raw = vars[VISION_PROPERTIES[key]];
    const expected = raw != null ? Number.parseFloat(raw) : fallback;
    if (Math.abs(settings[key] - (Number.isFinite(expected) ? expected : fallback)) > 0.005) return false;
  }
  const colorPairs: [string, string, string][] = [
    [settings.lipColor, vars['--of-beauty-lip-color'] ?? '', BEAUTY_COLOR_DEFAULTS['--of-beauty-lip-color']],
    [settings.blushColor, vars['--of-beauty-blush-color'] ?? '', BEAUTY_COLOR_DEFAULTS['--of-beauty-blush-color']],
    [settings.shadowColor, vars['--of-beauty-shadow-color'] ?? '', BEAUTY_COLOR_DEFAULTS['--of-beauty-shadow-color']],
  ];
  for (const [actual, expected, fallback] of colorPairs) {
    if (actual.toLowerCase() !== (expected || fallback).toLowerCase()) return false;
  }
  return true;
}

function nextPresetName(base: string, presets: readonly BeautyPreset[]): string {
  const used = new Set(presets.map((p) => p.name));
  for (let n = 1; ; n += 1) {
    const candidate = `${base} ${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

export function VideoEffectsSection({
  look,
  clipId,
  readStatus,
  capturePortrait,
  previewControl,
  openTrack,
}: {
  look: Look;
  clipId: string;
  readStatus?: VisionStatusReader;
  capturePortrait?: BeautyPortraitCapturer;
  previewControl?: PreviewRenderControl;
  openTrack?: (id: string | undefined, apply: (id: string) => void) => void;
}) {
  const t = useT();
  const previewPrefs = usePreviewPrefs();
  const beautyPresets = useBeautyPresets();
  const value = look.common(videoEffects);
  const settings: VideoEffects = value === MIXED ? videoEffects(() => undefined) : value;
  const track = () => openTrack?.(settings.track, id => look.commit(() => ({
    '--of-cutout': '1', '--of-cutout-mode': '5', '--of-cutout-track': id,
  })));
  const [status, setStatus] = React.useState<VisionStatus>({ phase: 'idle' });
  const [savingPreset, setSavingPreset] = React.useState(false);
  const [saveNotice, setSaveNotice] = React.useState<{ tone: 'info' | 'warn' | 'error'; text: string } | null>(null);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [renameDraft, setRenameDraft] = React.useState('');
  const latest = React.useRef({ readStatus, look });
  latest.current = { readStatus, look };
  const comparing = React.useRef(false),
    enabled = hasVideoEffects({ ...settings, bypass: false });
  React.useEffect(() => {
    if (!enabled) {
      setStatus({ phase: 'idle' });
      return;
    }
    let gone = false,
      asking = false;
    const ask = async () => {
      if (asking) return;
      asking = true;
      try {
        const next = await latest.current.readStatus?.(clipId);
        if (!gone && next) setStatus(next);
      } catch {
        if (!gone) setStatus({ phase: 'error' });
      } finally {
        asking = false;
      }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), 400);
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, [clipId, enabled]);
  React.useEffect(
    () => () => {
      if (comparing.current) latest.current.look.revert();
    },
    [],
  );
  const toggle = (label: string, on: boolean, run: () => void) => (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={on}
      onClick={run}
      className="flex h-7 items-center justify-between text-[11.5px] text-[var(--text)]"
    >
      {label}
      <span
        aria-hidden
        className={`relative h-4 w-7 rounded-full ${on ? 'bg-[var(--switch-on)]' : 'bg-[var(--bg-field)] ring-1 ring-inset ring-[var(--border)]'}`}
      >
        <span
          className={`absolute top-[3px] h-2.5 w-2.5 rounded-full ${on ? 'left-[15px] bg-white' : 'left-[3px] bg-[var(--text-faint)]'}`}
        />
      </span>
    </button>
  );
  const slider = (key: SliderKey) => (
    <SliderField
      key={key}
      label={t(`plugin.cut.videoEffects.${key}`)}
      value={Math.round(settings[key] * 100)}
      min={['warm', 'shrink', 'chin'].includes(key) ? -100 : 0}
      max={100}
      unit="%"
      onPreview={(n) => look.preview(() => ({ [VISION_PROPERTIES[key]]: String(n / 100) }))}
      onCommit={(n) => look.commit(() => ({ [VISION_PROPERTIES[key]]: String(n / 100) }))}
      onRevert={() => look.revert()}
    />
  );
  const beautyControl = (key: BeautyKey) => {
    if (key !== 'lip' && key !== 'blush' && key !== 'shadow') return slider(key);
    const label = t(`plugin.cut.videoEffects.${key}Color`);
    const color = settings[`${key}Color`];
    const property = `--of-beauty-${key}-color`;
    return (
      <div key={key} className="flex min-w-0 flex-col gap-1">
        {slider(key)}
        <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
          <div className="grid flex-[1_1_144px] grid-cols-4 gap-0.5">
            {Object.entries(makeupShades[key]).map(([shade, hex]) => {
              const name = t(`plugin.cut.videoEffects.shades.${shade}`);
              const active = settings[key] > 0 && hex === color.toLowerCase();
              return (
                <button key={shade} type="button" title={name} aria-pressed={active}
                  className="flex min-w-0 flex-col items-center gap-1 rounded-md py-1 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] focus-visible:outline-1 focus-visible:outline-[var(--accent)] aria-pressed:text-[var(--text)]"
                  /* A shade starts just this effect at its Makeup preset strength. Keep any amount already set. */
                  onClick={() => look.commit(read => ({
                    [property]: hex,
                    ...(videoEffects(read)[key] === 0 ? { [VISION_PROPERTIES[key]]: String(makeupStrengths[key]) } : {}),
                  }))}>
                  <span aria-hidden style={{ backgroundColor: hex }}
                    className={`grid size-5 place-items-center rounded-full ring-1 ${active ? 'ring-[var(--text)] ring-offset-1 ring-offset-[var(--bg-panel)]' : 'ring-inset ring-black/10'}`}>
                    {active && <Check size={13} strokeWidth={3} className="text-white drop-shadow-sm" />}
                  </span>
                  <span className="max-w-full truncate">{name}</span>
                </button>
              );
            })}
          </div>
          <div className="w-[84px]">
            <ColorField label={label} value={color}
              onCommit={(value) => look.commit(() => ({ [property]: value }))}
              onPreview={(value) => look.preview(() => ({ [property]: value }))} />
          </div>
        </div>
      </div>
    );
  };
  const applyBeauty = (values: Partial<Record<BeautyKey, number>>, reset = false) =>
    look.commit(() => ({
      ...Object.fromEntries(
        BEAUTY_KEYS.map((key) => [VISION_PROPERTIES[key], values[key] ? String(values[key]) : null]),
      ),
      ...(reset ? Object.fromEntries(['quality', 'texture', 'protectGlasses'].map((key) => [VISION_PROPERTIES[key as keyof typeof VISION_PROPERTIES], null])) : {}),
      '--of-beauty-lip-color': null,
      '--of-beauty-blush-color': null,
      '--of-beauty-shadow-color': null,
    }));
  React.useEffect(() => {
    if (!saveNotice) return;
    const timer = window.setTimeout(() => setSaveNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [saveNotice]);
  const applyBeautyPreset = (vars: Readonly<Record<string, string>>) =>
    look.commit(() => ({
      ...Object.fromEntries(BEAUTY_KEYS.map((key) => [VISION_PROPERTIES[key], vars[VISION_PROPERTIES[key]] ?? null])),
      ...Object.fromEntries(BEAUTY_EXTRA_KEYS.map((key) => [VISION_PROPERTIES[key], vars[VISION_PROPERTIES[key]] ?? null])),
      '--of-beauty-lip-color': vars['--of-beauty-lip-color'] ?? null,
      '--of-beauty-blush-color': vars['--of-beauty-blush-color'] ?? null,
      '--of-beauty-shadow-color': vars['--of-beauty-shadow-color'] ?? null,
    }));
  const handleSavePreset = async () => {
    if (!hasBeauty(settings) || savingPreset) return;
    setSavingPreset(true);
    setSaveNotice(null);
    try {
      const captured = await capturePortrait?.(clipId);
      const faceDetected = Boolean(captured?.faceDetected && captured.thumbnail);
      const name = nextPresetName(t('plugin.cut.videoEffects.myPreset'), beautyPresets.presets);
      await beautyPresets.save({
        name,
        vars: serializeBeautyVars(settings),
        thumbnail: faceDetected ? captured!.thumbnail : null,
      });
      setSaveNotice(
        faceDetected
          ? { tone: 'info', text: t('plugin.cut.videoEffects.presetSaved') }
          : { tone: 'warn', text: t('plugin.cut.videoEffects.savedNoFace') },
      );
    } catch {
      setSaveNotice({ tone: 'error', text: t('plugin.cut.videoEffects.savePresetFailed') });
    } finally {
      setSavingPreset(false);
    }
  };
  const commitRename = async (preset: BeautyPreset) => {
    const next = renameDraft.trim();
    setRenamingId(null);
    if (!next || next === preset.name) return;
    try {
      await beautyPresets.rename(preset.id, next);
    } catch {
      /* keep previous name if saving fails */
    }
  };
  const compare = (on: boolean) => {
    if (comparing.current === on) return;
    comparing.current = on;
    if (on) look.preview(() => ({ [VISION_PROPERTIES.bypass]: '1' }));
    else look.revert();
  };
  return (
    <>
      {enabled ? (
        <Section id="vision-status" title={t('plugin.cut.videoEffects.status')}>
          <SelectField label={t('plugin.cut.videoEffects.previewPolicy')} value={previewPrefs.effects}
            options={(['auto', 'smooth', 'quality'] as const).map((value) => ({ value, label: t(`plugin.cut.videoEffects.policy_${value}`) }))}
            onCommit={(value) => writeEffectPreviewMode(value as EffectPreviewMode)} />
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{t(previewPrefs.effects === 'quality' ? 'plugin.cut.videoEffects.qualityPlaybackHint' : 'plugin.cut.videoEffects.previewPolicyHint')}</p>
          {previewControl ? <PreviewRenderControls control={previewControl} clipId={clipId} /> : null}
          {status.preview ? <p data-vision-profile={status.preview} className="text-[11px] text-[var(--text-muted)]">{t(`plugin.cut.videoEffects.profile_${status.preview}`)}{status.refining ? ` · ${t('plugin.cut.videoEffects.refining')}` : ''}</p> : null}
          {status.processingMs != null ? <details className="text-[10.5px] text-[var(--text-faint)]">
            <summary className="cursor-pointer">{t('plugin.cut.videoEffects.performance')}</summary>
            <p className="pt-1">{status.backend} · {status.processingMs} ms{status.fps ? ` · ${status.fps.toFixed(1)} fps` : ''}{status.cache ? ` · ${t('plugin.cut.videoEffects.cacheHit')}` : ''}</p>
          </details> : null}
          <p
            role="status"
            data-vision-status={status.phase}
            className={`text-[11px] leading-relaxed ${status.phase === 'error' ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}
          >
            {t(`plugin.cut.videoEffects.${status.phase}`)}
          </p>
          {status.download ? (
            <div className="flex flex-col gap-1 text-[10.5px] text-[var(--text-muted)]">
              <progress
                aria-label={t('plugin.cut.videoEffects.downloading')}
                value={status.download.received}
                max={status.download.bytes}
                className="h-1 w-full accent-[var(--accent)]"
              />
              {Math.round(status.download.received / 1e6)} / {Math.ceil(status.download.bytes / 1e6)} MB
            </div>
          ) : null}
          {status.phase === 'error' ? (
            <>
              <p className="break-words text-[10.5px] text-[var(--text-faint)]">{status.error}</p>
              <button
                type="button"
                onClick={() => {
                  setStatus({ phase: 'loading' });
                  void readStatus?.(clipId, true).catch(() => setStatus({ phase: 'error' }));
                }}
                className="self-start text-[11px] text-[var(--accent)] hover:underline"
              >
                {t('plugin.cut.videoEffects.retry')}
              </button>
            </>
          ) : null}
          <button
            type="button"
            aria-label={t('plugin.cut.videoEffects.compare')}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              compare(true);
            }}
            onPointerUp={() => compare(false)}
            onPointerCancel={() => compare(false)}
            onBlur={() => compare(false)}
            onKeyDown={(event) => {
              if (event.key === ' ' || event.key === 'Enter') {
                event.preventDefault();
                compare(true);
              }
            }}
            onKeyUp={() => compare(false)}
            className="flex h-7 items-center justify-center gap-1.5 rounded bg-[var(--bg-field)] text-[11px] text-[var(--text)] hover:bg-[var(--bg-hover)]"
          >
            <Eye size={12} />
            {t('plugin.cut.videoEffects.compare')}
          </button>
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{t('plugin.cut.videoEffects.previewHint')}</p>
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{t('plugin.cut.videoEffects.downloadHint')}</p>
        </Section>
      ) : null}
      <Section id="cutout" title={t('plugin.cut.videoEffects.cutout')}>
        {toggle(t('plugin.cut.videoEffects.removeBackground'), settings.cutout, () =>
          look.commit(() => ({ [VISION_PROPERTIES.cutout]: settings.cutout ? null : '1' })),
        )}
        {openTrack ? (
          <button type="button" data-open-track="" onClick={track}
            className="flex h-7 items-center gap-1.5 self-start text-[11.5px] text-[var(--accent)] hover:underline">
            <Pencil size={12} />{t(settings.track ? 'plugin.cut.tracking.edit' : 'plugin.cut.tracking.title')}
          </button>
        ) : null}
        {settings.cutout ? (
          <>
            <SelectField
              label={t('plugin.cut.videoEffects.mode')}
              value={String(settings.mode)}
              options={[1, 4, 2, ...(openTrack || settings.mode === 5 ? [5] : []), 0, 3].map((mode) => ({ value: String(mode), label: t(`plugin.cut.videoEffects.mode${mode}`) }))}
              onCommit={(mode) => mode === '5' ? track() : look.commit(() => ({ [VISION_PROPERTIES.mode]: mode }))}
            />
            <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
              {t(`plugin.cut.videoEffects.modeHint${settings.mode}`)}
            </p>
            {settings.mode === 0 ? (
              <button type="button" className="self-start text-[11px] text-[var(--accent)] hover:underline"
                onClick={() => look.commit(() => ({ [VISION_PROPERTIES.mode]: '1', [VISION_PROPERTIES.edge]: '.15' }))}>
                {t('plugin.cut.videoEffects.upgradePortrait')}
              </button>
            ) : null}
            {settings.edge > .5 && settings.mode !== 3 ? (
              <p className="text-[10.5px] leading-relaxed text-[var(--text-muted)]">{t('plugin.cut.videoEffects.softWarning')}</p>
            ) : null}
            {settings.mode === 3 ? (
              <>
                <div className="flex h-7 items-center justify-between text-[11px] text-[var(--text-muted)]">
                  {t('plugin.cut.videoEffects.keyColor')}
                  <ColorSwatch
                    label={t('plugin.cut.videoEffects.keyColor')}
                    value={settings.keyColor}
                    onCommit={(value) => look.commit(() => ({ '--of-cutout-color': value }))}
                    className="h-6 w-12 rounded border border-[var(--border)]"
                  />
                </div>
                {slider('keyTolerance')}
                {slider('keySoftness')}
              </>
            ) : null}
            {slider('edge')}
            {slider('shrink')}
            {slider('despill')}
          </>
        ) : null}
        <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{t('plugin.cut.videoEffects.cutoutHint')}</p>
      </Section>
      <Section
        id="beauty"
        title={t('plugin.cut.videoEffects.beauty')}
        aside={
          <SectionAction label={t('plugin.cut.videoEffects.reset')} onClick={() => applyBeauty({}, true)}>
            <RotateCcw size={12} />
          </SectionAction>
        }
      >
        {toggle(t('plugin.cut.videoEffects.enableBeauty'), hasBeauty(settings), () =>
          applyBeauty(hasBeauty(settings) ? {} : { smooth: 0.35, light: 0.15, warm: 0.1 }),
        )}
        {hasBeauty(settings) ? <>
          <SelectField label={t('plugin.cut.videoEffects.quality')} value={String(settings.quality)}
            options={[0, 1].map((quality) => ({ value: String(quality), label: t(`plugin.cut.videoEffects.quality${quality}`) }))}
            onCommit={(quality) => look.commit(() => ({ [VISION_PROPERTIES.quality]: quality }))} />
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{t('plugin.cut.videoEffects.qualityHint')}</p>
          {slider('texture')}
          {toggle(t('plugin.cut.videoEffects.protectGlasses'), settings.protectGlasses >= .5, () =>
            look.commit(() => ({ [VISION_PROPERTIES.protectGlasses]: settings.protectGlasses >= .5 ? '0' : '1' })),
          )}
        </> : null}
        <div className="flex gap-1">
          {Object.keys(presets).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => applyBeauty(presets[key]!)}
              className="flex-1 rounded bg-[var(--bg-field)] px-1 py-1.5 text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              {t(`plugin.cut.videoEffects.preset_${key}`)}
            </button>
          ))}
        </div>
        {hasBeauty(settings)
          ? groups.map((group) => (
              <fieldset key={group.name} className="flex min-w-0 flex-col gap-2 border-t border-[var(--border)] pt-2">
                <legend className="px-1 text-[11px] font-medium text-[var(--text-muted)]">
                  {t(`plugin.cut.videoEffects.group_${group.name}`)}
                </legend>
                {group.keys.map(beautyControl)}
              </fieldset>
            ))
          : null}
        <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{t('plugin.cut.videoEffects.beautyHint')}</p>
        <button
          type="button"
          data-beauty-save-preset=""
          disabled={!hasBeauty(settings) || savingPreset}
          onClick={() => void handleSavePreset()}
          className="flex h-7 items-center justify-center gap-1.5 rounded bg-[var(--bg-field)] text-[11px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <BookmarkPlus size={12} />
          {t('plugin.cut.videoEffects.savePreset')}
        </button>
        {saveNotice ? (
          <p
            role="status"
            data-beauty-save-notice={saveNotice.tone}
            className={`text-[10.5px] leading-relaxed ${
              saveNotice.tone === 'error'
                ? 'text-[var(--danger)]'
                : saveNotice.tone === 'warn'
                  ? 'text-[var(--warning,var(--text-muted))]'
                  : 'text-[var(--text-muted)]'
            }`}
          >
            {saveNotice.text}
          </p>
        ) : null}
      </Section>
      <Section id="beauty-presets" title={t('plugin.cut.videoEffects.beautyPresets')}>
        <div data-beauty-presets="" className="grid grid-cols-3 gap-2">
          <button
            type="button"
            data-beauty-preset="none"
            onClick={() => applyBeauty({}, true)}
            className="flex min-w-0 flex-col items-center gap-1 text-center"
          >
            <span
              className={`grid aspect-square w-full place-items-center rounded-[6px] bg-[var(--bg-field)] text-[var(--text-faint)] ${
                !hasBeauty(settings) ? 'ring-2 ring-[var(--accent)]' : 'hover:ring-1 hover:ring-[var(--text-faint)]'
              }`}
            >
              <Ban size={18} />
            </span>
            <span className="w-full truncate text-[10.5px] text-[var(--text-muted)]">
              {t('plugin.cut.videoEffects.presetNone')}
            </span>
          </button>
          {beautyPresets.presets.map((preset) => {
            const active = beautyPresetMatches(settings, preset.vars);
            const editing = renamingId === preset.id;
            return (
              <div key={preset.id} data-beauty-preset={preset.id} className="group relative flex min-w-0 flex-col items-center gap-1">
                <button
                  type="button"
                  onClick={() => applyBeautyPreset(preset.vars)}
                  title={preset.name}
                  className={`relative grid aspect-square w-full place-items-center overflow-hidden rounded-[6px] bg-[var(--bg-field)] ${
                    active ? 'ring-2 ring-[var(--accent)]' : 'hover:ring-1 hover:ring-[var(--text-faint)]'
                  }`}
                >
                  {preset.thumbnail ? (
                    <img src={preset.thumbnail} alt={preset.name} className="h-full w-full object-cover" />
                  ) : (
                    <UserRound size={20} className="text-[var(--text-faint)]" />
                  )}
                </button>
                <div className="absolute right-0.5 top-0.5 hidden gap-0.5 group-hover:flex group-focus-within:flex">
                  <button
                    type="button"
                    aria-label={t('plugin.cut.videoEffects.renamePreset')}
                    onClick={(event) => {
                      event.stopPropagation();
                      setRenamingId(preset.id);
                      setRenameDraft(preset.name);
                    }}
                    className="grid h-4 w-4 place-items-center rounded-full bg-[var(--bg-raised)] text-[var(--text-muted)] shadow-[0_0_0_1px_var(--border)] hover:text-[var(--text)]"
                  >
                    <Pencil size={9} />
                  </button>
                  <button
                    type="button"
                    aria-label={t('plugin.cut.videoEffects.deletePreset')}
                    onClick={(event) => {
                      event.stopPropagation();
                      void beautyPresets.remove(preset.id);
                    }}
                    className="grid h-4 w-4 place-items-center rounded-full bg-[var(--bg-raised)] text-[var(--text-muted)] shadow-[0_0_0_1px_var(--border)] hover:text-[var(--text)]"
                  >
                    <X size={10} />
                  </button>
                </div>
                {editing ? (
                  <input
                    type="text"
                    value={renameDraft}
                    maxLength={40}
                    autoFocus
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onBlur={() => void commitRename(preset)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void commitRename(preset);
                      else if (event.key === 'Escape') setRenamingId(null);
                    }}
                    className="w-full rounded bg-[var(--bg-field)] px-1 py-0.5 text-center text-[10.5px] text-[var(--text)] ring-1 ring-[var(--accent)] focus:outline-none"
                  />
                ) : (
                  <span
                    title={preset.name}
                    className="w-full truncate text-center text-[10.5px] text-[var(--text-muted)]"
                  >
                    {preset.name}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {beautyPresets.presets.length === 0 ? (
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">
            {t('plugin.cut.videoEffects.beautyPresetsEmpty')}
          </p>
        ) : null}
      </Section>

    </>
  );
}

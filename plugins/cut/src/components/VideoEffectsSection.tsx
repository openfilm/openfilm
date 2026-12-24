import * as React from 'react';
import { Ban, BookmarkPlus, Box, Eye, Leaf, Palette, Pencil, Pipette, Smile, SquareDashedMousePointer, UserRound, X } from 'lucide-react';
import {
  BEAUTY_KEYS, hasBeauty, hasVideoEffects, usePreviewPrefs, videoEffects, VISION_DEFAULTS, VISION_PROPERTIES, writeEffectPreviewMode,
  type BeautyKey, type EffectPreviewMode, type VideoEffects,
} from '@openfilm/film/page';
import type { PreviewRenderControl } from '../editor/use-preview-renders';
import { PreviewRenderControls } from './PreviewRenderControls';
import { useT } from 'openfilm/studio/react';
import { useBeautyPresets, type BeautyPreset } from 'openfilm/studio';
import type { Look } from '../lib/look';
import {
  ColorField, FieldRow, Fold, MIXED, Note, Progress, ResetAction, Section, Segmented, SelectField, SliderField, Tile, Tiles, ToggleRow, fieldStyles,
} from './inspector-fields';
import { useSectionShown } from './InspectorWorkspace';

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
const PRESET_FACE = { natural: Leaf, portrait: Smile, makeup: Palette } as const;
/** How a person is found: quickly, well, and to the hair (`--of-cutout-mode`). */
const PERSON_MODES = [0, 1, 4] as const;
/** What is kept of the picture: a person, whatever stands out, what one points at, or all but one color. */
type Subject = 'none' | 'person' | 'object' | 'track' | 'key';
const SUBJECT_MODES: Partial<Record<number, Subject>> = { 2: 'object', 3: 'key', 5: 'track' };
const subjectOf = (settings: VideoEffects): Subject => (settings.cutout ? SUBJECT_MODES[settings.mode] ?? 'person' : 'none');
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
  /** Opens the dialog where a subject is pointed at and followed through the clip, with the one there is (its id). */
  openTrack?: (id: string | undefined, apply: (id: string) => void) => void;
}) {
  const t = useT();
  const previewPrefs = usePreviewPrefs();
  const beautyPresets = useBeautyPresets();
  const value = look.common(videoEffects);
  const settings: VideoEffects = value === MIXED ? videoEffects(() => undefined) : value;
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
  /* where a double-click puts it back: what a new cutout or a new retouch starts with */
  const neutralOf = (key: SliderKey) => ((BEAUTY_KEYS as readonly string[]).includes(key) ? 0 : Math.round(Number(VISION_DEFAULTS[key as keyof typeof VISION_DEFAULTS] ?? 0) * 100));
  const slider = (key: SliderKey) => (
    <SliderField
      key={key}
      label={t(`plugin.cut.videoEffects.${key}`)}
      value={Math.round(settings[key] * 100)}
      min={['warm', 'shrink', 'chin'].includes(key) ? -100 : 0}
      max={100}
      neutral={neutralOf(key)}
      unit="%"
      onPreview={(n) => look.preview(() => ({ [VISION_PROPERTIES[key]]: String(n / 100) }))}
      onCommit={(n) => look.commit(() => ({ [VISION_PROPERTIES[key]]: String(n / 100) }))}
      onRevert={() => look.revert()}
    />
  );
  /* a makeup's shades are under its slider, to start it with one click; any other color once it is on */
  const beautyControl = (key: BeautyKey) => {
    if (key !== 'lip' && key !== 'blush' && key !== 'shadow') return slider(key);
    const label = t(`plugin.cut.videoEffects.${key}Color`);
    const color = settings[`${key}Color`];
    const property = `--of-beauty-${key}-color`;
    return (
      <React.Fragment key={key}>
        {slider(key)}
        <Tiles label={label} ratio={2} data-beauty-shades={key}>
          {Object.entries(makeupShades[key]).map(([shade, hex]) => (
            <Tile
              key={shade}
              label={t(`plugin.cut.videoEffects.shades.${shade}`)}
              on={settings[key] > 0 && hex === color.toLowerCase()}
              /* A shade starts just this effect at its Makeup preset strength. Keep any amount already set. */
              onPick={() => look.commit((read) => ({
                [property]: hex,
                ...(videoEffects(read)[key] === 0 ? { [VISION_PROPERTIES[key]]: String(makeupStrengths[key]) } : {}),
              }))}
            >
              <span aria-hidden style={{ width: '100%', height: '100%', backgroundColor: hex }} />
            </Tile>
          ))}
        </Tiles>
        {settings[key] > 0 ? (
          <FieldRow label={label}>
            <ColorField
              opaque
              label={label}
              value={color}
              onCommit={(value) => look.commit(() => ({ [property]: value }))}
              onPreview={(value) => look.preview(() => ({ [property]: value }))}
            />
          </FieldRow>
        ) : null}
      </React.Fragment>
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
  const cutoutShown = useSectionShown('cutout');
  const beautyShown = useSectionShown('beauty');
  const subject = subjectOf(settings);
  const retouched = hasBeauty(settings);
  const pickSubject = (next: Exclude<Subject, 'track'>) => look.commit(() => (next === 'none' ? { [VISION_PROPERTIES.cutout]: null } : {
    [VISION_PROPERTIES.cutout]: '1',
    [VISION_PROPERTIES.mode]: String(next === 'object' ? 2 : next === 'key' ? 3 : subject === 'person' ? settings.mode : 1),
  }));
  /* nothing of the clip changes before the subject has been followed to its end */
  const track = () => openTrack?.(settings.track, (id) => look.commit(() => ({
    [VISION_PROPERTIES.cutout]: '1', [VISION_PROPERTIES.mode]: '5', '--of-cutout-track': id,
  })));
  /* how far the work is, on the page that asked for it, and the button to see the picture without it */
  const progress = (
    <>
      {status.phase === 'error' ? (
        <>
          <Note bad role="status" data-vision-status="error">{t('plugin.cut.videoEffects.error')}</Note>
          {status.error ? <Note className="break-words">{status.error}</Note> : null}
          <button
            type="button"
            onClick={() => {
              setStatus({ phase: 'loading' });
              void readStatus?.(clipId, true).catch(() => setStatus({ phase: 'error' }));
            }}
            className={fieldStyles.button}
          >
            {t('plugin.cut.videoEffects.retry')}
          </button>
        </>
      ) : status.phase === 'ready' ? null : (
        <>
          <Note role="status" data-vision-status={status.phase}>
            {t(status.download ? 'plugin.cut.videoEffects.downloading' : `plugin.cut.videoEffects.${status.phase}`)}
            {status.download ? ` ${Math.round(status.download.received / 1e6)} / ${Math.ceil(status.download.bytes / 1e6)} MB` : ''}
          </Note>
          {status.download ? <Progress label={t('plugin.cut.videoEffects.downloading')} value={status.download.received / (status.download.bytes || 1)} />
            : status.phase === 'loading' || status.phase === 'processing' ? <Progress label={t(`plugin.cut.videoEffects.${status.phase}`)} /> : null}
        </>
      )}
      <button
        type="button"
        aria-label={t('plugin.cut.videoEffects.compare')}
        {...(status.phase === 'ready' ? { 'data-vision-status': 'ready' } : {})}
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
        className={fieldStyles.button}
      >
        <Eye size={14} />
        {t('plugin.cut.videoEffects.compare')}
      </button>
    </>
  );
  const subjects: { id: Subject; icon: React.ReactNode }[] = [
    { id: 'none', icon: <Ban size={18} strokeWidth={1.4} /> },
    { id: 'person', icon: <UserRound size={19} strokeWidth={1.4} /> },
    { id: 'object', icon: <Box size={19} strokeWidth={1.4} /> },
    ...(openTrack || subject === 'track' ? [{ id: 'track' as const, icon: <SquareDashedMousePointer size={18} strokeWidth={1.4} /> }] : []),
    { id: 'key', icon: <Pipette size={18} strokeWidth={1.4} /> },
  ];
  return (
    <>
      <Section id="cutout" title={t('plugin.cut.videoEffects.cutout')} bare>
        <Tiles label={t('plugin.cut.videoEffects.cutout')}>
          {subjects.map((one) => (
            <Tile key={one.id} label={t(`plugin.cut.videoEffects.subject_${one.id}`)} on={subject === one.id} onPick={() => { if (one.id === 'track') track(); else if (one.id !== subject) pickSubject(one.id); }} data-cutout={one.id}
              {...(one.id === 'object' ? { title: t('plugin.cut.videoEffects.modeHint2') } : {})}>{one.icon}</Tile>
          ))}
        </Tiles>
      </Section>
      {subject !== 'none' ? (
        <Section id="cutout-edge" title={t('plugin.cut.videoEffects.mode')} bare>
          {subject === 'person' ? (
            <FieldRow label={t('plugin.cut.videoEffects.fineness')}>
              <Segmented
                label={t('plugin.cut.videoEffects.fineness')}
                value={String(settings.mode)}
                options={PERSON_MODES.map((mode) => ({ value: String(mode), label: t(`plugin.cut.videoEffects.fineness${mode}`), ...(mode === 0 ? { hint: t('plugin.cut.videoEffects.modeHint0') } : {}) }))}
                onChange={(mode) => look.commit(() => ({ [VISION_PROPERTIES.mode]: mode }))}
              />
            </FieldRow>
          ) : null}
          {subject === 'track' && openTrack ? (
            <button type="button" data-open-track="" onClick={track} title={t('plugin.cut.videoEffects.modeHint5')} className={fieldStyles.button}>
              <Pencil size={13} />
              {t('plugin.cut.tracking.edit')}
            </button>
          ) : null}
          {subject === 'key' ? (
            <>
              <FieldRow label={t('plugin.cut.videoEffects.keyColor')}>
                <ColorField opaque label={t('plugin.cut.videoEffects.keyColor')} value={settings.keyColor}
                  onPreview={(value) => look.preview(() => ({ '--of-cutout-color': value }))}
                  onCommit={(value) => look.commit(() => ({ '--of-cutout-color': value }))} />
              </FieldRow>
              {slider('keyTolerance')}
              {slider('keySoftness')}
            </>
          ) : null}
          {slider('edge')}
          {slider('shrink')}
          {slider('despill')}
          {cutoutShown ? progress : null}
        </Section>
      ) : null}
      <Section id="beauty" title={t('plugin.cut.videoEffects.beauty')} bare>
        <Tiles label={t('plugin.cut.videoEffects.beautyPresets')} data-beauty-presets="">
          <Tile label={t('plugin.cut.videoEffects.presetNone')} on={!retouched} onPick={() => applyBeauty({}, true)} data-beauty-preset="none"><Ban size={18} strokeWidth={1.4} /></Tile>
          {(Object.keys(presets) as (keyof typeof PRESET_FACE)[]).map((key) => {
            const Face = PRESET_FACE[key];
            return (
              <Tile key={key} label={t(`plugin.cut.videoEffects.preset_${key}`)} on={presetOn(settings, presets[key]!)} onPick={() => applyBeauty(presets[key]!)} data-beauty-preset={key}>
                <Face size={19} strokeWidth={1.4} />
              </Tile>
            );
          })}
          {beautyPresets.presets.map((preset) => (
            <Tile
              key={preset.id}
              name={preset.name}
              title={preset.name}
              on={beautyPresetMatches(settings, preset.vars)}
              onPick={() => applyBeautyPreset(preset.vars)}
              data-beauty-preset={preset.id}
              label={renamingId === preset.id ? (
                <input
                  type="text"
                  aria-label={t('plugin.cut.videoEffects.renamePreset')}
                  value={renameDraft}
                  maxLength={40}
                  autoFocus
                  onChange={(event) => setRenameDraft(event.target.value)}
                  onBlur={() => void commitRename(preset)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void commitRename(preset);
                    else if (event.key === 'Escape') setRenamingId(null);
                  }}
                  className={fieldStyles.rename}
                />
              ) : preset.name}
              after={(
                <div className={fieldStyles.over}>
                  <button
                    type="button"
                    aria-label={t('plugin.cut.videoEffects.renamePreset')}
                    onClick={() => {
                      setRenamingId(preset.id);
                      setRenameDraft(preset.name);
                    }}
                  >
                    <Pencil size={10} />
                  </button>
                  <button type="button" aria-label={t('plugin.cut.videoEffects.deletePreset')} onClick={() => void beautyPresets.remove(preset.id)}><X size={11} /></button>
                </div>
              )}
            >
              {preset.thumbnail ? <img src={preset.thumbnail} alt="" /> : <UserRound size={19} strokeWidth={1.4} />}
            </Tile>
          ))}
        </Tiles>
        {retouched ? (
          <button
            type="button"
            data-beauty-save-preset=""
            disabled={savingPreset}
            onClick={() => void handleSavePreset()}
            className={fieldStyles.button}
          >
            <BookmarkPlus size={14} />
            {t('plugin.cut.videoEffects.savePreset')}
          </button>
        ) : null}
        {saveNotice ? <Note role="status" data-beauty-save-notice={saveNotice.tone} bad={saveNotice.tone === 'error'}>{saveNotice.text}</Note> : null}
      </Section>
      <Section
        id="beauty-adjust"
        title={t('plugin.cut.videoEffects.beautyAdjust')}
        aside={<ResetAction label={t('plugin.cut.videoEffects.reset')} show={retouched} onClick={() => applyBeauty({}, true)} />}
      >
        {groups.map((group) => {
          const changed = group.keys.filter((key) => Math.abs(settings[key]) > 0).length;
          return (
            <Fold key={group.name} label={t(`plugin.cut.videoEffects.group_${group.name}`)} {...(changed ? { note: t('plugin.cut.videoEffects.changed').replace('{n}', String(changed)) } : {})}>
              {group.keys.map(beautyControl)}
            </Fold>
          );
        })}
        {retouched ? (
          <Fold label={t('plugin.cut.videoEffects.handling')}>
            <FieldRow label={t('plugin.cut.videoEffects.quality')}>
              <Segmented label={t('plugin.cut.videoEffects.quality')} value={String(settings.quality)}
                options={[0, 1].map((quality) => ({ value: String(quality), label: t(`plugin.cut.videoEffects.quality${quality}`), ...(quality ? { hint: t('plugin.cut.videoEffects.qualityHint') } : {}) }))}
                onChange={(quality) => look.commit(() => ({ [VISION_PROPERTIES.quality]: quality }))} />
            </FieldRow>
            {slider('texture')}
            <ToggleRow label={t('plugin.cut.videoEffects.protectGlasses')} on={settings.protectGlasses >= .5}
              onChange={(on) => look.commit(() => ({ [VISION_PROPERTIES.protectGlasses]: on ? '1' : '0' }))} />
          </Fold>
        ) : null}
        {retouched && beautyShown ? progress : null}
      </Section>
      {enabled ? (
        <Section id="effects-preview" title={t('plugin.cut.videoEffects.status')}>
          {/* what the picture shows of it now (`data-vision-profile`): full, or lighter while it plays */}
          <div className={fieldStyles.group} {...(status.preview ? { 'data-vision-profile': status.preview } : {})}>
            <FieldRow label={t('plugin.cut.videoEffects.previewPolicyName')}>
              <SelectField label={t('plugin.cut.videoEffects.previewPolicy')} value={previewPrefs.effects}
                options={(['auto', 'smooth', 'quality'] as const).map((value) => ({ value, label: t(`plugin.cut.videoEffects.policy_${value}`) }))}
                onCommit={(value) => writeEffectPreviewMode(value as EffectPreviewMode)} />
            </FieldRow>
            {previewControl ? <PreviewRenderControls control={previewControl} clipId={clipId} /> : null}
          </div>
        </Section>
      ) : null}
    </>
  );
}

/** Whether the retouching is one of the ready ones, untouched since. */
function presetOn(settings: VideoEffects, values: Partial<Record<BeautyKey, number>>): boolean {
  return BEAUTY_KEYS.every((key) => Math.abs(settings[key] - (values[key] ?? 0)) < 0.005);
}

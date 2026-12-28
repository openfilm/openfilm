import * as React from 'react';
import { Ban, BookmarkPlus, Box, ChevronRight, Eraser, Eye, Leaf, Palette, Pencil, Pipette, Smile, SquareDashedMousePointer, UserRound, X } from 'lucide-react';
import {
  BEAUTY_KEYS, BODY_KEYS, hasBeauty, hasVideoEffects, usePreviewPrefs, videoEffects, VISION_DEFAULTS, VISION_PROPERTIES, writeEffectPreviewMode,
  type BeautyKey, type EffectPreviewMode, type VideoEffects,
} from '@openfilm/film/page';
import type { PreviewRenderControl } from '../editor/use-preview-renders';
import { PreviewRenderControls } from './PreviewRenderControls';
import { useT } from 'openfilm/studio/react';
import { useBeautyPresets, type BeautyPreset } from 'openfilm/studio';
import type { Look, LookSet } from '../lib/look';
import {
  ColorField, FieldRow, Fold, MIXED, Note, Progress, ResetAction, Section, Segmented, SelectField, Tile, Tiles, ToggleRow, fieldStyles,
} from './inspector-fields';
import { useSectionShown } from './InspectorWorkspace';
import { anySet, BodyControls, EffectSlider, effectsOf, NO_BEAUTY, OutlineSection, SHAPE_PARTS, ShapeControls, ToAll, type EffectKey, type EffectsHost } from './inspector-effects';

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
/** The page's groups, what most come for first. The face's shape has its parts, the build its area on the picture. */
const GROUPS = {
  skin: ['smooth', 'light', 'blemish', 'even', 'highlights', 'rosy', 'warm', 'detail'],
  features: ['darkCircles', 'smileLines', 'eyeBright', 'teeth'],
  reshape: Object.values(SHAPE_PARTS).flat(),
  makeup: ['lip', 'blush', 'shadow'],
  body: BODY_KEYS,
} as const;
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

/** Where several clips' effects stand together: what stops one of them first, then what is still to come. */
const WORST: readonly VisionStatus['phase'][] = ['error', 'loading', 'processing', 'ready', 'idle'];
const together = (all: readonly VisionStatus[]): VisionStatus | undefined => all.find((one) => one.phase === 'loading' && one.download && !all.some((other) => other.phase === 'error'))
  ?? WORST.map((phase) => all.find((one) => one.phase === phase)).find(Boolean);
/** How many of the clips in hand are asked how far they are. */
const ASKED = 12;
/** After how many answers without a face the page says so. */
const FACELESS = 3;

export function VideoEffectsSection({
  look,
  clipIds,
  still = false,
  clip,
  host,
  toAll,
  readStatus,
  capturePortrait,
  previewControl,
  openTrack,
  openErase,
}: {
  look: Look;
  /** The clips in hand: one, several, or the pieces of one shot. */
  clipIds: readonly string[];
  /** Stills: nothing is made ready for playing. */
  still?: boolean;
  /** The one clip in hand, for a body control's area on the picture. */
  clip?: { loc: string; id: string; ratio?: number } | null;
  host?: EffectsHost;
  /** Writes these on every other picture of the film: how many there were, null when it was refused. */
  toAll?: (set: LookSet) => Promise<number | null>;
  readStatus?: VisionStatusReader;
  capturePortrait?: BeautyPortraitCapturer;
  previewControl?: PreviewRenderControl;
  /** Opens the dialog where a subject is pointed at and followed through the clip, with the one there is (its id). */
  openTrack?: (id: string | undefined, apply: (id: string) => void) => void;
  /** Only a single moving clip can be replaced with the generated video. */
  openErase?: () => void;
}) {
  const t = useT();
  const previewPrefs = usePreviewPrefs();
  const beautyPresets = useBeautyPresets();
  /* what all of them share, MIXED where they differ; `settings` is the one clip's (several alike are as one) */
  const value = look.common(effectsOf);
  const settings: VideoEffects = value === MIXED ? videoEffects(() => undefined) : value;
  const [status, setStatus] = React.useState<VisionStatus>({ phase: 'idle' });
  /* how many answers in a row found no face: a head turned away for a moment is not worth a word */
  const [faceless, setFaceless] = React.useState(0);
  const [savingPreset, setSavingPreset] = React.useState(false);
  const [saveNotice, setSaveNotice] = React.useState<{ tone: 'info' | 'warn' | 'error'; text: string } | null>(null);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [renameDraft, setRenameDraft] = React.useState('');
  const latest = React.useRef({ readStatus, look });
  latest.current = { readStatus, look };
  const comparing = React.useRef(false),
    enabled = look.common((read) => hasVideoEffects({ ...effectsOf(read), bypass: false })) !== false;
  const asked = clipIds.slice(0, ASKED).join('\n');
  React.useEffect(() => {
    setFaceless(0);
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
        const all = await Promise.all(asked.split('\n').map((id) => latest.current.readStatus?.(id)));
        const next = together(all.flatMap((one) => (one ? [one] : [])));
        if (gone || !next) return;
        setStatus(next);
        setFaceless((n) => (next.phase === 'ready' && next.faceCount === 0 ? Math.min(FACELESS, n + 1) : 0));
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
  }, [asked, enabled]);
  React.useEffect(
    () => () => {
      if (comparing.current) latest.current.look.revert();
    },
    [],
  );
  const slider = (name: EffectKey) => <EffectSlider key={name} look={look} name={name} />;
  /* a makeup's shades are under its slider, to start it with one click; any other color once it is on */
  const makeup = (key: keyof typeof makeupShades) => {
    const label = t(`plugin.cut.videoEffects.${key}Color`);
    const color = look.common((read) => effectsOf(read)[`${key}Color`]);
    const property = `--of-beauty-${key}-color`;
    const worn = look.common((read) => effectsOf(read)[key] > 0);
    return (
      <React.Fragment key={key}>
        {slider(key)}
        <Tiles label={label} ratio={2} data-beauty-shades={key}>
          {Object.entries(makeupShades[key]).map(([shade, hex]) => (
            <Tile
              key={shade}
              label={t(`plugin.cut.videoEffects.shades.${shade}`)}
              on={worn === true && color !== MIXED && hex === color.toLowerCase()}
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
        {worn !== false ? (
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
      const captured = await capturePortrait?.(clipIds[0]!);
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
  const subject = look.common((read) => subjectOf(effectsOf(read)));
  /* cut out, all of them: what any cutout has to set */
  const cut = look.common((read) => effectsOf(read).cutout) === true;
  const retouched = anySet(look, BEAUTY_KEYS), built = anySet(look, BODY_KEYS);
  const pickSubject = (next: Exclude<Subject, 'track'>) => look.commit((read) => {
    if (next === 'none') return { [VISION_PROPERTIES.cutout]: null };
    const own = videoEffects(read);
    return {
      [VISION_PROPERTIES.cutout]: '1',
      [VISION_PROPERTIES.mode]: String(next === 'object' ? 2 : next === 'key' ? 3 : subjectOf(own) === 'person' ? own.mode : 1),
    };
  });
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
              void Promise.all(clipIds.map((id) => readStatus?.(id, true))).catch(() => setStatus({ phase: 'error' }));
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
  const fold = (name: keyof typeof GROUPS, children: React.ReactNode) => {
    const changed = GROUPS[name].filter((key) => anySet(look, [key])).length;
    return (
      <Fold id={`beauty-${name}`} label={t(`plugin.cut.videoEffects.group_${name}`)} start={name === 'skin'}
        {...(changed ? { note: t('plugin.cut.videoEffects.changed').replace('{n}', String(changed)) } : {})}>
        {children}
      </Fold>
    );
  };
  return (
    <>
      <Section id="cutout" title={t('plugin.cut.videoEffects.cutout')} bare>
        <Tiles label={t('plugin.cut.videoEffects.cutout')}>
          {subjects.map((one) => (
            <Tile key={one.id} label={t(`plugin.cut.videoEffects.subject_${one.id}`)} on={subject === one.id} onPick={() => { if (one.id === 'track') track(); else if (one.id !== subject) pickSubject(one.id); }} data-cutout={one.id}
              {...(one.id === 'object' ? { title: t('plugin.cut.videoEffects.modeHint2') } : {})}>{one.icon}</Tile>
          ))}
        </Tiles>
        {openErase ? (
          <button type="button" data-erase-open="" onClick={openErase} disabled={subject !== 'none'}
            className="flex w-full items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-2 text-left enabled:hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed">
            <Eraser size={16} className="shrink-0 text-[var(--accent)]" />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium">{t('plugin.cut.erase.title')}</span>
              <span className="mt-0.5 block text-[11px] text-[var(--text-muted)]">{t(subject === 'none' ? 'plugin.cut.erase.summary' : 'plugin.cut.erase.disableCutout')}</span>
            </span>
            <ChevronRight size={14} className="shrink-0 text-[var(--text-muted)]" />
          </button>
        ) : null}
      </Section>
      {cut ? (
        <>
          <Section id="cutout-edge" title={t('plugin.cut.videoEffects.mode')} bare>
            {subject === 'person' ? (
              <FieldRow label={t('plugin.cut.videoEffects.fineness')}>
                <Segmented
                  label={t('plugin.cut.videoEffects.fineness')}
                  value={look.common((read) => String(effectsOf(read).mode))}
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
                  <ColorField opaque label={t('plugin.cut.videoEffects.keyColor')} value={look.common((read) => effectsOf(read).keyColor)}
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
          <OutlineSection look={look} />
          {/* what was pointed at in this clip is in no other */}
          {toAll && subject !== 'track' ? <ToAll page="cutout" look={look} toAll={toAll} /> : null}
        </>
      ) : null}
      <Section id="beauty" title={t('plugin.cut.videoEffects.beauty')} bare>
        <Tiles label={t('plugin.cut.videoEffects.beautyPresets')} data-beauty-presets="">
          <Tile label={t('plugin.cut.videoEffects.presetNone')} on={!retouched} onPick={() => applyBeauty({}, true)} data-beauty-preset="none"><Ban size={18} strokeWidth={1.4} /></Tile>
          {(Object.keys(presets) as (keyof typeof PRESET_FACE)[]).map((key) => {
            const Face = PRESET_FACE[key];
            return (
              <Tile key={key} label={t(`plugin.cut.videoEffects.preset_${key}`)} on={look.common((read) => presetOn(effectsOf(read), presets[key]!)) === true} onPick={() => applyBeauty(presets[key]!)} data-beauty-preset={key}>
                <Face size={19} strokeWidth={1.4} />
              </Tile>
            );
          })}
          {beautyPresets.presets.map((preset) => (
            <Tile
              key={preset.id}
              name={preset.name}
              title={preset.name}
              on={look.common((read) => beautyPresetMatches(effectsOf(read), preset.vars)) === true}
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
                  className={`of-rename ${fieldStyles.rename}`}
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
        {value !== MIXED && retouched ? (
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
        aside={<ResetAction label={t('plugin.cut.videoEffects.reset')} show={retouched || built} onClick={() => look.commit(() => NO_BEAUTY)} />}
      >
        {retouched && faceless >= FACELESS && clipIds.length === 1 ? <Note role="status" data-no-face="">{t('plugin.cut.videoEffects.noFace')}</Note> : null}
        {fold('skin', GROUPS.skin.map(slider))}
        {fold('features', GROUPS.features.map(slider))}
        {fold('reshape', <ShapeControls look={look} />)}
        {fold('makeup', GROUPS.makeup.map(makeup))}
        {fold('body', <BodyControls look={look} {...(clip ? { clip } : {})} {...(host ? { host } : {})} />)}
        {retouched ? (
          <Fold id="beauty-handling" label={t('plugin.cut.videoEffects.handling')}>
            <FieldRow label={t('plugin.cut.videoEffects.quality')}>
              <Segmented label={t('plugin.cut.videoEffects.quality')} value={look.common((read) => String(effectsOf(read).quality))}
                options={[0, 1].map((quality) => ({ value: String(quality), label: t(`plugin.cut.videoEffects.quality${quality}`), ...(quality ? { hint: t('plugin.cut.videoEffects.qualityHint') } : {}) }))}
                onChange={(quality) => look.commit(() => ({ [VISION_PROPERTIES.quality]: quality }))} />
            </FieldRow>
            {slider('texture')}
            <ToggleRow label={t('plugin.cut.videoEffects.protectGlasses')} on={look.common((read) => effectsOf(read).protectGlasses >= .5) !== false}
              onChange={(on) => look.commit(() => ({ [VISION_PROPERTIES.protectGlasses]: on ? '1' : '0' }))} />
          </Fold>
        ) : null}
        {(retouched || built) && beautyShown ? progress : null}
      </Section>
      {toAll && (retouched || built) ? <ToAll page="beauty" look={look} toAll={toAll} /> : null}
      {/* made ready to play: a still is ready once it is drawn, and several clips are made one by one */}
      {enabled && !still && clipIds.length === 1 ? (
        <Section id="effects-preview" title={t('plugin.cut.videoEffects.status')}>
          {/* what the picture shows of it now (`data-vision-profile`): full, or lighter while it plays */}
          <div className={fieldStyles.group} {...(status.preview ? { 'data-vision-profile': status.preview } : {})}>
            <FieldRow label={t('plugin.cut.videoEffects.previewPolicyName')}>
              <SelectField label={t('plugin.cut.videoEffects.previewPolicy')} value={previewPrefs.effects}
                options={(['auto', 'smooth', 'quality'] as const).map((value) => ({ value, label: t(`plugin.cut.videoEffects.policy_${value}`) }))}
                onCommit={(value) => writeEffectPreviewMode(value as EffectPreviewMode)} />
            </FieldRow>
            {previewControl ? <PreviewRenderControls control={previewControl} clipId={clipIds[0]} /> : null}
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

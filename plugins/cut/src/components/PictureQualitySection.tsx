import * as React from 'react';
import { useT } from 'openfilm/studio/react';
import type { Look, LookRead } from '../lib/look';
import { MIXED, Note, Progress, Section, Segmented, SliderField, ToggleRow } from './inspector-fields';

/** Where a clip's processed copy stands, as the film page says it (timeline.mjs stage.processed). */
export type ProcessedStatus = { phase: 'making' | 'ready' | 'failed'; progress?: number | null } | null;
export type ProcessedReader = (id: string) => Promise<ProcessedStatus | undefined>;

/** How strongly each is when it is turned on, and how strong each of its named steps is (SPEC.md). */
const STRENGTH = { '--of-stabilize': 50, '--of-denoise': 50, '--of-motion-blur': 50 } as const;
type Strong = keyof typeof STRENGTH;
const STEADY_STEPS = [['least', 20], ['usual', 50], ['most', 100]] as const;
const NOISE_STEPS = [['weak', 25], ['medium', 50], ['strong', 85]] as const;
/** What the host makes a copy of the clip for: when one of these changes, another is being made. */
const TREATED = ['--of-stabilize', '--of-stabilize-crop', '--of-denoise', '--of-deflicker', '--of-motion-blur', '--of-slow-motion'] as const;

/** A strength as a clip's style says it: 1–100, or null when it is off. */
const strengthOf = (prop: Strong) => (read: LookRead): number | null => {
  const n = Math.round(Number(read(prop)));
  return n >= 1 ? Math.min(100, n) : null;
};
const cropped = (read: LookRead) => read('--of-stabilize-crop')?.trim() !== 'none';
const even = (read: LookRead) => read('--of-deflicker')?.trim() === 'on';
/** How the frames in between are made, or null: `flow` or `blend`. */
const between = (read: LookRead): 'flow' | 'blend' | null => { const way = read('--of-slow-motion')?.trim(); return way === 'flow' || way === 'blend' ? way : null; };

/**
 * How far along the copies of these clips are (the slowest of them), asked while anything is done to their picture;
 * null when nothing is.
 */
export function useProcessed(look: Look | null, clipIds: readonly string[], read?: ProcessedReader): ProcessedStatus {
  const [status, setStatus] = React.useState<ProcessedStatus>(null);
  const latest = React.useRef(read);
  latest.current = read;
  const said = look?.common((get) => TREATED.map((prop) => get(prop)?.trim() ?? '').join('|'));
  const key = !look || said === TREATED.map(() => '').join('|') ? '' : `${said === MIXED ? 'mixed' : said}|${clipIds.join(' ')}`;
  React.useEffect(() => {
    setStatus(null);
    if (!key) return;
    let gone = false, asking = false;
    const ids = key.slice(key.lastIndexOf('|') + 1).split(' ');
    const ask = async () => {
      if (asking || !latest.current) return;
      asking = true;
      try {
        const all = (await Promise.all(ids.map((id) => latest.current!(id)))).flatMap((one) => (one ? [one] : []));
        const making = all.filter((one) => one.phase === 'making');
        const next: ProcessedStatus = making.length ? { phase: 'making', progress: making.every((one) => one.progress != null) ? Math.min(...making.map((one) => one.progress!)) : null }
          : all.find((one) => one.phase === 'failed') ?? all[0] ?? null;
        if (!gone) setStatus((was) => (was?.phase === next?.phase && was?.progress === next?.progress ? was : next));
      } catch { /* asked again */ } finally { asking = false; }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), 500);
    return () => { gone = true; window.clearInterval(timer); };
  }, [key]);
  return status;
}

/** What is to be said of the copy: that it is being made, and how far, or that it could not be. Made, it is there to see. */
export function ProcessedNote({ status }: { status: ProcessedStatus }) {
  const t = useT();
  if (!status) return null;
  const progress = status.phase === 'making' && status.progress != null ? status.progress : null;
  return (
    <div data-processed={status.phase} hidden={status.phase === 'ready'} className="flex flex-col gap-1.5">
      {status.phase === 'failed' ? <Note role="status" bad>{t('plugin.cut.quality.failed')}</Note> : null}
      {status.phase === 'making' ? (
        <>
          <Note role="status">{t('plugin.cut.quality.making')}{progress != null ? ` ${Math.round(progress * 100)}%` : ''}</Note>
          <Progress label={t('plugin.cut.quality.making')} value={progress} />
        </>
      ) : null}
    </div>
  );
}

/** One thing done to a picture by so much: off or on, its named steps, and how strongly. */
function Strength({ look, prop, label, name, steps, off, children }: {
  look: Look;
  prop: Strong;
  label: string;
  name?: string;
  steps?: readonly (readonly [string, number])[];
  /** What else goes when it is turned off. */
  off?: Record<string, null>;
  children?: React.ReactNode;
}) {
  const t = useT();
  const strength = look.common(strengthOf(prop));
  const write = (n: number) => look.commit(() => ({ [prop]: String(Math.max(1, Math.min(100, Math.round(n)))) }));
  return (
    <ToggleRow label={label} {...(name ? { name } : {})} on={strength != null} onChange={(on) => look.commit(() => (on ? { [prop]: String(STRENGTH[prop]) } : { [prop]: null, ...off }))}>
      {steps ? (
        <Segmented label={label} value={strength === MIXED ? MIXED : steps.find(([, n]) => n === strength)?.[0] ?? ''}
          onChange={(step) => write(steps.find(([id]) => id === step)![1])}
          options={steps.map(([id]) => ({ value: id, label: t(`plugin.cut.quality.${id}`) }))} />
      ) : null}
      {/* a copy is made for each strength: asked for once it is let go of */}
      <SliderField label={t('plugin.cut.quality.strength')} value={strength ?? undefined} min={1} max={100} reset={STRENGTH[prop]} unit="%" onCommit={write} />
      {children}
    </ToggleRow>
  );
}

/**
 * What is done to a video's picture before its color: its camera's shake smoothed (#674), its noise taken out, a light
 * that flickers evened, what moves smeared as an open shutter would. The host makes a copy of the part a clip plays,
 * which the preview and every export play (seekable.mjs, treat.mjs); until it is made the clip plays as it is, and
 * this says how far along it is.
 */
export function PictureQualitySection({ look, status }: { look: Look; status: ProcessedStatus }) {
  const t = useT();
  const crop = look.common(cropped), light = look.common(even);
  return (
    <Section id="quality" title={t('plugin.cut.quality.title')}>
      <Strength look={look} prop="--of-stabilize" label={t('plugin.cut.stabilize.title')} name={t('plugin.cut.stabilize.on')} steps={STEADY_STEPS} off={{ '--of-stabilize-crop': null }}>
        <ToggleRow label={t('plugin.cut.stabilize.crop')} on={crop !== false} onChange={(on) => look.commit(() => ({ '--of-stabilize-crop': on ? null : 'none' }))} />
        {crop === false ? <Note>{t('plugin.cut.stabilize.uncroppedHint')}</Note> : null}
      </Strength>
      <Strength look={look} prop="--of-denoise" label={t('plugin.cut.quality.denoise')} steps={NOISE_STEPS} />
      <ToggleRow label={t('plugin.cut.quality.deflicker')} on={light !== false} onChange={(on) => look.commit(() => ({ '--of-deflicker': on ? 'on' : null }))} />
      <Strength look={look} prop="--of-motion-blur" label={t('plugin.cut.quality.blur')} />
      <ProcessedNote status={status} />
    </Section>
  );
}

/**
 * Frames in between for what plays slower than it was shot: worked out by the picture's motion, or one fading into the
 * next. `slowed`: whether any part of it does; without one it can only be taken off.
 */
export function SmoothSlowRow({ look, slowed, status }: { look: Look; slowed: boolean; status: ProcessedStatus }) {
  const t = useT();
  const way = look.common(between);
  const write = (next: string | null) => look.commit(() => ({ '--of-slow-motion': next }));
  return (
    <ToggleRow label={t('plugin.cut.quality.smooth')} on={way != null} disabled={!slowed && way == null} {...(slowed ? {} : { title: t('plugin.cut.quality.smoothSlower') })} onChange={(on) => write(on ? 'flow' : null)}>
      <Segmented label={t('plugin.cut.quality.smooth')} value={way ?? ''} onChange={write} options={[
        { value: 'flow', label: t('plugin.cut.quality.smoothFlow'), hint: t('plugin.cut.quality.smoothFlowHint') },
        { value: 'blend', label: t('plugin.cut.quality.smoothBlend'), hint: t('plugin.cut.quality.smoothBlendHint') },
      ]} />
      {slowed ? <ProcessedNote status={status} /> : <Note>{t('plugin.cut.quality.smoothSlower')}</Note>}
    </ToggleRow>
  );
}

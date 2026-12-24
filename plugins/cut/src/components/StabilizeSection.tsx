import * as React from 'react';
import { useT } from 'openfilm/studio/react';
import type { Look } from '../lib/look';
import { MIXED, Note, Progress, Section, SliderField, ToggleRow } from './inspector-fields';

/** Where a clip's processed copy stands, as the film page says it (timeline.mjs stage.processed). */
export type SteadyStatus = { phase: 'making' | 'ready' | 'failed'; progress?: number | null } | null;
export type SteadyStatusReader = (id: string) => Promise<SteadyStatus | undefined>;

/** How strongly a newly steadied clip is: about half a second of its path smoothed. */
export const STEADY_DEFAULT = 50;

/** A clip's steadying as its style says it (SPEC.md --of-stabilize): its strength, 1–100, and whether it is cropped. */
function steadyOf(read: (prop: string) => string | undefined): { strength: number; crop: boolean } | null {
  const strength = Math.round(Number(read('--of-stabilize')));
  if (!(strength >= 1)) return null;
  return { strength: Math.min(100, strength), crop: read('--of-stabilize-crop')?.trim() !== 'none' };
}

/**
 * A video clip steadied (#674, a survey's "画面稳定/去抖"): on, its strength and whether it is enlarged so no edge
 * moved in shows. The host makes a steadied copy of the part it plays, which the preview and every export play
 * (seekable.mjs, stabilize.mjs); until it is made, the clip plays as it is and this says how far along it is.
 */
export function StabilizeSection({ look, clipId, readStatus }: { look: Look; clipId: string; readStatus?: SteadyStatusReader }) {
  const t = useT();
  const steady = look.common(steadyOf);
  const on = steady !== MIXED && steady != null;
  const [status, setStatus] = React.useState<SteadyStatus>(null);
  const latest = React.useRef(readStatus);
  latest.current = readStatus;
  const key = steady === MIXED || !steady ? '' : `${steady.strength}${steady.crop ? '' : ' uncropped'}`;
  React.useEffect(() => {
    setStatus(null);
    if (!key) return;
    let gone = false, asking = false;
    const ask = async () => {
      if (asking) return;
      asking = true;
      try {
        const next = await latest.current?.(clipId);
        if (!gone) setStatus(next ?? null);
      } catch { /* asked again */ } finally { asking = false; }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), 500);
    return () => { gone = true; window.clearInterval(timer); };
  }, [clipId, key]);
  const progress = status?.phase === 'making' && status.progress != null ? Math.round(status.progress * 100) : null;
  return (
    <Section id="steady" title={t('plugin.cut.stabilize.title')} bare>
    <ToggleRow
      label={t('plugin.cut.stabilize.title')}
      name={t('plugin.cut.stabilize.on')}
      on={on || steady === MIXED}
      onChange={(next) => look.commit(() => ({ '--of-stabilize': next ? String(STEADY_DEFAULT) : null, '--of-stabilize-crop': null }))}
    >
      <SliderField
        label={t('plugin.cut.stabilize.strength')}
        value={steady === MIXED ? MIXED : steady?.strength}
        min={1}
        max={100}
        reset={STEADY_DEFAULT}
        unit="%"
        /* a copy is made for each strength: asked for once it is let go of */
        onCommit={(n) => look.commit(() => ({ '--of-stabilize': String(Math.max(1, Math.min(100, Math.round(n)))) }))}
      />
      <ToggleRow label={t('plugin.cut.stabilize.crop')} on={steady === MIXED ? true : steady?.crop !== false} onChange={() => look.commit((read) => {
        const now = steadyOf(read);
        return { '--of-stabilize': String(now?.strength ?? STEADY_DEFAULT), '--of-stabilize-crop': now?.crop === false ? null : 'none' };
      })} />
      {steady !== MIXED && steady?.crop === false ? <Note>{t('plugin.cut.stabilize.uncroppedHint')}</Note> : null}
      {status ? <Note role="status" data-steady-status={status.phase} bad={status.phase === 'failed'}>{t(`plugin.cut.stabilize.${status.phase}`)}{progress != null ? ` ${progress}%` : ''}</Note> : null}
      {status?.phase === 'making' ? <Progress label={t('plugin.cut.stabilize.making')} value={progress == null ? null : progress / 100} /> : null}
    </ToggleRow>
    </Section>
  );
}

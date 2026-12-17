import * as React from 'react';
import { RotateCcw } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import type { Look } from '../lib/look';
import { MIXED, Section, SectionAction, SliderField } from './inspector-fields';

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
  const toggle = (label: string, checked: boolean, run: () => void) => (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={run}
      className="flex h-7 items-center justify-between text-[11.5px] text-[var(--text)]"
    >
      {label}
      <span aria-hidden className={`relative h-4 w-7 rounded-full ${checked ? 'bg-[var(--switch-on)]' : 'bg-[var(--bg-field)] ring-1 ring-inset ring-[var(--border)]'}`}>
        <span className={`absolute top-[3px] h-2.5 w-2.5 rounded-full ${checked ? 'left-[15px] bg-white' : 'left-[3px] bg-[var(--text-faint)]'}`} />
      </span>
    </button>
  );
  const progress = status?.phase === 'making' && status.progress != null ? Math.round(status.progress * 100) : null;
  return (
    <Section
      id="stabilize"
      title={t('plugin.cut.stabilize.title')}
      aside={on ? (
        <SectionAction label={t('plugin.cut.inspector.resetSection')} onClick={() => look.commit(() => ({ '--of-stabilize': null, '--of-stabilize-crop': null }))}>
          <RotateCcw size={11} />
        </SectionAction>
      ) : null}
    >
      {toggle(t('plugin.cut.stabilize.on'), on, () => look.commit(() => (on
        ? { '--of-stabilize': null, '--of-stabilize-crop': null }
        : { '--of-stabilize': String(STEADY_DEFAULT), '--of-stabilize-crop': null })))}
      {on || steady === MIXED ? (
        <>
          <SliderField
            label={t('plugin.cut.stabilize.strength')}
            value={steady === MIXED ? MIXED : steady!.strength}
            min={1}
            max={100}
            neutral={STEADY_DEFAULT}
            unit="%"
            /* a copy is made for each strength: asked for once it is let go of */
            onCommit={(n) => look.commit(() => ({ '--of-stabilize': String(Math.max(1, Math.min(100, Math.round(n)))) }))}
          />
          {toggle(t('plugin.cut.stabilize.crop'), steady === MIXED ? true : steady!.crop, () => look.commit((read) => {
            const now = steadyOf(read);
            return { '--of-stabilize': String(now?.strength ?? STEADY_DEFAULT), '--of-stabilize-crop': now?.crop === false ? null : 'none' };
          }))}
          <p className="text-[10.5px] leading-relaxed text-[var(--text-faint)]">{t(steady !== MIXED && steady?.crop === false ? 'plugin.cut.stabilize.uncroppedHint' : 'plugin.cut.stabilize.cropHint')}</p>
          {status ? (
            <div className="flex flex-col gap-1">
              <p
                role="status"
                data-steady-status={status.phase}
                className={`text-[11px] leading-relaxed ${status.phase === 'failed' ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}
              >
                {t(`plugin.cut.stabilize.${status.phase}`)}{progress != null ? ` ${progress}%` : ''}
              </p>
              {status.phase === 'making' ? (
                <progress aria-label={t('plugin.cut.stabilize.making')} {...(progress != null ? { value: progress, max: 100 } : {})} className="h-1 w-full accent-[var(--accent)]" />
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}

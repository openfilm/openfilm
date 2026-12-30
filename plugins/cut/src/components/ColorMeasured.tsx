/**
 * What Cut works out from the picture itself, over the color sliders: Auto, which puts a clip's light and color right,
 * and a match, which brings them to another clip's or to a picture's (lib/measure-color). Each is an operation of the
 * layer in hand with a strength of its own, before its sliders, which go on from it; the two do the same job, so
 * one takes the place of the other. What is measured is the picture as the layers before it make it. Several clips
 * picked: each is measured by itself.
 */
import * as React from 'react';
import { ImagePlus, X } from 'lucide-react';
import type { useT } from 'openfilm/studio/react';
import { BALANCE_OP, MATCH_OP, measuredOf, newCtf, withMeasured, type Cdl } from 'openfilm/color';
import { clearMatchWrite } from '../lib/match-layer';
import { composeColorWrites, layerWrite, lit, ownPath, wornPath, type ColorClip, type ColorText, type ColorWrite } from '../lib/clip-color';
import { STANDARD, type ColorHost } from '../lib/color-files';
import { readPicture } from '../lib/auto-color';
import { measureAuto, measureEach, measureMatch, type MatchTo } from '../lib/measure-color';
import { MIXED } from '../lib/mixed';
import { FieldRow, Note, Section, SectionAction, SliderField, Tile, Tiles, ToggleRow, fieldStyles, type FieldApply } from './inspector-fields';

/** How strongly Auto is worn when it is turned on: most of the way, so that a mood is kept. */
export const AUTO_STRENGTH = 80;
/** How long the pointer rests on a picture before the clip is shown matched to it (ms). */
const TRY_AFTER = 120;

const idOf = (clip: ColorClip, number: number) => ownPath(clip, number).split('/').pop()!.replace(/\.ctf$/, '');

/** Each of `clips` with the measured operation `name` as `worn` says for it (null: without it), in place of the other one; one whose picture could not be measured is left as it is. */
export function measuredWrite(clips: readonly ColorClip[], text: ColorText, name: string, worn: (clip: ColorClip) => { whole: Cdl | undefined; strength: number; like?: string } | null, number = 1): ColorWrite {
  const other = name === BALANCE_OP ? MATCH_OP : BALANCE_OP;
  return layerWrite(clips, text, 'own', (old, clip) => {
    const on = worn(clip);
    if (!on) return withMeasured(old, name, null, idOf(clip, number));
    const { whole } = on;
    return whole ? withMeasured(withMeasured(old, other, null, idOf(clip, number)), name, { ...on, whole }, idOf(clip, number)) : old ?? newCtf(idOf(clip, number));
  }, STANDARD, number);
}

export function ColorMeasured({ clips, number, text, ready, host, show, write, revert, t }: {
  /** Which of the clips' layers is in hand. */
  number: number;
  clips: readonly ColorClip[]; text: ColorText; ready: boolean; host: ColorHost; t: ReturnType<typeof useT>;
  show: (w: ColorWrite) => void; write: (w: ColorWrite) => Promise<boolean>; revert: () => void;
}) {
  const worn = (name: string): { any: boolean; all: boolean; strength: number | typeof MIXED | undefined; like: string | undefined } => {
    const each = clips.map((c) => measuredOf(lit(text(wornPath(c, number)) ?? null), name));
    const all = each.every(Boolean), first = each[0];
    return {
      any: each.some(Boolean), all,
      strength: !all ? undefined : each.every((m) => m!.strength === first!.strength) ? first!.strength : MIXED,
      like: all && each.every((m) => m!.like === first!.like) ? first!.like : undefined,
    };
  };
  const auto = worn(BALANCE_OP), match = worn(MATCH_OP);
  const [busy, setBusy] = React.useState<'auto' | 'match' | null>(null);
  const [why, setWhy] = React.useState<string | null>(null);
  const [picking, setPicking] = React.useState(false);
  const [picked, setPicked] = React.useState<string | null>(null);
  const file = React.useRef<HTMLInputElement>(null);
  /* what is measured belongs to the clips it was asked for: another selection meanwhile, and it is not written */
  const latest = React.useRef({ clips, text });
  latest.current = { clips, text };
  const ids = clips.map((c) => c.id).join('\n');
  const asked = React.useRef(0);
  React.useEffect(() => { setBusy(null); setWhy(null); setPicking(false); setPicked(null); return () => { asked.current++; }; }, [ids]);

  /** `measure` of each clip, and what it comes to given to `then`, unless something else was asked for meanwhile. */
  const measured = async (measure: (clip: ColorClip) => Promise<Cdl>, then: (of: Map<string, Cdl>, now: typeof latest.current) => unknown) => {
    const mine = ++asked.current;
    const of = await measureEach(latest.current.clips, measure);
    if (mine === asked.current) await then(of, latest.current);
  };
  const failed = () => setWhy(t('plugin.cut.inspector.measureFailed'));

  const setAuto = async (on: boolean) => {
    setWhy(null);
    if (!on) { asked.current++; await write(measuredWrite(clips, text, BALANCE_OP, () => null, number)); return; }
    setBusy('auto'); setPicking(false);
    try { await measured((c) => measureAuto(host, c, number), (of, now) => write(measuredWrite(now.clips, now.text, BALANCE_OP, (c) => ({ whole: of.get(c.id), strength: AUTO_STRENGTH }), number))); } catch { failed(); }
    setBusy(null);
  };

  /* a match is tried on the picture while the pointer rests on what it would be made to, and written by a press */
  const matchWrite = (of: Map<string, Cdl>, now: typeof latest.current, like: string) => {
    const matched = now.clips.filter((c) => of.has(c.id));
    return composeColorWrites(matched, [
      () => measuredWrite(matched, now.text, MATCH_OP, (c) => ({ whole: of.get(c.id), strength: 100, like }), number),
      clearMatchWrite,
    ], now.text);
  };
  const trying = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(trying.current), []);
  const tryOn = (to: MatchTo | null) => {
    window.clearTimeout(trying.current);
    if (busy) return;
    trying.current = window.setTimeout(() => {
      if (!to) { asked.current++; revert(); return; }
      void measured((c) => measureMatch(host, c, to, number), (of, now) => show(matchWrite(of, now, to.name))).catch(() => { /* a press says why */ });
    }, TRY_AFTER);
  };
  const setMatch = async (to: MatchTo, key: string) => {
    window.clearTimeout(trying.current);
    setWhy(null); setBusy('match'); setPicked(key);
    try { await measured((c) => measureMatch(host, c, to, number), (of, now) => write(matchWrite(of, now, to.name))); } catch { failed(); revert(); }
    setBusy(null);
  };
  const matchPicture = async (chosen: File) => {
    const url = URL.createObjectURL(chosen);
    try { await setMatch({ picture: await readPicture(url), name: chosen.name }, 'file'); } catch { failed(); } finally { URL.revokeObjectURL(url); }
  };

  const strength = (name: string, value: number | undefined | typeof MIXED) => {
    const at = (apply: FieldApply) => layerWrite(clips, text, 'own', (old, clip) => {
      const m = measuredOf(old, name);
      return m ? withMeasured(old, name, { ...m, strength: Math.max(0, Math.min(100, Math.round(apply(m.strength)))) }, idOf(clip, number)) : old ?? newCtf(idOf(clip, number));
    }, STANDARD, number);
    return (
      <SliderField label={t('plugin.cut.inspector.filterAmount')} value={value} min={0} max={100} neutral={0} reset={name === BALANCE_OP ? AUTO_STRENGTH : 100} unit="%" disabled={!ready || busy !== null}
        onPreview={(_, apply) => show(at(apply))} onCommit={(_, apply) => { void write(at(apply)); }} onRevert={revert} />
    );
  };
  const others = picking ? host.others?.(clips.map((c) => c.id)) ?? [] : [];
  if (!host.moments) return null;
  return (
    <Section id="color-measured" title={t('plugin.cut.inspector.autoColor')} bare>
      <ToggleRow label={t('plugin.cut.inspector.autoColor')} on={busy === 'auto' || auto.all} disabled={!ready || busy !== null} onChange={(on) => { void setAuto(on); }}>
        {auto.all ? strength(BALANCE_OP, auto.strength) : null}
      </ToggleRow>
      <FieldRow label={t('plugin.cut.inspector.colorMatch')} {...(match.any ? {
        aux: <SectionAction label={t('plugin.cut.inspector.colorMatchRemove')} disabled={busy !== null} onClick={() => { setPicked(null); void write(measuredWrite(clips, text, MATCH_OP, () => null, number)); }}><X size={13} /></SectionAction>,
      } : {})}>
        <button type="button" data-color-match="" aria-expanded={picking} aria-label={t('plugin.cut.inspector.colorMatchPick')} title={match.like ?? t('plugin.cut.inspector.colorMatchTip')} disabled={!ready || busy !== null} onClick={() => setPicking(!picking)} className={fieldStyles.swap}>
          <span className={match.any ? '' : fieldStyles.none}>{match.any ? match.like ?? t('plugin.cut.inspector.colorMatched') : t('plugin.cut.inspector.filterNone')}</span>
          <em>{t(busy === 'match' ? 'plugin.cut.inspector.colorMatching' : 'plugin.cut.inspector.colorMatchPick')}</em>
        </button>
      </FieldRow>
      {match.all ? strength(MATCH_OP, match.strength) : null}
      {picking ? (
        <div className={fieldStyles.picker} onMouseLeave={() => tryOn(null)}>
          <Tiles cols={3} ratio={1.5} label={t('plugin.cut.inspector.colorMatchPick')} data-match-tiles="">
            <Tile label={t('plugin.cut.inspector.colorMatchFile')} on={picked === 'file'} onPick={() => file.current?.click()} onHover={(over) => { if (over) tryOn(null); }}><ImagePlus size={18} strokeWidth={1.4} /></Tile>
            {others.map((to) => {
              const picture = host.picture?.([to.clip.id]);
              return (
                <Tile key={to.clip.id} label={to.name} on={picked === to.clip.id} onPick={() => { void setMatch(to, to.clip.id); }} onHover={(over) => { if (over) tryOn(to); }} data-match={to.clip.id}>
                  {picture ? <img src={picture} alt="" draggable={false} loading="lazy" decoding="async" /> : null}
                </Tile>
              );
            })}
          </Tiles>
        </div>
      ) : null}
      <input ref={file} type="file" accept="image/*" hidden onChange={(event) => {
        const chosen = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (chosen) void matchPicture(chosen);
      }} />
      {why ? <Note bad>{why}</Note> : null}
    </Section>
  );
}

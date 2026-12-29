/**
 * A caption track's keywords, in the caption inspector's Captions tab: every line as its words, a press on one making
 * it a keyword (a drag, all it passes over), a press on a keyword taking it off; the person's agent picks them for the
 * lines that have none; one color and size for all of them, all taken off at once. The picture goes to the line pressed.
 */
import React from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { cuePlain, keywordCount, keywordLook, keywordUnits, keywordsOf, withKeywordLook, withNamed, withoutKeywords, withPicked, writeVtt, type Vtt, type VttCue } from '@openfilm/film/page';
import { agentWrite } from 'openfilm/studio';
import { useT } from 'openfilm/studio/react';
import { keywordAsks, keywordsNamed } from '../lib/auto-keywords';
import { ColorField, FieldRow, Note, SliderField, fieldStyles } from './inspector-fields';

type Picked = ReadonlyMap<string, ReadonlySet<number>>;
const NONE: ReadonlySet<number> = new Set();

export function Keywords({ projectId, vtt, timeMs, onSeek, onShow, onWrite, onDone }: {
  projectId: string; vtt: Vtt; timeMs: number; onSeek: (ms: number) => void;
  /** The track on the picture as it would be, nothing written; null: as it is. */
  onShow: (next: Vtt | null) => void;
  onWrite: (change: (current: Vtt) => Vtt) => void;
  onDone: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  /* the words a drag has passed over, made keywords or taken off as the first one was */
  const [stroke, setStroke] = React.useState<{ on: boolean; picked: Picked } | null>(null);
  const now = React.useRef({ vtt, stroke, onWrite, onSeek, timeMs });
  now.current = { vtt, stroke, onWrite, onSeek, timeMs };
  const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const begin = React.useCallback((cue: VttCue, unit: number, was: boolean) => {
    const { timeMs: at } = now.current;
    if (at < cue.start * 1000 || at >= cue.end * 1000) now.current.onSeek(Math.round(cue.start * 1000));
    setStroke({ on: !was, picked: new Map([[cue.id, new Set([unit])]]) });
  }, []);
  const over = React.useCallback((id: string, unit: number) => setStroke((s) => (s && !s.picked.get(id)?.has(unit) ? { ...s, picked: new Map(s.picked).set(id, new Set([...(s.picked.get(id) ?? []), unit])) } : s)), []);
  const toggle = React.useCallback((id: string, unit: number, was: boolean) => now.current.onWrite((current) => withPicked(current, new Map([[id, new Set([unit])]]), !was)), []);
  React.useEffect(() => {
    const up = () => {
      const { stroke: s, onWrite: write } = now.current;
      if (!s) return;
      setStroke(null);
      write((current) => withPicked(current, s.picked, s.on));
    };
    const off = () => setStroke(null);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', off);
    return () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', off); };
  }, []);

  const auto = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const asked = now.current.vtt.cues.map((c) => cuePlain(c.text));
    try {
      const named = new Map<number, string[]>();
      for (const ask of keywordAsks(asked)) {
        const got = keywordsNamed((await agentWrite(projectId, ask.prompt, ask.inputs, undefined, [], true)).text);
        if (!got) throw new Error('no keywords in the answer');
        for (const [line, words] of got) named.set(line, words);
        if (!alive.current) return;
      }
      /* the lines as they are now: one added or taken out meanwhile is found by its words */
      const at = new Map(asked.map((line, i) => [line, named.get(i + 1)] as const));
      const apply = (track: Vtt) => {
        const same = track.cues.length === asked.length && track.cues.every((c, i) => cuePlain(c.text) === asked[i]);
        return withNamed(track, same ? named : new Map(track.cues.flatMap((c, i) => {
          const words = at.get(cuePlain(c.text));
          return words ? [[i + 1, words] as const] : [];
        })));
      };
      const track = now.current.vtt;
      if (writeVtt(apply(track)) === writeVtt(track)) setProblem(t('plugin.cut.captionTrack.keywordsNothing'));
      else now.current.onWrite(apply);
    } catch (e) {
      const code = (e as { body?: { code?: unknown } } | null)?.body?.code;
      if (alive.current) setProblem(t(code === 'no-agent' ? 'plugin.cut.captionTrack.keywordsNoAgent' : 'plugin.cut.captionTrack.keywordsFailed'));
    } finally { if (alive.current) setBusy(false); }
  };

  const count = keywordCount(vtt);
  const look = keywordLook(vtt);
  return (
    <div data-caption-keywords="" className="flex min-h-0 flex-col gap-2">
      <div className={fieldStyles.said}>
        <span>{t('plugin.cut.captionTrack.keywordsHint')}</span>
        <button type="button" data-keywords-done="" onClick={onDone}>{t('plugin.cut.captionTrack.transcriptDone')}</button>
      </div>
      <div className={fieldStyles.group}>
        <FieldRow label={t('plugin.cut.captionTrack.keywordsColor')}>
          <ColorField label={t('plugin.cut.captionTrack.keywordsColor')} value={look.color} onPreview={(color) => onShow(withKeywordLook(vtt, { color }))} onCommit={(color) => onWrite((current) => withKeywordLook(current, { color }))} />
        </FieldRow>
        <SliderField label={t('plugin.cut.captionTrack.keywordsSize')} value={look.size} min={100} max={200} reset={100} fieldMin={50} fieldMax={300} unit="%"
          onPreview={(size) => onShow(withKeywordLook(vtt, { size }))} onRevert={() => onShow(null)} onCommit={(size) => onWrite((current) => withKeywordLook(current, { size }))} />
      </div>
      <div className="flex select-none flex-col">
        {vtt.cues.map((cue, i) => (
          <Line key={cue.id} cue={cue} n={i + 1} playing={cue.start * 1000 <= timeMs && timeMs < cue.end * 1000}
            stroke={stroke?.picked.get(cue.id) ?? NONE} strokeOn={stroke?.on ?? false} onBegin={begin} onOver={over} onToggle={toggle} onGo={onSeek} />
        ))}
      </div>
      {problem ? <Note bad role="alert">{problem}</Note> : null}
      <div className="sticky bottom-0 -mx-4 flex items-center gap-2 border-t border-[var(--border)] bg-[var(--bg-panel)] px-4 py-2">
        <span data-keywords-count="" className="min-w-0 flex-1 truncate text-[12px] tabular-nums text-[var(--text-muted)]">
          {count ? t('plugin.cut.captionTrack.keywordsCount').replace('{n}', String(count)) : t('plugin.cut.captionTrack.keywordsNone')}
        </span>
        {count ? (
          <button type="button" data-keywords-clear="" disabled={busy} onClick={() => onWrite(withoutKeywords)}
            className="h-7 shrink-0 rounded-[6px] px-2.5 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('plugin.cut.captionTrack.keywordsClear')}</button>
        ) : null}
        <button type="button" data-keywords-auto="" disabled={busy || !vtt.cues.length} onClick={() => void auto()}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] bg-[var(--primary)] px-2.5 text-[12px] font-medium text-[var(--on-primary)] hover:bg-[var(--primary-hover)]">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}{t('plugin.cut.captionTrack.keywordsAuto')}
        </button>
      </div>
    </div>
  );
}

/** One line as its words, those that are keywords lit; the marks and spaces between them as they are written. */
const Line = React.memo(function Line({ cue, n, playing, stroke, strokeOn, onBegin, onOver, onToggle, onGo }: {
  cue: VttCue; n: number; playing: boolean; stroke: ReadonlySet<number>; strokeOn: boolean;
  onBegin: (cue: VttCue, unit: number, was: boolean) => void; onOver: (id: string, unit: number) => void;
  onToggle: (id: string, unit: number, was: boolean) => void; onGo: (ms: number) => void;
}) {
  const line = cuePlain(cue.text);
  const units = React.useMemo(() => keywordUnits(line), [line]);
  const keys = React.useMemo(() => keywordsOf(cue.text), [cue.text]);
  return (
    <div data-keywords-line={cue.id} className="flex items-start gap-1.5 border-b border-[var(--border)] py-1.5 [content-visibility:auto] [contain-intrinsic-size:auto_36px]">
      <button type="button" onClick={() => onGo(Math.round(cue.start * 1000))} className={`mt-[4px] w-6 shrink-0 text-right text-[11px] tabular-nums ${playing ? 'text-[var(--accent)]' : 'text-[var(--text-faint)]'}`}>{n}</button>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {units.map((u, i) => {
          const was = Boolean(keys[u.from]);
          const on = stroke.has(i) ? strokeOn : was;
          const mark = line.slice(u.to, units[i + 1]?.from ?? line.length).trim();
          return (
            <React.Fragment key={i}>
              <button type="button" data-keyword-unit={i} aria-pressed={on}
                onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.releasePointerCapture?.(e.pointerId); onBegin(cue, i, was); } }}
                onPointerEnter={(e) => { if (e.buttons & 1) onOver(cue.id, i); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onToggle(cue.id, i, was); } }}
                className={`h-6 min-w-6 touch-none rounded-[4px] px-1 text-[12.5px] leading-none outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${on ? 'bg-[color-mix(in_srgb,var(--accent)_24%,transparent)] text-[var(--accent)]' : 'bg-[var(--bg-field)] text-[var(--text)] hover:bg-[var(--bg-hover)]'}`}>{u.text}</button>
              {mark ? <span className="text-[12.5px] text-[var(--text-faint)]">{mark}</span> : null}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
});

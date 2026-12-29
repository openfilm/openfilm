/**
 * A caption track's words, in the caption inspector. Transcript: the track's words as text to cut the film by, as a
 * talk is cut (lib/transcript-cut): words picked by a press and a drag (⇧ a press further on: as far as there) and
 * Delete cuts the film's time they take, picture and sound with it, everything after closed up; a press on a word
 * goes to it. Word effects: how the words come as they are said (lib/word-effects), each tile halfway through its effect
 * and playing it under the pointer; words with no times of their own are timed by their length as one is put on.
 */
import React from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { carryLooks, cuePlain, timedText, type Vtt } from '@openfilm/film/page';
import { useT } from 'openfilm/studio/react';
import { cutOfWords, transcriptWords } from '../lib/transcript-cut';
import { WORD_COLOR, WORD_EFFECTS, wordEffectOf, withWordColor, withWordEffect, type WordEffect } from '../lib/word-effects';
import { ColorField, FieldRow, Note, Tile, Tiles, fieldStyles } from './inspector-fields';

type Cut = (ranges: readonly { startMs: number; endMs: number }[]) => Promise<string | null>;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;
/* a cue after one this long a silence starts a paragraph of its own */
const PARAGRAPH_GAP_S = 1.5;

/** The track's words to cut the film by. */
export function Transcript({ vtt, timeMs, onSeek, onCut, onDone }: {
  vtt: Vtt; timeMs: number; onSeek: (ms: number) => void; onCut: Cut; onDone: () => void;
}) {
  const t = useT();
  const words = React.useMemo(() => transcriptWords(vtt), [vtt]);
  const [picked, setPicked] = React.useState<ReadonlySet<number>>(() => new Set());
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const box = React.useRef<HTMLDivElement | null>(null);
  const anchor = React.useRef<number | null>(null);
  const press = React.useRef<{ at: number; moved: boolean } | null>(null);
  /* the words change once cut (or edited): what was picked is gone */
  React.useEffect(() => { setPicked(new Set()); anchor.current = null; }, [vtt]);
  React.useEffect(() => {
    const up = () => {
      const p = press.current;
      press.current = null;
      if (p && !p.moved) onSeek(Math.round((words[p.at]?.start ?? 0) * 1000));
    };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, [words, onSeek]);
  const span = (a: number, b: number) => new Set(Array.from({ length: Math.abs(b - a) + 1 }, (_, k) => Math.min(a, b) + k));
  const ranges = cutOfWords(words, picked);
  const seconds = ranges.reduce((n, r) => n + (r.endMs - r.startMs), 0) / 1000;
  const cut = async () => {
    if (!ranges.length || busy) return;
    setBusy(true);
    setProblem(null);
    const why = await onCut(ranges);
    setBusy(false);
    if (why) setProblem(why); else setPicked(new Set());
  };
  /* paragraphs: a cue after a long silence starts one */
  const paragraphs: number[][] = [];
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (!prev || (prev.cue !== w.cue && w.start - prev.end > PARAGRAPH_GAP_S)) paragraphs.push([]);
    paragraphs.at(-1)!.push(i);
  });
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className={fieldStyles.said}>
        <span>{t('plugin.cut.captionTrack.transcriptHint')}</span>
        <button type="button" data-transcript-done="" onClick={onDone}>{t('plugin.cut.captionTrack.transcriptDone')}</button>
      </div>
      <div ref={box} tabIndex={0} data-transcript="" role="listbox" aria-multiselectable="true" aria-label={t('plugin.cut.captionTrack.cutMode')}
        onKeyDown={(e) => {
          if ((e.key === 'Delete' || e.key === 'Backspace') && picked.size) { e.preventDefault(); e.stopPropagation(); void cut(); }
          if (e.key === 'Escape' && picked.size) { e.stopPropagation(); setPicked(new Set()); }
        }}
        className="flex select-none flex-col gap-3 rounded-[6px] px-1 py-1 text-[13px] leading-[1.9] text-[var(--text)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]">
        {paragraphs.map((list) => (
          <p key={list[0]}>
            {list.map((i) => {
              const w = words[i]!;
              const prev = words[i - 1];
              /* two cues of words written with spaces: a space between them */
              const gap = prev && prev.cue !== w.cue && !/\s$/.test(prev.text) && !CJK.test(prev.text.slice(-1)) && !CJK.test(w.text[0] ?? '') ? ' ' : '';
              const on = picked.has(i);
              const now = w.start * 1000 <= timeMs && timeMs < w.end * 1000;
              return (
                <React.Fragment key={i}>
                  {gap}
                  <span role="option" aria-selected={on} data-word={i}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      box.current?.focus();
                      if (e.shiftKey && anchor.current != null) setPicked(span(anchor.current, i));
                      else { anchor.current = i; setPicked(new Set([i])); }
                      press.current = { at: i, moved: e.shiftKey };
                    }}
                    onPointerEnter={() => { if (press.current && anchor.current != null) { press.current.moved = true; setPicked(span(anchor.current, i)); } }}
                    className={`cursor-text rounded-[3px] ${on ? 'bg-[color-mix(in_srgb,var(--accent)_32%,transparent)] text-[var(--text)]' : now ? 'text-[var(--accent)]' : 'hover:bg-[var(--bg-hover)]'}`}>
                    {w.text}
                  </span>
                </React.Fragment>
              );
            })}
          </p>
        ))}
      </div>
      {problem ? <Note bad role="alert">{problem}</Note> : null}
      <div className="sticky bottom-0 -mx-4 flex items-center gap-2 border-t border-[var(--border)] bg-[var(--bg-panel)] px-4 py-2">
        <span data-transcript-picked="" className="min-w-0 flex-1 truncate text-[12px] tabular-nums text-[var(--text-muted)]">
          {ranges.length ? t('plugin.cut.captionTrack.transcriptPicked').replace('{n}', String(ranges.length)).replace('{s}', seconds.toFixed(1)) : t('plugin.cut.captionTrack.transcriptNone')}
        </span>
        <button type="button" data-transcript-cut="" disabled={!ranges.length || busy} onClick={() => void cut()}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] bg-[var(--primary)] px-2.5 text-[12px] font-medium text-[var(--on-primary)] hover:bg-[var(--primary-hover)]">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}{t('plugin.cut.captionTrack.transcriptCut')}
        </button>
      </div>
    </div>
  );
}

/* the effects as the tiles play them: each effect's CSS on its tile's words */
const decls = (o: Record<string, string> | undefined) => Object.entries(o ?? {}).map(([k, v]) => `${k}: ${v};`).join(' ');
const DEMO_CSS = WORD_EFFECTS.map((e) => [
  `[data-wfx="${e.id}"] .past { ${decls(e.past)} }`,
  `[data-wfx="${e.id}"] .future { ${decls(e.future)} }`,
  e.frames ? `@keyframes wfx-${e.id} { ${e.frames} }` : '',
].join('\n')).join('\n');

/** How the track's words come as they are said: the color they light with, a tile for each effect (for the whole track: its words have one way to come). */
export function WordEffects({ vtt, onWrite }: { vtt: Vtt; onWrite: (next: (current: Vtt) => Vtt) => void }) {
  const t = useT();
  const { id, color } = wordEffectOf(vtt);
  const fx = WORD_EFFECTS.find((e) => e.id === id);
  const sample = t('plugin.cut.captionTrack.wordFxSample');
  const units = sample.match(CJK.test(sample) ? /./gu : /\S+\s*/g) ?? [sample];
  const pick = (next: string) => onWrite((current) => {
    const timed = current.cues.some((c) => /<\d+:\d{2}/.test(c.text));
    if (next === 'none' || timed) return withWordEffect(current, next, color);
    const cues = current.cues.map((c) => ({ ...c, text: timedText(cuePlain(c.text), c.start, c.end) }));
    return withWordEffect({ ...current, cues: carryLooks(current.cues, cues) }, next, color);
  });
  return (
    <div data-word-effects="" className={fieldStyles.group}>
      <style>{DEMO_CSS}</style>
        {fx?.color ? (
          <FieldRow label={t('plugin.cut.captionTrack.wordFxColor')}>
            <ColorField label={t('plugin.cut.captionTrack.wordFxColor')} value={color} onCommit={(c) => onWrite((current) => withWordColor(current, c))} />
          </FieldRow>
        ) : null}
        <div className={fieldStyles.gallery}>
          <Tiles label={t('plugin.cut.captionTrack.wordFx')} cols={3} ratio={1.5}>
            {WORD_EFFECTS.map((e) => (
              <EffectTile key={e.id} fx={e} units={units} on={id === e.id} label={t(`plugin.cut.captionTrack.wordFx_${e.id}`)} color={color}
                onPick={() => pick(e.id)} />
            ))}
          </Tiles>
        </div>
    </div>
  );
}

/** One effect: its words said one after another while the pointer is on it, halfway through them otherwise. */
function EffectTile({ fx, units, on, label, color, onPick }: { fx: WordEffect; units: string[]; on: boolean; label: string; color: string; onPick: () => void }) {
  const [step, setStep] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (step == null) return undefined;
    const id = window.setTimeout(() => setStep((s) => (s == null ? null : s >= units.length + 4 ? 0 : s + 1)), 240);
    return () => window.clearTimeout(id);
  }, [step, units.length]);
  const half = step == null && fx.id !== 'none';
  const said = step ?? (half ? Math.ceil(units.length / 2) : units.length);
  return (
    <Tile label={label} on={on} onPick={onPick} onHover={(over) => setStep(over ? 0 : null)} data-word-effect={fx.id}>
      <span data-wfx={fx.id} style={{ '--wfx-color': color || WORD_COLOR } as React.CSSProperties}
        className="grid h-full w-full place-items-center overflow-hidden bg-[#2b2b30] px-1 text-[12.5px] font-semibold text-white">
        <span className="whitespace-nowrap">
          {units.map((u, i) => (
            <span key={`${i}:${step == null ? 's' : 'p'}:${i < said}`} className={i < said ? 'past' : 'future'}
              /* the one being said now, caught on its way */
              {...(half && i === said - 1 && fx.frames ? { 'data-posed': '', style: { '--posed': '0.4s', animationDelay: '-0.14s', animationPlayState: 'paused' } as React.CSSProperties } : {})}>{u}</span>
          ))}
        </span>
      </span>
    </Tile>
  );
}

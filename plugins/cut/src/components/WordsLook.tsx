/**
 * The fields of how words look, alike for a line of words, for several picked together (TextInspector) and for a track
 * of captions (CaptionInspector). Each reads the words' variables (lib/text-look) and says what a change sets on every
 * one of them: shown on the picture while it is dragged, written once when let go. Lengths are hundredths of the words'
 * own size, so a look is the same on large words and small ones.
 */
import * as React from 'react';
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, Ban, Minus, X,
} from 'lucide-react';
import { useLanguage, useT } from 'openfilm/studio/react';
import { TextStyleSample, textPaint } from '@openfilm/film/page';
import { ColorField, FieldRow, MIXED, SectionAction, Segmented, SliderField, ToggleRow, fieldStyles, type FieldApply, type Mixed } from './inspector-fields';

export type Vars = Readonly<Record<string, string>>;
/** What a change sets on the words that have `vars` (the `i`th of those picked). */
export type Change = (vars: Vars, i: number) => Record<string, string>;
/** The words whose look the fields show and change. */
export interface WordsModel {
  /** The same while the same words are picked. */
  id: string;
  /** What each of them has. */
  all: readonly Vars[];
  /** Shown on the picture, nothing written. */
  preview: (change: Change) => void;
  /** As it is written again. */
  revert: () => void;
  /** Written: one step to undo. */
  commit: (change: Change) => void;
}

/** What all of them have, or MIXED. */
export function common<T>(all: readonly Vars[], read: (vars: Vars) => T): T | Mixed {
  const [first, ...rest] = all.map(read);
  const key = JSON.stringify(first);
  return rest.every((one) => JSON.stringify(one) === key) ? first! : MIXED;
}
const tidy = (n: number, by = 10) => Math.round(n * by) / by || 0;
const num = (v: string | undefined, or = 0) => { const n = Number.parseFloat(v ?? ''); return Number.isFinite(n) ? n : or; };

/* ── an edge, a box, a shadow, a glow ───────────────────────────────────── */

/** One of what is put around the letters: how it is read, written, and as it comes on for the first time. */
interface Around<T> { keys: readonly string[]; of: (vars: Vars) => T | null; vars: (part: T | null, from: Vars) => Record<string, string>; start: T }
const { EDGE, GLOW, PLATE, SHADOW, edgeOf, edgeVars, glowOf, glowVars, inkOf, plateOf, plateVars, shadowOf, shadowVars } = textPaint;
const AROUND = {
  edge: { keys: ['--stroke', '--stroke-color'], of: edgeOf, vars: edgeVars, start: EDGE } as Around<textPaint.Edge>,
  plate: { keys: ['--box', '--box-pad', '--box-radius'], of: plateOf, vars: plateVars, start: PLATE } as Around<textPaint.Plate>,
  shadow: { keys: ['--shadow'], of: shadowOf, vars: shadowVars, start: SHADOW } as Around<textPaint.Shadow>,
  glow: { keys: ['--glow'], of: glowOf, vars: glowVars, start: GLOW } as Around<textPaint.Glow>,
};
type AroundId = keyof typeof AROUND;

/** A number of it, on a slider: `k` of what the field shows to one of what it is kept as. */
interface PartSlider { key: string; label: string; min: number; max: number; most?: number; k: number; unit?: string }
const SLIDERS: Readonly<Record<AroundId, readonly PartSlider[]>> = {
  edge: [
    { key: 'width', label: 'width', min: 1, max: 40, most: 100, k: 100 },
    { key: 'alpha', label: 'opacity', min: 1, max: 100, k: 100, unit: '%' },
  ],
  plate: [
    { key: 'alpha', label: 'opacity', min: 1, max: 100, k: 100, unit: '%' },
    { key: 'radius', label: 'corners', min: 0, max: 100, k: 100 },
    { key: 'across', label: 'across', min: 0, max: 150, most: 400, k: 100 },
    { key: 'down', label: 'down', min: 0, max: 100, most: 400, k: 100 },
  ],
  shadow: [
    { key: 'alpha', label: 'opacity', min: 1, max: 100, k: 100, unit: '%' },
    { key: 'blur', label: 'blur', min: 0, max: 60, most: 200, k: 100 },
    { key: 'distance', label: 'distance', min: 0, max: 50, most: 200, k: 100 },
    { key: 'angle', label: 'angle', min: -180, max: 180, k: 1, unit: '°' },
  ],
  glow: [
    { key: 'strength', label: 'strength', min: 1, max: 100, k: 1 },
    { key: 'range', label: 'range', min: 1, max: 60, most: 150, k: 100 },
  ],
};

/** On or off, and while on what it has to set, under it. Taken off and put on again, it is as it was. */
function Part({ model, id }: { model: WordsModel; id: AroundId }) {
  const t = useT();
  const { keys, of, vars, start } = AROUND[id] as unknown as Around<Record<string, string | number>>;
  const now = model.all.map(of);
  const kept = React.useRef<Record<string, string>[]>([]);
  now.forEach((part, i) => { if (part) kept.current[i] = Object.fromEntries(keys.map((key) => [key, model.all[i]![key]!])); });
  const read = (key: string) => common(model.all, (v) => (of(v) ?? start)[key]!);
  const set = (key: string, value: (was: string | number) => string | number): Change => (v) => {
    const part = of(v) ?? start;
    return vars({ ...part, [key]: value(part[key]!) }, v);
  };
  const name = t(`plugin.cut.wordsLook.${id}`);
  return (
    <ToggleRow label={name} on={now.every(Boolean)}
      onChange={(on) => model.commit((v, i) => (!on ? vars(null, v) : of(v) ? {} : kept.current[i] ?? vars(start, v)))}>
      <FieldRow label={t('plugin.cut.wordsLook.color')}>
        <ColorField label={`${name} ${t('plugin.cut.wordsLook.color')}`} value={read('color') as string | Mixed} opaque
          onPreview={(c) => model.preview(set('color', (was) => inkOf(c)?.color ?? was))}
          onCommit={(c) => model.commit(set('color', (was) => inkOf(c)?.color ?? was))} />
      </FieldRow>
      {SLIDERS[id].map(({ key, label, min, max, most = max, k, unit }) => {
        const value = read(key) as number | Mixed;
        const to = (apply: FieldApply) => set(key, (was) => tidy(apply(tidy((was as number) * k)) / k, 10_000));
        return (
          <SliderField key={key} label={t(`plugin.cut.wordsLook.${label}`)} value={value === MIXED ? MIXED : tidy(value * k)} min={min} max={max} fieldMax={most}
            {...(min < 0 ? { neutral: 0 } : {})} reset={tidy((start[key] as number) * k)} {...(unit ? { unit } : {})}
            onPreview={(_, apply) => model.preview(to(apply))} onRevert={model.revert} onCommit={(_, apply) => model.commit(to(apply))} />
        );
      })}
    </ToggleRow>
  );
}

/** What is put around the letters, each its own switch: an edge, a box behind, a shadow, a glow. */
export function PartsFields({ model }: { model: WordsModel }) {
  return <React.Fragment key={model.id}>{(Object.keys(AROUND) as AroundId[]).map((id) => <Part key={id} model={model} id={id} />)}</React.Fragment>;
}

/* ── one color, or several ──────────────────────────────────────────────── */

const { GRADIENT_COLORS, colorVars, gradientAt, gradientCss, gradientFrom, gradientOf, gradientVars } = textPaint;
type Gradient = textPaint.Gradient;
type Stop = Gradient['stops'][number];
const inOrder = (stops: readonly Stop[]) => [...stops].sort((a, b) => a.at - b.at);

/** The letters' one color: of those picked, where some are. */
export interface LettersColor { value: string | Mixed; preview: (color: string) => void; commit: (color: string) => void }

/**
 * What the letters are painted with. One color, or several along a line: the bar is the fill itself, a handle for each
 * of its colors (dragged along it; off it, taken away), a click between them another; the color beside is the picked
 * handle's. `plain`: some characters are picked, whose color is one (a fill is the whole line's).
 */
export function FillField({ model, color, plain = false }: { model: WordsModel; color: LettersColor; plain?: boolean }) {
  const t = useT();
  const label = t('plugin.cut.textInspector.color');
  const fills = model.all.map((v) => gradientOf(v['--fill']));
  const kept = React.useRef<{ id: string; fill: Gradient[]; color: string[] }>({ id: model.id, fill: [], color: [] });
  if (kept.current.id !== model.id) kept.current = { id: model.id, fill: [], color: [] };
  fills.forEach((fill, i) => { if (fill) kept.current.fill[i] = fill; else kept.current.color[i] = model.all[i]!['--color']!; });
  const several = !plain && fills.every(Boolean);
  const shown = several ? fills[0]! : null;
  /* as it is while one of its fields is used (`sent`: written so, and not read back yet) */
  const [live, setLive] = React.useState<{ fill: Gradient; sent: boolean } | null>(null);
  const [at, setAt] = React.useState(0);
  const now = live?.fill ?? shown;
  /* what the fields start from: they show what they are moved to themselves, and write what is another value than this */
  const held = live && !live.sent && shown?.stops.length === live.fill.stops.length ? shown : now;
  const key = shown ? gradientCss(shown) : '';
  React.useEffect(() => { setLive(null); }, [key, model.id]);
  React.useEffect(() => { setAt(0); }, [model.id]);
  if (plain) {
    return (
      <FieldRow label={label}>
        <ColorField label={label} value={color.value} none={fills[0] && { name: t('plugin.cut.wordsLook.gradient'), paint: gradientCss(fills[0]) }}
          onPreview={color.preview} onCommit={color.commit} />
      </FieldRow>
    );
  }

  const paint = (next: Gradient) => { setLive({ fill: next, sent: false }); model.preview(() => gradientVars(next)); };
  /* written with its colors in order, the one in hand still the one in hand */
  const write = (next: Gradient, picked = at) => {
    const stops = inOrder(next.stops);
    setAt(Math.max(0, stops.indexOf(next.stops[picked]!)));
    const sorted = { ...next, stops };
    if (gradientCss(sorted) === key) { setLive(null); model.revert(); return; }
    setLive({ fill: sorted, sent: true });
    model.commit(() => gradientVars(sorted));
  };
  const one = now ? Math.min(at, now.stops.length - 1) : 0;
  const recolored = (c: string): Gradient => ({ ...now!, stops: now!.stops.map((s, i) => (i === one ? { ...s, color: c } : s)) });
  const removed = (i: number): Gradient => ({ ...now!, stops: now!.stops.filter((_, j) => j !== i) });
  return (
    <>
      <FieldRow label={label}>
        <div className={fieldStyles.ofTwo}>
          <Segmented label={t('plugin.cut.wordsLook.fill')} value={several ? 'gradient' : fills.some(Boolean) ? MIXED : 'solid'}
            options={[
              { value: 'solid', label: <i className={fieldStyles.solid} />, title: t('plugin.cut.wordsLook.solid') },
              { value: 'gradient', label: <i className={fieldStyles.blend} />, title: t('plugin.cut.wordsLook.gradient') },
            ]}
            onChange={(kind) => model.commit((v, i) => (kind === 'gradient'
              ? gradientOf(v['--fill']) ? {} : gradientVars(kept.current.fill[i] ?? gradientFrom(v['--color']))
              : colorVars(kept.current.color[i] ?? gradientOf(v['--fill'])?.stops[0]!.color ?? '#ffffff')))} />
          {now ? (
            <ColorField key={one} label={t('plugin.cut.wordsLook.colorOf').replace('{n}', String(one + 1))} value={held!.stops[one]!.color}
              onPreview={(c) => paint(recolored(c))} onCommit={(c) => write(recolored(c))} />
          ) : <ColorField label={label} value={color.value} onPreview={color.preview} onCommit={color.commit} />}
        </div>
      </FieldRow>
      {now ? (
        <>
          <FieldRow label={t('plugin.cut.wordsLook.gradient')} data-words-gradient="" {...(now.stops.length > 2 ? {
            aux: <SectionAction label={t('plugin.cut.wordsLook.removeColor')} onClick={() => write(removed(one), 0)}><Minus size={13} /></SectionAction>,
          } : {})}>
            <Stops value={now} at={one} onAt={setAt} onPreview={paint} onCommit={write} removed={removed} />
          </FieldRow>
          <SliderField label={t('plugin.cut.wordsLook.angle')} value={held!.angle} min={0} max={360} reset={180} unit="°"
            onPreview={(n) => paint({ ...now, angle: n })} onRevert={() => { setLive(null); model.revert(); }} onCommit={(n) => write({ ...now, angle: n })} />
        </>
      ) : null}
    </>
  );
}

/** The fill as a bar, its colors on it. */
function Stops({ value, at, onAt, onPreview, onCommit, removed }: {
  value: Gradient; at: number; onAt: (i: number) => void;
  onPreview: (next: Gradient) => void; onCommit: (next: Gradient, picked: number) => void; removed: (i: number) => Gradient;
}) {
  const t = useT();
  const bar = React.useRef<HTMLDivElement>(null);
  /* the one dragged; `next`: as it is now, null while it has not moved */
  const drag = React.useRef<{ i: number; from: Gradient; x: number; next: Gradient | null; off: boolean } | null>(null);
  const [off, setOff] = React.useState(false);
  const placeOf = (x: number) => { const r = bar.current!.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (x - r.left) / (r.width || 1))) * 100); };
  const moved = (from: Gradient, i: number, to: number): Gradient => ({ ...from, stops: from.stops.map((s, j) => (j === i ? { ...s, at: to } : s)) });
  /* arrow keys: written once they rest, one step for all of them */
  const rest = React.useRef<{ timer: number; next: Gradient } | null>(null);
  const settle = () => { const r = rest.current; if (!r) return; window.clearTimeout(r.timer); rest.current = null; onCommit(r.next, at); };
  React.useEffect(() => () => { if (rest.current) window.clearTimeout(rest.current.timer); }, []);
  const focus = (i: number) => requestAnimationFrame(() => bar.current?.querySelectorAll<HTMLElement>('[role="slider"]')[i]?.focus());
  return (
    <div ref={bar} className={fieldStyles.stops} data-full={value.stops.length >= GRADIENT_COLORS || undefined}
      title={value.stops.length < GRADIENT_COLORS ? t('plugin.cut.wordsLook.addColor') : undefined}
      onPointerDown={(e) => {
        if (e.button || e.currentTarget.closest('fieldset:disabled')) return;
        settle();
        const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-stop]');
        let i = hit ? Number(hit.dataset.stop) : -1, from = value, next: Gradient | null = null;
        if (i < 0) {
          if (value.stops.length >= GRADIENT_COLORS) return;
          const to = placeOf(e.clientX);
          next = from = { ...value, stops: [...value.stops, { color: gradientAt(value, to), at: to }] };
          i = from.stops.length - 1;
          onPreview(next);
        }
        e.preventDefault();
        onAt(i);
        focus(i);
        drag.current = { i, from, x: e.clientX, next, off: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || (!d.next && Math.abs(e.clientX - d.x) < 2)) return;
        const r = bar.current!.getBoundingClientRect();
        d.off = d.from.stops.length > 2 && (e.clientY < r.top - 24 || e.clientY > r.bottom + 24);
        setOff(d.off);
        d.next = moved(d.from, d.i, placeOf(e.clientX));
        onPreview(d.next);
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        setOff(false);
        if (d?.next) onCommit(d.off ? { ...d.next, stops: d.next.stops.filter((_, j) => j !== d.i) } : d.next, d.off ? 0 : d.i);
      }}
      onPointerCancel={() => { const d = drag.current; drag.current = null; setOff(false); if (d?.next) onCommit(value, d.i); }}
    >
      <i style={{ background: `${gradientCss({ ...value, angle: 90 })}, repeating-conic-gradient(#d5d5d5 0 25%, #fff 0 50%) 0 0 / 8px 8px` }} />
      {value.stops.map((stop, i) => (
        <button key={i} type="button" role="slider" data-stop={i} data-on={i === at || undefined} data-off={(off && i === at) || undefined}
          aria-label={t('plugin.cut.wordsLook.colorOf').replace('{n}', String(i + 1))} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(stop.at)}
          tabIndex={i === at ? 0 : -1} style={{ left: `${stop.at}%`, background: `linear-gradient(${stop.color}, ${stop.color}), #888` }}
          onFocus={() => onAt(i)}
          onKeyDown={(e) => {
            const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
            if (by) {
              e.preventDefault(); e.stopPropagation();
              const next = moved(value, i, Math.min(100, Math.max(0, Math.round(stop.at) + by * (e.shiftKey ? 10 : 1))));
              onPreview(next);
              if (rest.current) window.clearTimeout(rest.current.timer);
              rest.current = { next, timer: window.setTimeout(settle, 400) };
            } else if ((e.key === 'Delete' || e.key === 'Backspace') && value.stops.length > 2) {
              e.preventDefault(); e.stopPropagation();
              onCommit(removed(i), 0);
              focus(0);
            }
          }}
          onBlur={settle} />
      ))}
    </div>
  );
}

/* ── how the lines go ───────────────────────────────────────────────────── */

const SIDES = ['left', 'center', 'right'] as const;
const sideOf = (align: string | undefined) => (align === 'start' ? 'left' : align === 'end' ? 'right' : align ?? 'center');

/**
 * Where the lines start, whether they go across or down, how far apart letters and lines are, and the arc they stand
 * on. `align`: a track of captions' own (kept in each cue, not in the look); `clip`: a line of words, which can stand
 * in columns and on an arc (`arc` false: its page is one that draws none); `line`: its line height as it comes.
 */
export function LayoutFields({ model, align, clip, arc = true, line }: {
  model: WordsModel;
  align?: { value: string | Mixed; onChange: (side: string) => void };
  clip: boolean;
  arc?: boolean;
  line: number;
}) {
  const t = useT();
  const mode = common(model.all, (v) => v['writing-mode'] ?? 'horizontal-tb');
  const down = clip && mode === 'vertical-rl';
  const icons = down ? [AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd] : [AlignLeft, AlignCenter, AlignRight];
  const names = down ? ['captionTrack.place_top', 'captionTrack.place_middle', 'captionTrack.place_bottom'] : ['textInspector.left', 'textInspector.center', 'textInspector.right'];
  const slider = (key: string, read: (v: Vars) => number, css: (n: number) => string) => ({
    value: common(model.all, read) as number | Mixed,
    onPreview: (_: number, apply: FieldApply) => model.preview((v) => ({ [key]: css(apply(read(v))) })),
    onRevert: model.revert,
    onCommit: (_: number, apply: FieldApply) => model.commit((v) => ({ [key]: css(apply(read(v))) })),
  });
  return (
    <>
      <FieldRow label={t('plugin.cut.textInspector.align')}>
        <Segmented label={t('plugin.cut.textInspector.align')} value={align ? align.value : common(model.all, (v) => sideOf(v['--align']))}
          options={SIDES.map((value, i) => { const Icon = icons[i]!; return { value, label: <Icon size={14} />, title: t(`plugin.cut.${names[i]!}`) }; })}
          onChange={(side) => (align ? align.onChange(side) : model.commit(() => ({ '--align': side })))} />
        {clip ? (
          <Segmented label={t('plugin.cut.wordsLook.direction')} value={mode}
            options={[
              { value: 'horizontal-tb', label: <AlignJustify size={14} />, title: t('plugin.cut.wordsLook.horizontal') },
              { value: 'vertical-rl', label: <AlignJustify size={14} className="rotate-90" />, title: t('plugin.cut.wordsLook.vertical') },
            ]}
            onChange={(next) => model.commit(() => ({ 'writing-mode': next }))} />
        ) : null}
      </FieldRow>
      <SliderField label={t('plugin.cut.inspector.letterSpacing')} min={-10} max={100} fieldMin={-50} fieldMax={400} neutral={0}
        {...slider('--spacing', (v) => tidy(num(v['--spacing']) * 100), (n) => `${tidy(n / 100, 10_000)}em`)} />
      <SliderField label={t('plugin.cut.captionTrack.lineSpacing')} min={0.6} max={3} step={0.05} fieldMin={0.3} fieldMax={6} reset={line}
        {...slider('line-height', (v) => tidy(num(v['line-height'], line), 100), (n) => String(tidy(n, 100)))} />
      {clip && arc && mode === 'horizontal-tb' ? (
        <SliderField label={t('plugin.cut.wordsLook.arc')} min={-100} max={100} neutral={0} {...slider('--arc', (v) => num(v['--arc']), (n) => String(Math.round(n)))} />
      ) : null}
    </>
  );
}

/** As typed, or all capitals, or none, or a capital first: for words with letters that have them. */
export function CaseField({ value, onChange }: { value: string | Mixed; onChange: (next: string) => void }) {
  const t = useT();
  return (
    <Segmented label={t('plugin.cut.wordsLook.case')} value={value} onChange={onChange}
      options={([['none', '–'], ['uppercase', 'AA'], ['lowercase', 'aa'], ['capitalize', 'Aa']] as const)
        .map(([id, label]) => ({ value: id, label, title: t(`plugin.cut.wordsLook.case_${id}`) }))} />
  );
}
/** Whether words have letters with a capital form. */
export const hasCase = (words: string): boolean => /[\p{Lu}\p{Ll}]/u.test(words);

/* ── ready looks ────────────────────────────────────────────────────────── */

/** A look to put on: `drop`, one of the person's own, which can be taken away. */
export interface ReadyLookTile { id: string; name: string; vars: Vars; drop?: () => void }

/**
 * Looks to put on with a click, each drawn on a few words; none first. `on`: the one the words have ('' none, null one
 * of their own). `few`: one row of them, the one that is on always among them.
 */
export function LooksGrid({ label, looks, on, onPick, few = false, cols = 6, none = true, ...rest }: {
  label: string; looks: readonly ReadyLookTile[]; on: string | null; onPick: (look: ReadyLookTile | null) => void; few?: boolean; cols?: number; none?: boolean;
} & { [data: `data-${string}`]: string | undefined }) {
  const t = useT();
  const lang = useLanguage();
  let shown = looks;
  if (few && looks.length > cols - 1) {
    shown = looks.slice(0, cols - 1);
    const lit = looks.find((one) => one.id === on);
    if (lit && !shown.includes(lit)) shown = [...shown.slice(0, -1), lit];
  }
  return (
    <div role="group" aria-label={label} className={fieldStyles.looks} style={{ '--n': cols } as React.CSSProperties} {...rest}>
      {none ? <button type="button" data-look="" title={t('plugin.cut.textInspector.none')} aria-label={t('plugin.cut.textInspector.none')} aria-pressed={on === ''} onClick={() => onPick(null)}><Ban size={16} strokeWidth={1.5} /></button> : null}
      {shown.map((look) => {
        const tile = (
          <button key={look.id} type="button" data-look={look.id} title={look.name} aria-label={look.name} aria-pressed={on === look.id} onClick={() => onPick(look)}>
            <TextStyleSample vars={{ ...look.vars, 'writing-mode': 'horizontal-tb' }} lang={lang} />
          </button>
        );
        return look.drop && !few ? (
          <span key={look.id}>
            {tile}
            <button type="button" aria-label={t('plugin.cut.wordsLook.dropLook')} title={t('plugin.cut.wordsLook.dropLook')} onClick={look.drop}><X size={10} /></button>
          </span>
        ) : tile;
      })}
    </div>
  );
}

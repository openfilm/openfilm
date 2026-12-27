/**
 * What the screening room works out from the film, apart from drawing it: a reference as a link for an agent outside the
 * app, and a time as people read it.
 */
import type { FilmRef as StudioRef } from '@openfilm/film/page';
import type { StageBox } from 'openfilm/studio';

/** A line of a caption track: its span on the film (s) and its words. */
export interface Cue { start: number; end: number; text: string }

const round = (t: number) => Math.round(t * 100) / 100;

/** A reference as a link an agent reads (lib/links): a clip by its id, a moment or a stretch by time, a file by path. */
export function linkOf(ref: StudioRef): string {
  switch (ref.kind) {
    case 'clip': return ref.id ? `film.html#${ref.id}` : `film.html#t=${round(ref.start)},${round(ref.end)}`;
    case 'time': return `film.html#t=${round(ref.time)}`;
    case 'region': return `film.html#t=${round(ref.time)}&xywh=${[ref.box.x, ref.box.y, ref.box.w, ref.box.h].map(Math.round).join(',')}`;
    case 'range': return `film.html#t=${round(ref.start)},${round(ref.end)}`;
    case 'subtitle': return `film.html#t=${round(ref.start)},${round(ref.end)} "${ref.text}"`;
    default: return 'film.html';
  }
}

/** A time as people read it: 1:05, or 1:02:05 past an hour; with `decimals`, its tenths or hundredths too: 1:05.4. */
export function timeLabel(t: number, decimals = 0): string {
  const unit = 10 ** decimals;
  const all = Math.floor(Math.max(0, t) * unit + 1e-6);
  const s = Math.floor(all / unit);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${h ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`}${decimals ? `.${String(all % unit).padStart(decimals, '0')}` : ''}`;
}

/** Where a reference is on the film, s: a moment, a box's moment, a stretch's, a clip's or a line's start; a file: nowhere. */
export function timeOf(ref: StudioRef): number | null {
  switch (ref.kind) {
    case 'time': case 'region': return ref.time;
    case 'range': case 'clip': case 'subtitle': return ref.start;
    default: return null;
  }
}

/**
 * Whether two references point at the same thing (a pill in the chat and a mark here): the same kind, at the same
 * times (to the hundredth of a second), a box of the same place.
 */
export function sameRef(a: StudioRef, b: StudioRef): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) < 0.01;
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'time': return b.kind === 'time' && near(a.time, b.time);
    case 'range': return b.kind === 'range' && near(a.start, b.start) && near(a.end, b.end);
    case 'region': return b.kind === 'region' && near(a.time, b.time)
      && (['x', 'y', 'w', 'h'] as const).every((key) => Math.abs(a.box[key] - b.box[key]) < 1);
    default: return false;
  }
}

/** Two moments this near are one, s: a box is of the picture shown there, and a frame on is another picture. */
export const SAME_S = 0.01;

/** What the message being written points at, with its number there. */
export interface Mark { n: number; ref: StudioRef }
/** A box as the person has just left it: a new one, or one of the message's in another place (`instead`: as it was). */
export interface Moved { ref: StudioRef; instead: StudioRef | null }

/** The message's marks (`draft`) with the boxes just drawn and moved in order: a moved one under its number, a new one next. */
export function marksOf(draft: readonly Mark[], moved: readonly Moved[]): readonly Mark[] {
  return moved.reduce<readonly Mark[]>((marks, { ref, instead }) => {
    if (marks.some((mark) => sameRef(mark.ref, ref))) return marks;
    if (!instead) return [...marks, { n: Math.max(0, ...marks.map((mark) => mark.n)) + 1, ref }];
    return marks.map((mark) => (sameRef(mark.ref, instead) ? { ...mark, ref } : mark));
  }, draft);
}

/** The sides of a box that go with the pointer: -1 its left (top), 1 its right (bottom), 0 neither. */
export interface Grip { x: -1 | 0 | 1; y: -1 | 0 | 1 }

/** `box` moved by (dx, dy), or drawn out by `grip`: whole pixels, inside the stage, each side `least` or more. */
export function boxMoved(box: StageBox, grip: Grip | null, dx: number, dy: number, stage: { w: number; h: number }, least: number): StageBox {
  const side = (at: number, size: number, by: number, held: -1 | 0 | 1, room: number): [number, number] => {
    const within = (v: number, from: number, to: number) => Math.round(Math.max(from, Math.min(to, v)));
    if (!grip) return [within(at + by, 0, Math.max(0, room - size)), size];
    const min = Math.min(least, size), end = at + size;
    if (held < 0) { const from = within(at + by, 0, end - min); return [from, end - from]; }
    return held > 0 ? [at, within(end + by, at + min, room) - at] : [at, size];
  };
  const [x, w] = side(box.x, box.w, dx, grip?.x ?? 0, stage.w), [y, h] = side(box.y, box.h, dy, grip?.y ?? 0, stage.h);
  return { x, y, w, h };
}

/** A value several are told of as it changes (the time while the film plays): read with React's useSyncExternalStore. */
export interface Clock { get(): number; set(value: number): void; subscribe(listener: () => void): () => void }
export function clock(initial = 0): Clock {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => { if (next === value) return; value = next; for (const listener of [...listeners]) listener(); },
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

/** The part of the film the bar shows: from `from` s, `span` s of it. */
export interface View { from: number; span: number }

/** A view kept on the film: no longer than it, starting no earlier than 0 and ending no later than its end. */
export function fitted(view: View, duration: number): View {
  const span = Math.max(0, Math.min(view.span, duration));
  return { from: Math.max(0, Math.min(view.from, duration - span)), span };
}

/** The view `factor` times as long (under 1: closer), the time `at` s staying where it is on the bar; never shorter than `least` s. */
export function zoomed(view: View, at: number, factor: number, duration: number, least: number): View {
  if (!(view.span > 0)) return fitted(view, duration);
  const span = Math.max(Math.min(least, duration), Math.min(duration, view.span * factor));
  return fitted({ from: at - (at - view.from) * (span / view.span), span }, duration);
}

/** Where the part shown is on a bar as wide as the whole film, `width` px: never narrower than `min`, so it can be held. */
export function thumbOf(view: View, duration: number, width: number, min: number): { left: number; width: number } {
  if (!(duration > 0) || view.span >= duration) return { left: 0, width };
  const wide = Math.min(width, Math.max(min, (view.span / duration) * width));
  return { left: (view.from / (duration - view.span)) * (width - wide), width: wide };
}

/** The view with one of its ends `by` s further on, the other staying: no shorter than `least` s, and on the film. */
export function stretched(view: View, end: 'start' | 'end', by: number, duration: number, least: number): View {
  const to = view.from + view.span, short = Math.min(least, view.span);
  if (end === 'start') { const from = Math.max(0, Math.min(to - short, view.from + by)); return { from, span: to - from }; }
  return { from: view.from, span: Math.max(view.from + short, Math.min(duration, to + by)) - view.from };
}

/**
 * How much film each picture on the strip stands for, s, when `span` s fill `width` px and a picture is `tile` px wide:
 * a frame (`frame` s) times a power of the square root of 2, the least that leaves each picture its width. The same
 * steps at every zoom, so moving along the film shows the pictures already fetched.
 */
export function tileStep(span: number, width: number, tile: number, frame: number): number {
  if (!(span > 0) || !(width > 0)) return 0;
  const want = (tile / width) * span;
  return frame * Math.SQRT2 ** Math.max(0, Math.ceil(2 * Math.log2(want / frame) - 1e-9));
}

/** The lines along the strip, every this many s: the least of the usual steps that leaves `px` px between them. */
export function tickStep(span: number, width: number, px = 64): number {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
  if (!(span > 0) || !(width > 0)) return steps[steps.length - 1]!;
  return steps.find((s) => (s / span) * width >= px) ?? steps[steps.length - 1]!;
}

/**
 * The film as it stands for an edit planned away from the timeline (a thing of the Library put in beside the player): its
 * clips, the timeline's own model of them (lib/timeline-edit), what a transition's plan asks of each (`clipFactsOf`),
 * its shots in the order they are seen, and how long it is. `filmAfter` is the same film once some operations are
 * applied, so one edit can be planned in steps, each on what the one before leaves.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import { clipFade, clipSpan } from '../../lib/film-doc.mjs';
import { readMotion } from '../../lib/clip-motion.mjs';
import { applyOps } from '../../server/ops.mjs';
import type { FilmDoc } from '../../lib/film-doc.d.mts';
import { cueEditOf, withCueBlocks } from './caption-blocks.ts';
import type { Vtt } from './caption-edits.ts';
import { cutMovesOn } from './clip-presets.ts';
import { filmClipKind, filmSrcIsLibrary } from './film.ts';
import { filmShape, type ClipSpan, type MediaFacts } from './film-shape.ts';
import type { Clip, Film, Op } from './records.ts';
import { editModelOf, isWhitePage, type EditTrack } from './timeline-edit.ts';
import { layoutTracks, type TimelineTrack } from './timeline-layout.ts';
import type { ClipFacts, FactsOf } from './transitions.ts';

/** What a transition's plan needs of each clip: picture or sound, its fades, its move in over a cut, whether it is the white page. */
export function clipFactsOf(film: { keyframes?: Record<string, string>; tracks: readonly { clips: readonly Clip[] }[] } | null | undefined, media: MediaFacts = new Map()): FactsOf {
  const facts = new Map<string, ClipFacts>();
  for (const track of film?.tracks ?? []) {
    for (const c of track.clips) {
      const moveIn = cutMovesOn(c.style).in;
      const src = c.src.split('#')[0]!;
      const fade = clipFade(c);
      facts.set(c.id, {
        /* a <video> of a sound alone (a song kept as an .mp4) is a sound */
        picture: filmClipKind(c) !== 'audio' && !media.get(c.src)?.soundOnly,
        fade: fade ? [Math.round(fade[0] * 1000), Math.round(fade[1] * 1000)] : [0, 0], src,
        ...(film?.keyframes && c.style?.includes(c.id + '--') ? { motion: () => readMotion(c, film.keyframes) } : {}),
        ...(isWhitePage(src) ? { white: true } : {}),
        ...(moveIn ? { moveIn: { slug: moveIn.slug, ms: Math.round(moveIn.secs * 1000) } } : {}),
      });
    }
  }
  return (id) => facts.get(id);
}

/** Each clip's link (`data-link`), by its id. */
export const linksOf = (film: { tracks: readonly { clips: readonly Clip[] }[] }): Map<string, string> => new Map(
  film.tracks.flatMap((track) => track.clips.flatMap((c) => (c.attrs?.['data-link'] ? [[c.id, c.attrs['data-link']] as const] : []))),
);

/** A shot of the film: the n-th picture seen under everything laid over it, from 1. */
export interface Shot { id: string; n: number; startMs: number; endMs: number; track: number }

export interface FilmGiven {
  film: Film;
  /** where each clip plays, as the picture has it (Preview's `onInfo`) */
  spans: readonly ClipSpan[];
  media?: MediaFacts | undefined;
  /** each caption track's cues, as held */
  vttOf?: ((src: string) => Vtt | null) | undefined;
}
export interface FilmNow {
  film: Film;
  spans: readonly ClipSpan[];
  media: MediaFacts;
  vttOf: (src: string) => Vtt | null;
  rows: TimelineTrack[];
  model: EditTrack[];
  facts: FactsOf;
  shots: readonly Shot[];
  lengthMs: number;
  clip: (id: string) => Clip | undefined;
}

const ms = (secs: number) => Math.round(secs * 1000);

export function filmNow({ film, spans, media = new Map(), vttOf = () => null }: FilmGiven): FilmNow {
  const rows = withCueBlocks(layoutTracks(filmShape(film as unknown as FilmDoc, spans, media)), vttOf);
  const model = editModelOf(rows, linksOf(film));
  const clips = new Map(film.tracks.flatMap((track) => track.clips.map((c) => [c.id, c] as const)));
  const clip = (id: string) => clips.get(id);
  /* one just put in is not told of by the picture yet: it plays where film.html has it; one taken out still is */
  const told = new Map(spans.map((s) => [s.id, ms(s.end)]));
  const ends = model.flatMap((t) => (t.captions ? [] : t.clips.map((c) => told.get(c.id) ?? (clip(c.id)?.disabled || film.tracks[t.index]?.hidden ? 0 : c.endMs))));
  return {
    film, spans, media, vttOf, rows, model, facts: clipFactsOf(film, media), clip,
    shots: shotsOf(film, model, clip),
    lengthMs: Math.max(0, ...ends),
  };
}

/** A shot is as good as covered by those under it from this share of its length on. */
const COVERED = 0.5;
/** Pictures that change over one that stays: that one is what they stand on, and they are the shots. */
const OVER_GROUND = 0.6;

const lengthOf = (c: { startMs: number; endMs: number }) => c.endMs - c.startMs;
/** How much of `one` lies over what `others` (sorted, apart from each other or not) cover. */
function coveredBy(one: { startMs: number; endMs: number }, others: readonly { startMs: number; endMs: number }[]): number {
  let at = one.startMs, sum = 0;
  for (const o of [...others].sort((x, y) => x.startMs - y.startMs)) {
    const from = Math.max(at, o.startMs), to = Math.min(one.endMs, o.endMs);
    if (to > from) { sum += to - from; at = to; }
  }
  return sum;
}

/**
 * The film's shots. They lie on the lowest track of pictures; a shot kept on another track where that one has nothing
 * (two tracks taking turns, each picture coming in over the last) is one of them too. What the Library lays over a
 * film (a filter, a sticker, a title) is no shot, nor is what is put over one (a picture of its own over a talk). One
 * picture under the whole film with others changing over it is their ground: those are the shots.
 */
function shotsOf(film: Film, model: readonly EditTrack[], clip: (id: string) => Clip | undefined): Shot[] {
  const own = model.filter((t) => t.role !== 'audio' && !t.captions && !film.tracks[t.index]?.hidden).sort((a, b) => b.index - a.index)
    .map((t) => ({ index: t.index, clips: t.clips.filter((c) => { const src = clip(c.id)?.src.split('#')[0]; return src && !clip(c.id)?.disabled && !filmSrcIsLibrary(src) && !isWhitePage(src); }) }))
    .filter((t) => t.clips.length);
  const end = Math.max(0, ...own.flatMap((t) => t.clips.map((c) => c.endMs)));
  while (own.length > 1 && own[0]!.clips.length === 1 && lengthOf(own[0]!.clips[0]!) >= end * 0.95
    && own.slice(1).some((t) => t.clips.length > 1 && coveredBy({ startMs: 0, endMs: end }, t.clips) >= end * OVER_GROUND)) own.shift();
  const found: { id: string; startMs: number; endMs: number; track: number }[] = [];
  for (const t of own) {
    const under = [...found];
    for (const c of t.clips) if (coveredBy(c, under) < lengthOf(c) * COVERED) found.push({ id: c.id, startMs: c.startMs, endMs: c.endMs, track: t.index });
  }
  return found.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs).map((shot, i) => ({ ...shot, n: i + 1 }));
}

/** The shot seen at a moment: the one there, else the last before it, else the first. */
export function shotAt(shots: readonly Shot[], atMs: number): Shot | null {
  let last: Shot | null = null;
  for (const shot of shots) if (shot.startMs <= atMs + 1) last = shot;
  return last ?? shots[0] ?? null;
}

/**
 * The film once `ops` are applied: what the server would make of them, each clip's place worked out from film.html and the
 * length of its file as it was known. A cue moved is moved in its caption file. A track left empty stays, so further
 * operations of the same edit name tracks as that edit has them. Null: the operations can not be applied.
 */
export function filmAfter(now: FilmNow, ops: readonly Op[]): FilmNow | null {
  if (!ops.length) return now;
  const cues = cueEditOf(now.film, ops, now.vttOf);
  if (!cues) return null;
  let film: Film;
  try { film = cues.ops.length ? applyOps(structuredClone(now.film) as never, structuredClone(cues.ops) as never, { keepEmpty: true }) as unknown as Film : now.film; } catch { return null; }
  const was = new Map(now.spans.map((s) => [s.id, s]));
  const same = new Map(now.spans.map((s) => [s.src.split('#')[0]!, s]));
  const spans = film.tracks.flatMap((track) => track.clips.flatMap((c): ClipSpan[] => {
    const known = was.get(c.id) ?? same.get(c.src.split('#')[0]!);
    const native = known?.native ?? now.media.get(c.src)?.duration ?? null;
    try {
      const { length } = clipSpan(c, native ?? undefined);
      const at = typeof c.at === 'number' ? c.at : 0;
      return [{ ...(known ?? {}), id: c.id, src: c.src, at, end: at + length, native }];
    } catch { return []; }
  }));
  const files = new Map(cues.files.map((f) => [f.src, f.next]));
  return filmNow({ film, spans, media: now.media, vttOf: (src) => files.get(src) ?? now.vttOf(src) });
}

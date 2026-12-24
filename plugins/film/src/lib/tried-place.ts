/**
 * Where a thing of the Library tried on the film would lie on its timeline: laid onto the rows of the film as it is
 * written, so it is seen before it goes in. A clip of its own stands on the row it would go on, or on a row of its own;
 * what it takes the place of is not there for as long as it is tried; where two shots are to cross, or a shot is to be
 * followed by it, the row of the shots has a mark; a look for the captions lights every one of them.
 *
 * Nothing of it is a clip of film.html: it has no id and no place there, so it is not picked, moved or edited.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import type { HandKind, HandThing, HandWhere } from 'openfilm/studio';
import { lengthOfHand } from './film-hand.ts';
import type { FilmNow } from './film-now.ts';
import { tryIn } from './film-trying.ts';
import type { Clip, Film } from './records.ts';
import type { TimelineBlock, TimelineBlockKind, TimelineTrack } from './timeline-layout.ts';

export interface TriedPlace {
  kind: HandKind;
  /** what the thing is called */
  name: string;
  where: HandWhere;
  /** the film with it, its own clips there, and the stretch it takes; null: none is made for it (a file seen by itself) */
  shown: { film: Film; ids: readonly string[]; from: number; to: number } | null;
}

/** What is tried, as `Trying` has it. */
interface TryingNow {
  thing: HandThing | null; kind: HandKind | null; where: HandWhere | null;
  shown: { film: Film; ids: readonly string[]; from: number; to: number } | null;
}

/** Where what is tried would lie; null: nothing is, or it has no place. */
export function triedPlace(now: FilmNow | null, trying: TryingNow): TriedPlace | null {
  const { thing, kind, where, shown } = trying;
  if (!thing || !kind || !where || where.on === 'none') return null;
  const of = { kind, name: thing.name, where };
  if (shown) return { ...of, shown };
  /* a sound is heard by itself, the film left as it is: where it would lie is planned all the same */
  if (now && (kind === 'sound' || kind === 'recording') && where.on === 'time') {
    const heard = tryIn(now, { kind, sound: { src: kind === 'sound' ? 'assets/audio/sfx/tried.mp3' : 'assets/audio/vo/tried.mp3', ms: lengthOfHand(thing) || where.to - where.from } }, where);
    if (!('error' in heard)) return { ...of, shown: heard };
  }
  return { ...of, shown: null };
}

const BLOCK_KIND: Partial<Record<HandKind, TimelineBlockKind>> = { music: 'music', sound: 'sfx', recording: 'voice', picture: 'video' };
const TRIED = 'tried:';
const NEAR_MS = 60;

const spanOf = (clip: Clip, whole: { from: number; to: number }): { startMs: number; endMs: number } => {
  const startMs = Math.round((clip.at ?? 0) * 1000);
  const secs = clip.time?.[1] != null ? (clip.time[1] - (clip.time[0] ?? 0)) / (clip.speed ?? 1) : null;
  return { startMs, endMs: secs == null ? Math.max(startMs + 1, whole.to) : startMs + Math.round(secs * 1000) };
};

/** The rows of the film as it is written, with what is tried laid on them. */
export function withTried(rows: readonly TimelineTrack[], written: Film, tried: TriedPlace): TimelineTrack[] {
  const { kind, name, shown } = tried;
  if (kind === 'captions') {
    return rows.map((row) => (row.captions && row.blocks.length ? { ...row, blocks: row.blocks.map((b) => (b.cue ? { ...b, tried: 'lit' as const } : b)) } : row));
  }
  const marked = markOf(rows, tried);
  /* shots that cross are cut anew, and may have a page over them: the mark says it all */
  if (kind === 'transition' || !shown?.ids.length) return marked;

  const trackOf = new Map(written.tracks.flatMap((track, i) => track.clips.map((c) => [c.id, i] as const)));
  const kept = new Set(shown.film.tracks.flatMap((track) => track.clips.map((c) => c.id)));
  const own = new Set(shown.ids);
  /* what it takes the place of */
  const leaves = (b: TimelineBlock) => Boolean(b.clipId && trackOf.has(b.clipId) && !kept.has(b.clipId));
  const out = marked.map((row) => (row.blocks.some(leaves) ? { ...row, blocks: row.blocks.filter((b) => !leaves(b)) } : row));
  const emptied = new Set(out.filter((row, i) => !row.blocks.length && marked[i]!.blocks.length).map((row) => row.lane));
  const rowWith = (ids: readonly string[]) => out.findIndex((row) => row.blocks.some((b) => b.clipId && ids.includes(b.clipId)));

  const { tracks } = shown.film;
  let opened = 0;
  tracks.forEach((track, i) => {
    const mine = track.clips.filter((c) => own.has(c.id));
    if (!mine.length) return;
    const blockKind = BLOCK_KIND[kind] ?? 'mg';
    const blocks = mine.map((c, n): TimelineBlock => ({
      id: `${TRIED}${c.id}`, title: name, kind: blockKind, tried: 'new', triedOf: kind,
      /* a clip that plays its file to its end takes all of what was planned for it */
      ...spanOf(c, n === mine.length - 1 ? shown : { from: shown.from, to: shown.from }),
    }));
    const others = track.clips.filter((c) => !own.has(c.id)).map((c) => c.id);
    let at = others.length ? rowWith(others) : -1;
    /* on a row of what it takes the place of */
    if (at < 0) at = out.findIndex((row) => emptied.has(row.lane) && (row.kind === 'audio') === isHeard(blockKind));
    if (at >= 0) {
      emptied.delete(out[at]!.lane);
      out[at] = { ...out[at]!, blocks: [...out[at]!.blocks, ...blocks].sort((a, b) => a.startMs - b.startMs) };
      return;
    }
    /* a row of its own, over the next one down that is there already */
    let under = -1;
    for (let j = i + 1; j < tracks.length && under < 0; j += 1) {
      const next = tracks[j]!;
      under = next.captions ? out.findIndex((row) => row.captions?.src === next.captions!.src) : rowWith(next.clips.map((c) => c.id));
    }
    const heard = isHeard(blockKind);
    out.splice(under < 0 ? out.length : under, 0, {
      lane: `${TRIED}${opened}`, role: heard ? 'audio' : blockKind === 'mg' ? 'mg' : 'video', index: 0, name: null, kind: heard ? 'audio' : 'visual',
      ...(kind === 'text' ? { text: true } : !heard && kind !== 'picture' ? { overlay: true } : {}), blocks,
    });
    opened += 1;
  });
  return out;
}

const isHeard = (kind: TimelineBlockKind) => kind === 'voice' || kind === 'sfx' || kind === 'music';

/** The mark where two shots meet (a transition), or where one ends (what comes after it). */
function markOf(rows: readonly TimelineTrack[], { kind, name, where, shown }: TriedPlace): TimelineTrack[] {
  const mark = where.on === 'joint' ? { ms: (where.from + where.to) / 2, from: where.from, to: where.to }
    : where.on === 'after' && !shown?.ids.length ? { ms: where.from, from: where.from, to: where.from } : null;
  if (!mark) return [...rows];
  /* shots that cross already begin and end around the moment, not on it */
  const near = (ms: number) => ms >= mark.from - NEAR_MS && ms <= mark.to + NEAR_MS;
  const shots = (row: TimelineTrack) => row.kind === 'visual' && !row.captions && !row.text && row.blocks.some((b) => near(b.startMs) || near(b.endMs));
  let at = rows.findIndex((row) => Boolean(row.main) && shots(row));
  if (at < 0) at = rows.findLastIndex((row) => !row.overlay && shots(row));
  return at < 0 ? [...rows] : rows.map((row, i) => (i === at ? { ...row, triedAt: { ms: mark.ms, name, of: kind } } : row));
}

/**
 * Edits that change more than one clip: insert and overwrite, ripple, slip, closing gaps, speed, the main track's
 * magnet and linkage, and linked clips. Each works on a plain model of the tracks (film ms, and each clip's own source
 * ms) and comes back as the operations film.html takes (plugins/film/server/ops.mjs), in one batch: one write, one undo step.
 *
 * Rules every edit here keeps:
 *   · a locked track never changes;
 *   · clips on one track never overlap, and nothing put down cuts what is there: where its time is taken a clip goes
 *     to a new track beside (an overwrite, asked for, is the one exception);
 *   · the main track (the lowest picture track) stays closed up with the magnet on: a clip put on it goes in between,
 *     one deleted or taken off it closes up after it, a trim or a new speed there moves what follows on it;
 *   · with linkage, a clip on another track that rides on a main-track clip (ridesOn) keeps the moment of that clip's
 *     footage it starts at wherever the edit takes the footage, and goes with the clip when it is deleted; carried
 *     into another clip on its track, it goes to a free track nearby;
 *   · a caption track's cues are clips of it (lib/caption-blocks): they move, split and ride as any, and a trim of one
 *     edge moves that edge alone (a cue's times are its words', not footage); a cue goes only onto a caption track and
 *     nothing else does, and a cue put over another stays there (its file cuts the other short) rather than opening a
 *     track;
 *   · a shot a cross dissolve has in two pieces is one shot: its head stays against its rest, and where the edit parts
 *     it from the shot before the dissolve is taken off (draftShots);
 *   · a ripple (a ripple delete, a closed gap, an insert, a ripple trim) moves what follows on the tracks edited
 *     alone; other tracks follow only by linkage. `shortMs` says how much time could not be closed.
 *
 * Pure: the timeline draws a plan's `placed` while the hand is still on a clip, and sends its `ops` on release.
 */
import { audioRepairOf, clipAudio, clipMix, clipFade, clipVolumeKeys } from '../../lib/film-doc.mjs';
import type { Clip, Op, PropEdit, PropValue } from './records.ts';
import type { TimelineTrack } from './timeline-layout';
import { MIN_BLOCK_MS, newTrackSide, videoCutIds } from './timeline-drag.ts';
import { frameMs } from './timecode.ts';
import { curveAverage } from '../../lib/speed-curve.mjs';
import { averageSpeed, curveSlid, localMsOf, partEndMs, sourceMsAt, type SpeedCurve } from './clip-clock.ts';

/** Clips closer than this are touching: film.html rounds each time alone, to the millisecond. */
export const TOUCH_MS = 1;

/** What an overwrite leaves of a clip shorter than this goes with the rest: a sliver of a frame is not a shot. */
const PIECE_MIN_MS = frameMs(1);

/** A clip as an edit sees it. */
export interface EditClip {
  /** Its id in film.html. */
  id: string;
  startMs: number;
  endMs: number;
  /** The source millisecond written as its in point. A trim keeps this fixed for a still. */
  inMs: number;
  /** Source ms per film ms (`speed`); 1 without one. With a `curve`, the average over the part it plays. */
  speed: number;
  /** Its speed over its time (lib/clip-clock): an edge that moves keeps what each second of the file plays at. */
  curve?: SpeedCurve;
  /** Plays from the upper end of the source range toward its in point. */
  reverse?: boolean;
  /** How long its source is, in source ms; Infinity when it has no end (a page holds its last frame). */
  sourceMs: number;
  /** Moving footage. A film.html track can also contain sounds, pages or stills. */
  video?: true;
  /** A picture: no source to trim into, any length; its in point stays 0. */
  still?: boolean;
  /**
   * A still with a time of its own all the same: a thing of the library's, a page the timeline holds as a still (its
   * left edge changes its length), whose animation plays at a speed. It takes one (takesSpeed).
   */
  paced?: boolean;
  /** A page: its speed is one, never a curve. */
  page?: boolean;
  /**
   * A still's moment at its start, in ms into it as it was first placed (0 until an edit moves its head): what a clip
   * riding on it holds on to (linkage). The edit's own; never written.
   */
  vin?: number;
  /** Its `data-link`: clips sharing one move, trim, split and delete together. */
  link?: string;
  /** A caption track's cue (lib/caption-blocks): it goes onto caption tracks only. */
  cue?: boolean;
  /** A linked clip's file: a dissolve's head and its rest are one. */
  src?: string;
  /** A detached sound's stream in that file, numbered from 1. */
  stream?: number;
}

export interface EditTrack {
  /** Its place in film.html; below 0 for a track an edit opens (see openTrack). */
  index: number;
  /** A track an edit opens: what it was opened for. */
  openKey?: string;
  locked?: boolean;
  muted?: boolean;
  hidden?: boolean;
  /** What the timeline calls it by the clips on it; a sound taken off a video goes to an `audio` one. */
  role?: 'mg' | 'video' | 'audio';
  /** A caption track: its clips are its cues, and only cues go onto it. */
  captions?: boolean;
  /** Nothing on it but white pages under dips (lib/transitions): each goes with its dip, on the main track above. */
  under?: boolean;
  clips: EditClip[];
}

export type EditModel = readonly EditTrack[];

/**
 * The switches an edit is planned by (lib/timeline-prefs): `magnet` keeps the main track closed up, `linkage`
 * carries what rides on main-track clips with them. Both act on the main track alone.
 */
export interface Switches { magnet: boolean; linkage: boolean }
export const NO_SWITCHES: Switches = { magnet: false, linkage: false };

/** The white page under a dip to white (plugins/film/server/transition-pages.mjs keeps it once), and the same page kept with a film. */
export const WHITE_SRC = 'transitions/white.html';
const WHITE_SAVED_SRC = 'saved/openfilm/transitions-white-card/white.html';
export const isWhitePage = (src: string | null | undefined): boolean => {
  const file = src?.split('#')[0];
  return file === WHITE_SRC || file === WHITE_SAVED_SRC;
};

/**
 * The main picture track (V1): caption rows keep their cues and never take the main track's magnet, and a track of
 * nothing but the white pages under dips is the lowest picture of the film and still no shot's.
 */
export function mainTrackOf(model: readonly Pick<EditTrack, 'index' | 'role' | 'captions' | 'under'>[]): number | null {
  const pictures = model.filter((t) => t.index >= 0 && t.role !== 'audio' && !t.captions && !t.under);
  return pictures.length ? Math.max(...pictures.map((t) => t.index)) : null;
}

/** Whether the magnet acts on a track: the main track alone, unlocked, with the magnet on. */
export function magnetOn(model: EditModel, track: number | null | undefined, magnet: boolean): boolean {
  return magnet && track != null && track === mainTrackOf(model) && !model.find((t) => t.index === track)?.locked;
}

/** The main-track clip a clip starts over (none when it starts in a gap of the main track or past its end). */
export function hostOf(main: Pick<EditTrack, 'clips'>, clip: { startMs: number }): EditClip | null {
  return main.clips.find((c) => clip.startMs >= c.startMs - TOUCH_MS && clip.startMs < c.endMs - TOUCH_MS) ?? null;
}

/**
 * Whether a clip rides on the main track with linkage: it starts over a main-track clip (hostOf) and crosses at most
 * one cut of the main track — a title, a sticker, a sound effect, B-roll over a shot or two. A clip crossing more (a
 * music bed under several shots) belongs to the film's time, not to a shot, and stays where it is.
 */
export function ridesOn(main: Pick<EditTrack, 'clips'>, clip: { startMs: number; endMs: number }): boolean {
  if (!hostOf(main, clip)) return false;
  const cuts = new Set(main.clips.flatMap((c) => [c.startMs, c.endMs]));
  let crossed = 0;
  for (const cut of cuts) if (cut > clip.startMs + TOUCH_MS && cut < clip.endMs - TOUCH_MS) crossed += 1;
  return crossed <= 1;
}

/** Where a track goes: one in film.html, or a new one opened at that place. */
export type TrackDest = number | { insert: number };

/** Where a clip the edit touched ends up, for drawing it before it is written; null: it goes. */
export type Placed = { startMs: number; endMs: number; track: TrackDest } | null;

export interface EditPlan {
  ops: Op[];
  /** By clip id; the halves an edit cuts off a clip are `<id>~b`. */
  placed: Map<string, Placed>;
  /** Time a ripple meant to close but could not, because a clip on a track it reaches is in the way (ms). */
  shortMs: number;
}

/* ── the model, from the timeline's rows ── */

/**
 * The model of a timeline: one track per film.html track (rows spread from one track are joined again), the clips
 * that are written in film.html (a drop not written yet is not one). `links`: clip id → its `data-link`.
 */
export function editModelOf(tracks: readonly TimelineTrack[], links?: ReadonlyMap<string, string>): EditTrack[] {
  const byIndex = new Map<number, EditTrack>();
  for (const row of tracks) {
    if (row.docIndex == null) continue;
    let track = byIndex.get(row.docIndex);
    if (!track) {
      track = { index: row.docIndex, role: row.role, clips: [], ...(row.locked ? { locked: true } : {}), ...(row.captions ? { captions: true } : {}) };
      byIndex.set(row.docIndex, track);
    }
    if (row.locked) track.locked = true;
    if (row.hidden) track.hidden = true;
    if (row.muted) track.muted = true;
    if (row.blocks.length && row.blocks.every((b) => isWhitePage(b.src))) track.under ??= true;
    else if (row.blocks.length) track.under = false;
    for (const b of row.blocks) {
      /* a cue is no clip of film.html (it has no place there) but is edited as one */
      if (!b.clipId || (!b.loc && !b.cue)) continue;
      const speed = b.speed && b.speed > 0 ? b.speed : 1;
      const still = Boolean(b.anchor?.still || b.cue);
      const paced = still && !b.cue && b.kind === 'mg';
      const inMs = b.inMs ?? Math.round((b.anchor?.trimFrom ?? 0) * 1000);
      const srcEnd = inMs + (b.endMs - b.startMs) * speed;
      const upperRoom = b.curve ? undefined : b.reverse ? b.room?.headMs : b.room?.tailMs;
      const sourceMs = still ? Infinity
        : b.sourceDurMs != null ? b.sourceDurMs
          : upperRoom != null ? srcEnd + upperRoom * speed : Infinity;
      const link = links?.get(b.clipId);
      track.clips.push({
        id: b.clipId, startMs: b.startMs, endMs: b.endMs, inMs, speed, sourceMs,
        ...(b.curve && !still ? { curve: b.curve } : {}),
        ...(b.reverse ? { reverse: true } : {}),
        ...(b.kind === 'video' && !still ? { video: true } : {}),
        ...(still ? { still: true } : {}),
        ...(paced ? { paced: true } : {}),
        ...(b.kind === 'mg' ? { page: true } : {}),
        ...(link ? { link } : {}),
        ...(b.stream ? { stream: b.stream } : {}),
        ...(link && b.src ? { src: b.src.split('#')[0]! } : {}),
        ...(b.cue ? { cue: true } : {}),
      });
    }
  }
  const out = [...byIndex.values()].sort((a, b) => a.index - b.index);
  for (const track of out) {
    track.clips.sort((a, b) => a.startMs - b.startMs);
    if (!track.under) delete track.under;
  }
  return out;
}

/* ── a draft: the model being changed, and what it was ── */

/** A draft of the model, for edits planned elsewhere on the same terms (lib/transitions). */
export interface Draft {
  before: Map<string, { clip: EditClip; track: number }>;
  tracks: EditTrack[];
  /** Clips going to a track opened by this edit, and where it opens. */
  opened: Map<string, number>;
  /** The right half cut off a clip, by the clip's id. */
  cut: Map<string, EditClip>;
  shortMs: number;
  /** The dissolves' heads lifted out of the tracks while the edit is planned, by the id of each one's rest (draftShots). */
  heads: Map<string, Head>;
  /** Time on a track kept for clips the caller puts in after the edit. */
  taken: { track: number; startMs: number; endMs: number }[];
}

/**
 * A track this edit opens, at film.html place `insert`, for clips put there: one per `key` (a new track per track the
 * clips came from, say), with an index of its own below 0 so new tracks never share one by accident.
 */
function openTrack(d: Draft, insert: number, key: string, from?: EditTrack): EditTrack {
  const name = `${insert}:${key}`;
  const found = d.tracks.find((t) => t.index < 0 && t.openKey === name);
  if (found) return found;
  const track: EditTrack = { index: Math.min(0, ...d.tracks.map((t) => t.index)) - 1, clips: [], openKey: name };
  if (from?.role) track.role = from.role;
  if (from?.muted) track.muted = true;
  if (from?.hidden) track.hidden = true;
  d.tracks.push(track);
  return track;
}

function draftOf(model: EditModel): Draft {
  const before = new Map<string, { clip: EditClip; track: number }>();
  const tracks = model.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c })) }));
  for (const t of model) for (const c of t.clips) before.set(c.id, { clip: c, track: t.index });
  return { before, tracks, opened: new Map(), cut: new Map(), shortMs: 0, heads: new Map(), taken: [] };
}

const lenOf = (c: EditClip): number => c.endMs - c.startMs;
const srcEndOf = (c: EditClip): number => partEndMs(c);
/** How much source there is outside either end of the trim, in film ms, at the speed it would play at. */
const headRoomOf = (c: EditClip): number => {
  const end = c.reverse ? c.sourceMs : 0;
  return c.still || !Number.isFinite(end) ? Infinity : Math.max(0, -localMsOf(c, end));
};
const tailRoomOf = (c: EditClip): number => {
  const end = c.reverse ? 0 : c.sourceMs;
  return c.still || !Number.isFinite(end) ? Infinity : Math.max(0, localMsOf(c, end) - lenOf(c));
};

/**
 * How much more of its source a clip can show at one edge, in film ms: how far that edge can still be pulled out.
 * Infinity for a still or a source with no end; undefined for a clip not in the model.
 */
export function sourceLeftMs(model: EditModel, id: string, edge: 'start' | 'end'): number | undefined {
  const c = model.flatMap((t) => t.clips).find((x) => x.id === id);
  if (!c) return undefined;
  if (edge === 'end') return tailRoomOf(c);
  return headRoomOf(c) - (c.link ? draftShots(model, []).d.heads.get(id)?.lap ?? 0 : 0);
}

function trackAt(d: Draft, index: number): EditTrack | undefined {
  return d.tracks.find((t) => t.index === index);
}

function find(d: Draft, id: string): { track: EditTrack; clip: EditClip } | null {
  for (const track of d.tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { track, clip };
  }
  return null;
}

/** An edge moved on a clip whose speed changes: each second of the file goes on playing at its own, and the average is the new part's. */
function setPart(c: EditClip, startMs: number, endMs: number): void {
  const [a, b] = [startMs, endMs].map((ms) => Math.round(sourceMsAt(c, ms - c.startMs)));
  const from = Math.max(0, Math.min(a!, b!)), to = Math.min(Math.max(a!, b!), c.sourceMs);
  if (endMs > startMs && to > from) c.speed = averageSpeed(to - from, endMs - startMs);
  c.inMs = from;
  c.startMs = startMs;
  c.endMs = endMs;
}

/** How much longer a clip can show past its end, ms of the film: what its file has there (played backwards, before its part); a still holds. */
export const roomPastEnd = (c: EditClip): number => tailRoomOf(c);
/** A clip with its edges put elsewhere on the film, each second of its file staying where it is on it. */
export function withEdges(c: EditClip, startMs: number, endMs: number): EditClip {
  if (c.curve) { const part = { ...c }; setPart(part, startMs, endMs); return part; }
  return { ...c, startMs, endMs, inMs: c.still ? c.inMs : c.inMs + (c.reverse ? c.endMs - endMs : startMs - c.startMs) * c.speed };
}
/** The edits that have a clip end `byMs` later (earlier, below 0), what it shows until then as it was; and the clip as it is then. */
export function endLater(c: EditClip, byMs: number): { clip: EditClip; edits: PropEdit[] } {
  const clip = withEdges(c, c.startMs, c.endMs + byMs), secs = (ms: number) => Math.round(ms) / 1000;
  return { clip, edits: [
    c.reverse ? { clip: c.id, prop: 'start', value: secs(clip.inMs) } : { clip: c.id, prop: 'end', value: secs(partEndMs(clip)) },
    ...(clip.speed !== c.speed ? [{ clip: c.id, prop: 'speed', value: clip.speed }] : []),
  ] };
}

/** Whether two pieces of one shot play alike: at one speed, or along one curve. */
export function samePace(a: Pick<EditClip, 'speed' | 'curve'>, b: Pick<EditClip, 'speed' | 'curve'>): boolean {
  if (!a.curve || !b.curve) return !a.curve && !b.curve && a.speed === b.speed;
  return a.curve.length === b.curve.length && a.curve.every(([s, v], i) => s === b.curve![i]![0] && v === b.curve![i]![1]);
}

/** Two pieces of one curved shot made one: `c` plays both parts, its average over both. Its place on the film is the caller's. */
export function joinPart(c: EditClip, other: EditClip): void {
  const from = Math.min(c.inMs, other.inMs), to = Math.max(partEndMs(c), partEndMs(other));
  c.speed = averageSpeed(to - from, lenOf(c) + lenOf(other));
  c.inMs = from;
}

/** Move the head, keeping the source shown at the tail fixed. */
function setStart(c: EditClip, ms: number): void {
  if (c.still) c.vin = (c.vin ?? 0) + (ms - c.startMs);
  else if (c.curve) { setPart(c, ms, c.endMs); return; }
  else if (!c.reverse) c.inMs = Math.max(0, c.inMs + (ms - c.startMs) * c.speed);
  c.startMs = ms;
}

/** Move the tail, keeping the source shown at the head fixed. */
function setEnd(c: EditClip, ms: number): void {
  if (c.curve) { setPart(c, c.startMs, ms); return; }
  if (c.reverse) c.inMs = Math.max(0, c.inMs - (ms - c.endMs) * c.speed);
  c.endMs = ms;
}

function shiftClip(c: EditClip, ms: number): void {
  c.startMs += ms;
  c.endMs += ms;
}

/**
 * The tracks a ripple moves and those whose room limits it: the unlocked tracks edited, both (other tracks follow
 * only by linkage, see carry).
 */
function follow(d: Draft, edited: Iterable<number>): { tracks: number[]; bound: number[] } {
  const own = new Set(edited);
  const tracks = d.tracks.filter((t) => !t.locked && own.has(t.index)).map((t) => t.index);
  return { tracks, bound: tracks };
}

/**
 * How far left what starts at or after `point` on a track can go before it meets what stays (what starts before it).
 * Infinity when nothing starts after it.
 */
function roomBefore(track: EditTrack, point: number, skip?: ReadonlySet<string>): number {
  let floor = 0;
  let first = Infinity;
  for (const c of track.clips) {
    if (skip?.has(c.id)) continue;
    if (c.startMs >= point - TOUCH_MS) first = Math.min(first, c.startMs);
    else floor = Math.max(floor, c.endMs);
  }
  return Number.isFinite(first) ? Math.max(0, first - floor) : Infinity;
}

/**
 * Move what starts at or after `point` by `deltaMs` on these tracks. Leftwards, the tracks in `bound` (those edited)
 * go only as far as every one of them has room, and the time that could not be closed is added to `shortMs`; each
 * other track goes as far as that, or as far as its own room allows. Returns the shift made on the bound tracks;
 * `moved`, when given, gets each track's.
 */
function rippleAt(
  d: Draft,
  point: number,
  deltaMs: number,
  tracks: readonly number[],
  skip?: ReadonlySet<string>,
  bound: readonly number[] = tracks,
  moved?: Map<number, number>,
): number {
  const rows = tracks.map((i) => trackAt(d, i)).filter((t): t is EditTrack => Boolean(t && !t.locked));
  const limits = rows.filter((t) => bound.includes(t.index));
  let amount = deltaMs;
  if (amount < 0) {
    /* nothing edited to close: nothing moves */
    if (!limits.length) return 0;
    const room = Math.min(...limits.map((t) => roomBefore(t, point, skip)));
    if (-amount > room) {
      d.shortMs += -amount - room;
      amount = -room;
    }
  }
  if (!amount) return 0;
  for (const t of rows) {
    const by = amount < 0 && !limits.includes(t) ? Math.max(amount, -roomBefore(t, point, skip)) : amount;
    if (!by) continue;
    moved?.set(t.index, by);
    for (const c of t.clips) {
      if (!skip?.has(c.id) && c.startMs >= point - TOUCH_MS) shiftClip(c, by);
    }
  }
  return amount;
}

/**
 * Close spans of time taken off tracks (`byTrack`): each track its own, from its last span back, so closing one does
 * not move the ones before it. Returns the shifts made, for mapping a time from before to after (see mapThrough).
 */
interface Shift { point: number; byTrack: ReadonlyMap<number, number> }
function closeSpans(d: Draft, byTrack: ReadonlyMap<number, { startMs: number; endMs: number }[]>): Shift[] {
  const shifts: Shift[] = [];
  for (const [track, spans] of byTrack) {
    if (!trackAt(d, track) || trackAt(d, track)!.locked) continue;
    for (const span of mergeSpans(spans).reverse()) {
      const moved = new Map<number, number>();
      rippleAt(d, span.endMs, -(span.endMs - span.startMs), [track], undefined, [track], moved);
      if (moved.size) shifts.push({ point: span.endMs, byTrack: moved });
    }
  }
  return shifts;
}

function mergeSpans(spans: readonly { startMs: number; endMs: number }[]): { startMs: number; endMs: number }[] {
  const out: { startMs: number; endMs: number }[] = [];
  for (const s of [...spans].sort((a, b) => a.startMs - b.startMs)) {
    const last = out.at(-1);
    if (last && s.startMs <= last.endMs + TOUCH_MS) last.endMs = Math.max(last.endMs, s.endMs);
    else if (s.endMs > s.startMs) out.push({ ...s });
  }
  return out;
}

/** A time from before some shifts, after them, on one track: inside a closed span it lands where the span closed to. */
function mapThrough(ms: number, track: number, shifts: readonly Shift[]): number {
  let at = ms;
  for (const s of shifts) {
    const amount = s.byTrack.get(track);
    if (!amount) continue;
    if (at >= s.point - TOUCH_MS) at += amount;
    else if (amount < 0 && at > s.point + amount) at = s.point + amount;
  }
  return at;
}

/** Cut a clip in two at `ms`: the right half is a new clip (`<id>~b`) right after it. */
function cutAt(d: Draft, track: EditTrack, c: EditClip, ms: number): EditClip | null {
  if (!(ms > c.startMs + TOUCH_MS && ms < c.endMs - TOUCH_MS)) return null;
  let id = `${c.id}~b`;
  const taken = new Set([...d.before.keys(), ...[...d.cut.values()].map((clip) => clip.id)]);
  for (let n = 2; taken.has(id); n++) id = `${c.id}~b${n}`;
  const right: EditClip = { ...c, id };
  setStart(right, ms);
  setEnd(c, ms);
  track.clips.push(right);
  const next = d.cut.get(c.id);
  if (next) d.cut.set(right.id, next);
  d.cut.set(c.id, right);
  return right;
}

/**
 * Take [a, b) off a track: what lies inside goes, what reaches into it is trimmed back, what spans it is cut in two.
 * A piece shorter than a frame goes too. With `only`, just those clips (the rest of the track stays as it is).
 */
function clearRange(d: Draft, track: EditTrack, a: number, b: number, skip?: ReadonlySet<string>, only?: ReadonlySet<string>): void {
  for (const c of [...track.clips]) {
    if (skip?.has(c.id) || (only && !only.has(c.id)) || c.endMs <= a + TOUCH_MS || c.startMs >= b - TOUCH_MS) continue;
    if (c.startMs < a && c.endMs > b) {
      /* spanning it: cut in two, unless one side would be a sliver (then that side goes) */
      const keepLeft = a - c.startMs >= PIECE_MIN_MS;
      const keepRight = c.endMs - b >= PIECE_MIN_MS;
      if (keepLeft && keepRight) cutAt(d, track, c, b);
      if (keepLeft) setEnd(c, a);
      else if (keepRight) setStart(c, b);
      else c.endMs = c.startMs;
    } else if (c.startMs < a) {
      setEnd(c, a);
    } else if (c.endMs > b) {
      setStart(c, b);
    } else {
      c.endMs = c.startMs;
    }
    if (lenOf(c) < PIECE_MIN_MS) track.clips.splice(track.clips.indexOf(c), 1);
  }
}

/**
 * An overwrite of [a, b) on these tracks takes the same time off the clips linked to what it covers there (a video's
 * detached sound), on their own tracks: no sound is left under a picture that is gone. Other clips on those tracks,
 * and locked tracks, stay. Called before the tracks themselves are cleared.
 */
function clearLinked(d: Draft, tracks: readonly number[], a: number, b: number, skip?: ReadonlySet<string>): void {
  const links = new Set<string>();
  for (const t of d.tracks) {
    if (!tracks.includes(t.index)) continue;
    for (const c of t.clips) {
      if (c.link && !skip?.has(c.id) && c.endMs > a + TOUCH_MS && c.startMs < b - TOUCH_MS) links.add(c.link);
    }
  }
  if (!links.size) return;
  for (const t of d.tracks) {
    if (t.locked || tracks.includes(t.index)) continue;
    const only = new Set(t.clips.filter((c) => c.link && links.has(c.link) && !skip?.has(c.id)).map((c) => c.id));
    if (only.size) clearRange(d, t, a, b, skip, only);
  }
}

/**
 * The right halves an edit cut off linked clips: those cut together (a picture and its sound) are linked to each
 * other with a link of their own, as the left halves stay linked; a half cut alone is linked to nothing, or it would
 * pull the clips its left half is linked to along.
 */
function relinkCuts(d: Draft): void {
  if (!d.cut.size) return;
  const now = new Set(d.tracks.flatMap((t) => t.clips));
  const byLink = new Map<string, EditClip[]>();
  for (const right of d.cut.values()) {
    if (!right.link || !now.has(right)) continue;
    byLink.set(right.link, [...(byLink.get(right.link) ?? []), right]);
  }
  if (!byLink.size) return;
  const taken = new Set([...d.before.values()].flatMap((x) => (x.clip.link ? [x.clip.link] : [])));
  for (const [link, halves] of byLink) {
    let fresh: string | undefined;
    if (halves.length > 1) {
      fresh = `${link}-b`;
      for (let n = 2; taken.has(fresh); n++) fresh = `${link}-b-${n}`;
      taken.add(fresh);
    }
    for (const right of halves) {
      if (fresh) right.link = fresh;
      else delete right.link;
    }
  }
}

/* ── linkage: what rides on the main track ── */

/** A clip's moment of its footage at film ms `ms`: source ms, or for a still ms into it. */
const momentAt = (c: EditClip, ms: number): number => (
  c.still ? (c.vin ?? 0) + (ms - c.startMs)
    : sourceMsAt(c, ms - c.startMs)
);

/** Where on the film a clip shows a moment of its footage now; null when it does not show it (trimmed away). */
function filmAtMoment(c: EditClip, at: number): number | null {
  const ms = c.still ? c.startMs + (at - (c.vin ?? 0)) : c.startMs + localMsOf(c, at);
  return ms >= c.startMs - TOUCH_MS && ms < c.endMs - TOUCH_MS ? ms : null;
}

/**
 * A clip riding on the main track: on one of its clips (`host`), from the moment of its footage it starts at (`at`),
 * or on the main track's end (`end`: `at` is how far after the end it starts, `host` none). `lead`: a clip it is
 * linked to, whose ride it shares, keeping its place beside it.
 */
export interface Ride { host: string; at: number; end?: true; lead?: string }

/** The first host and at most one crossed cut (ridesOn), shared by every
 * overlay in one plan. Prefix ends preserve first-match order even where
 * shots overlap. An unsorted input keeps the caller's original priority. */
function rideLookup(main: EditTrack) {
  const { clips } = main;
  const ends: number[] = [];
  const boundaries = new Set<number>();
  let sorted = true;
  let lastStart = -Infinity;
  let end = -Infinity;
  for (const c of clips) {
    if (c.startMs < lastStart) sorted = false;
    lastStart = c.startMs;
    end = Math.max(end, c.endMs);
    ends.push(end - TOUCH_MS);
    boundaries.add(c.startMs);
    boundaries.add(c.endMs);
  }
  const cuts = [...boundaries].sort((a, b) => a - b);
  const firstAfter = (times: number[], ms: number): number => {
    let lo = 0, hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (times[mid]! <= ms) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return (clip: EditClip): Ride | null => {
    const host = sorted ? clips[firstAfter(ends, clip.startMs)] : hostOf(main, clip);
    if (host && clip.startMs >= host.startMs - TOUCH_MS) {
      const second = cuts[firstAfter(cuts, clip.startMs + TOUCH_MS) + 1];
      if (second == null || second >= clip.endMs - TOUCH_MS) {
        return { host: host.id, at: momentAt(host, clip.startMs) };
      }
    }
    /* within a frame of the end: what a person sees as starting there */
    return Math.abs(clip.startMs - end) <= frameMs(1) ? { host: '', at: clip.startMs - end, end: true } : null;
  };
}

/**
 * The clips riding on the main track as the film was (ridesOn), on unlocked tracks, but those in `skip` (the clips in
 * hand: they go where the hand puts them). One starting where the main track ends (an end card) rides on that end,
 * keeping to it: closing up the main track leaves no black before it, and a film made longer does not run under it
 * (bench, 2026-12-07: a person deleting a shot left five seconds of black before the agent's 「完」). Clips linked
 * to each other (one `data-link`, none of them on the main track) ride as one, as the longest of them does (a title,
 * not the head it dissolves in with): linkage moved a title's head and left its rest, tearing it in two.
 */
function ridesOf(model: EditModel, main: number | null, skip: ReadonlySet<string> = new Set()): Map<string, Ride> {
  const out = new Map<string, Ride>();
  const mainTrack = model.find((track) => track.index === main);
  if (!mainTrack || mainTrack.locked || !mainTrack.clips.length || model.length < 2) return out;
  const rideOf = rideLookup(mainTrack);
  const linked = new Map<string, { lead: EditClip; alone: boolean; locked: boolean; ride?: Ride | null }>();
  for (const track of model) for (const clip of track.clips) {
    if (!clip.link) continue;
    const alone = track === mainTrack || skip.has(clip.id);
    const group = linked.get(clip.link);
    if (!group) {
      linked.set(clip.link, { lead: clip, alone, locked: Boolean(track.locked) });
      continue;
    }
    group.alone ||= alone;
    group.locked ||= Boolean(track.locked);
    const lead = group.lead;
    if (lenOf(clip) > lenOf(lead) + TOUCH_MS
      || (Math.abs(lenOf(clip) - lenOf(lead)) <= TOUCH_MS && clip.startMs < lead.startMs)) group.lead = clip;
  }
  for (const track of model) {
    if (track === mainTrack || track.locked) continue;
    for (const clip of track.clips) {
      if (skip.has(clip.id)) continue;
      const group = clip.link ? linked.get(clip.link) : undefined;
      /* a shot's own parts (a dissolve's head over the main track) and a group partly in hand ride each alone */
      if (!group || group.alone) {
        const ride = rideOf(clip);
        if (ride) out.set(clip.id, ride);
        continue;
      }
      /* a part on a locked track holds them all */
      if (group.locked) continue;
      if (group.ride === undefined) group.ride = rideOf(group.lead);
      const { lead, ride } = group;
      if (ride) out.set(clip.id, lead === clip ? ride : { ...ride, lead: lead.id });
    }
  }
  return out;
}

/** What goes with the main track in an edit: with linkage all that rides on it; without it the white pages under its
    dips alone, which are part of its cuts. */
function ridersOf(model: EditModel, linkage: boolean | undefined, main: number | null, skip?: ReadonlySet<string>): Map<string, Ride> {
  if (linkage) return ridesOf(model, main, skip);
  const under = new Set(model.flatMap((t) => (t.under ? t.clips.map((c) => c.id) : [])));
  return under.size ? new Map([...ridesOf(model, main, skip)].filter(([id]) => under.has(id))) : new Map<string, Ride>();
}

const overlap = (a: { startMs: number; endMs: number }, b: { startMs: number; endMs: number }): boolean => (
  a.startMs < b.endMs - TOUCH_MS && a.endMs > b.startMs + TOUCH_MS
);

/**
 * The riders put back on their moments after an edit: each goes where its main-track clip now shows the moment it
 * started at (with the clip, when the clip moved; after a cut, with the half that shows it). One whose clip is gone
 * goes too with `dropWithHost` (a delete), else stays; one whose moment is trimmed away stays. One riding on the main
 * track's end goes as far after its end as it was (stays when the main track is left empty); one led by a clip it is
 * linked to keeps its place beside it, and goes when it goes. Riders carried into another clip on their track go to
 * a free track nearby (settle).
 */
function carry(d: Draft, rides: ReadonlyMap<string, Ride>, dropWithHost = false): void {
  if (!rides.size) return;
  // Build this after the edit. A cut may have lost either half, and a
  // shot may now be on a different track from the one in d.before.
  const live = new Map<string, { track: EditTrack; clip: EditClip }>();
  for (const track of d.tracks) for (const clip of track.clips) live.set(clip.id, { track, clip });
  const main = mainTrackOf(d.tracks);
  const mainClips = (main == null ? undefined : trackAt(d, main))?.clips ?? [];
  const end = mainClips.length ? Math.max(...mainClips.map((c) => c.endMs)) : null;
  const moved = new Set<EditClip>();
  const dropped = new Set<string>();
  const put = (at: { track: EditTrack; clip: EditClip }, to: number | null) => {
    if (to == null || Math.abs(Math.max(0, to) - at.clip.startMs) < 0.5) return;
    shiftClip(at.clip, Math.max(0, to) - at.clip.startMs);
    moved.add(at.clip);
  };
  /* the clips that lead first, then those linked to them */
  for (const [id, ride] of rides) {
    if (ride.lead) continue;
    const at = live.get(id);
    if (!at || at.track.locked) continue;
    if (ride.end) {
      put(at, end == null ? null : end + ride.at);
      continue;
    }
    const left = live.get(ride.host)?.clip;
    const cut = d.cut.get(ride.host);
    const right = cut && live.get(cut.id)?.clip === cut ? cut : undefined;
    if (!left && !right) {
      if (dropWithHost) {
        live.delete(id);
        dropped.add(id);
      }
      continue;
    }
    const to = left ? filmAtMoment(left, ride.at) : null;
    put(at, to == null && right ? filmAtMoment(right, ride.at) : to);
  }
  for (const [id, ride] of rides) {
    if (!ride.lead) continue;
    const at = live.get(id);
    if (!at || at.track.locked) continue;
    if (dropped.has(ride.lead)) {
      live.delete(id);
      dropped.add(id);
      continue;
    }
    const lead = live.get(ride.lead)?.clip;
    const was = d.before.get(id)?.clip;
    const leadWas = d.before.get(ride.lead)?.clip;
    if (lead && was && leadWas) put(at, lead.startMs + (was.startMs - leadWas.startMs));
  }
  if (dropped.size) for (const t of d.tracks) t.clips = t.clips.filter((c) => !dropped.has(c.id));
  if (moved.size) settle(d, moved);
}

/**
 * Clips an edit carried into another clip on their track (linkage) go to another track: the one carried goes, the
 * one that stayed stays. Where: the nearest unlocked track of their kind (picture or sound) with room, not the main
 * track; else a new track beside theirs (newTrackSide).
 */
function settle(d: Draft, moved: ReadonlySet<EditClip>): void {
  const main = mainTrackOf(d.tracks);
  for (const t of [...d.tracks]) {
    /* a cue carried over another stays: its file cuts the other short */
    if (t.index < 0 || t.locked || t.index === main || t.captions) continue;
    if (!t.clips.some((c) => moved.has(c))) continue;
    // Starts are monotone. Only intervals still open can displace a
    // rider. Retain their order for ties and relocate in the same order.
    const active: EditClip[] = [];
    const leaving = new Set<EditClip>();
    for (const c of [...t.clips].sort((a, b) => a.startMs - b.startMs)) {
      let keep = 0;
      let blocked = false;
      for (const prev of active) {
        if (prev.endMs <= c.startMs + TOUCH_MS) continue;
        if (overlap(prev, c)) {
          if (moved.has(c)) blocked = true;
          else if (moved.has(prev)) {
            leaving.add(prev);
            relocate(d, t, prev, main);
            continue;
          }
        }
        active[keep++] = prev;
      }
      active.length = keep;
      if (blocked) {
        leaving.add(c);
        relocate(d, t, c, main);
      } else active.push(c);
    }
    if (leaving.size) t.clips = t.clips.filter((c) => !leaving.has(c));
  }
}

/** Automatically moving a clip must not change whether it can be seen or heard. */
export function sameTrackFlags(a: EditTrack, b: EditTrack): boolean {
  return Boolean(a.muted) === Boolean(b.muted) && Boolean(a.hidden) === Boolean(b.hidden);
}

function relocate(d: Draft, from: EditTrack, c: EditClip, main: number | null): void {
  const sound = (t: EditTrack) => t.role === 'audio';
  const free = d.tracks
    .filter((t) => t !== from && t.index >= 0 && t.index !== main && !t.locked && !t.captions && sound(t) === sound(from) && sameTrackFlags(t, from))
    .filter((t) => !t.clips.some((x) => overlap(x, c)))
    .sort((a, b) => {
      const away = Math.abs(a.index - from.index) - Math.abs(b.index - from.index);
      return away || (sound(from) ? b.index - a.index : a.index - b.index);
    })[0];
  if (free) {
    free.clips.push(c);
    return;
  }
  const insert = newTrackSide(from.index, from.role);
  d.opened.set(c.id, insert);
  let n = 0;
  let opened = openTrack(d, insert, `settle-${from.index}-${n}`, from);
  while (opened.clips.some((x) => overlap(x, c))) opened = openTrack(d, insert, `settle-${from.index}-${++n}`, from);
  opened.clips.push(c);
}

/* ── dissolves: a shot in two pieces ── */

/** The least of a dissolve, and of the shot left after it (ms). */
const DISSOLVE_MIN_MS = 40;

/** Times written in film.html are each rounded alone: two that meet are this close (ms). */
const MEET_MS = 1.5;
/** Whether a clip ends where another starts: a ms of its file is more of the film when it is slowed. */
const meets = (c: EditClip, startMs: number): boolean => Math.abs(startMs - c.endMs) <= MEET_MS / Math.min(1, c.speed || 1);

/**
 * A cross dissolve (a move, a crossfade) on a cut has its incoming shot in two pieces (transitions.ts): the head, on a
 * track beside over the end of the clip before, and the rest, against the cut, linked to it. An edit sees the shot as
 * its rest: draftShots lifts the heads out, and planOf lays each back against its rest (layHeads), so nothing parts
 * them. Where the two shots no longer meet the shot is whole again.
 */
interface Head {
  clip: EditClip;
  track: EditTrack;
  rest: EditClip;
  /** The clip it comes in over, and how long that one was. */
  over: { id: string; ms: number };
  /** The rest it goes by: its own, or for a sound the one of the picture it is linked to. */
  lead: string;
  /** How long it is: how much of the shot comes before its rest. */
  lap: number;
  /** The shot's first moment. */
  firstMs: number;
  /** The part of the shot it plays, as its rest says (headPart); and how far its end is from the rest's start, by rounding. */
  part: EditClip;
  skewMs: number;
  /** The shot is one of those the edit is for. */
  hand: boolean;
}

/** A shot's first moment (source ms; a still's, into it), `lap` of it before its rest. */
const firstOf = (rest: EditClip, lap: number): number => (rest.still ? rest.vin ?? 0 : sourceMsAt(rest, -lap));

/** The part of a shot a head `lap` long over its rest's start plays. */
const headPart = (rest: EditClip, lap: number): EditClip => withEdges(rest, rest.startMs - lap, rest.startMs);

const isSound = (t: EditTrack): boolean => t.role === 'audio';

/**
 * A head and its rest must identify one another uniquely. A single linked group can have several detached
 * sounds with the same file and times. Never lift two heads for one rest, even if a stream is missing.
 * Transition tools can supply the source and clip kind separately from the edit model.
 */
export function shotPairs(tracks: EditModel, facts?: (id: string) => { picture: boolean; src?: string } | undefined) {
  type Piece = { track: EditTrack; clip: EditClip; picture: boolean; src?: string };
  const groups = new Map<string, Piece[]>();
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (!clip.link) continue;
      const f = facts?.(clip.id);
      if (facts && !f) continue;
      const group = groups.get(clip.link) ?? [];
      group.push({ track, clip, picture: f?.picture ?? !isSound(track), src: f?.src ?? clip.src });
      groups.set(clip.link, group);
    }
  }
  const pairs = new Map<string, { head: Piece; rest: Piece }>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const byRest = new Map<Piece, Piece | null>();
    for (const head of group) {
      const h = head.clip;
      const matches = group.filter(({ track, clip: r, picture, src }) => {
        if (head.track === track || head.picture !== picture || head.src !== src || !meets(h, r.startMs)) return false;
        if (!picture && (h.stream ?? 1) !== (r.stream ?? 1)) return false;
        if (h.still || r.still) return Boolean(h.still && r.still);
        if (!samePace(r, h) || Boolean(r.reverse) !== Boolean(h.reverse)) return false;
        const [first, next] = h.reverse ? [r, h] : [h, r];
        return Math.abs(next.inMs - partEndMs(first)) <= MEET_MS * Math.max(1, first.speed);
      });
      for (const rest of matches) byRest.set(rest, matches.length === 1 && !byRest.has(rest) ? head : null);
    }
    for (const [rest, head] of byRest) if (head) pairs.set(head.clip.id, { head, rest });
  }
  return pairs;
}

/** The heads of the dissolves among these tracks, none on a locked track. */
function headsIn(tracks: readonly EditTrack[]): Head[] {
  const pairs = shotPairs(tracks);
  const out: Head[] = [];
  /* pictures first: a sound's head goes by its picture's */
  for (const pair of [...pairs.values()].sort((a, b) => Number(b.head.picture) - Number(a.head.picture))) {
    const { track, clip } = pair.head;
    const { track: home, clip: rest } = pair.rest;
    if (track.locked || home.locked || track.captions || home.captions) continue;
    const lap = lenOf(clip);
    const picture = isSound(track) ? out.find((h) => h.clip.link === clip.link && !isSound(h.track)) : undefined;
    /* A title on another track may end at the very same cut. Prefer the rest's own preceding clip.
       For a cut across tracks, only infer the outgoing clip when it is unambiguous. */
    const endsAtCut = (c: EditClip) => c.link !== clip.link && meets(c, rest.startMs);
    let over = (isSound(track) || home.index > track.index) ? home.clips.find(endsAtCut) : undefined;
    if (!over && !picture) {
      const across = tracks.filter((t) => t !== track && !t.locked && !t.captions && isSound(t) === isSound(track) && (isSound(t) || t.index > track.index))
        .flatMap((t) => t.clips.filter(endsAtCut));
      if (across.length !== 1) continue;
      over = across[0];
    }
    out.push({
      clip, track, rest, lap, hand: false,
      over: picture?.over ?? { id: over!.id, ms: lenOf(over!) },
      lead: picture?.lead ?? rest.id,
      firstMs: firstOf(rest, lap),
      part: headPart(rest, lap),
      skewMs: rest.startMs - clip.endMs,
    });
  }
  return out;
}

/**
 * A draft with the dissolves' heads lifted out, for an edit of the clips `ids`: `hand`, those clips with a head for
 * its rest (a head alone among them is taken apart from its shot and edited as any clip, as the clip `apart` is), and
 * `film`, the model without the heads.
 */
export function draftShots(model: EditModel, ids: readonly string[], apart?: string): { d: Draft; film: EditModel; hand: string[] } {
  const d = draftOf(model);
  const picked = new Set(ids);
  const restOf = new Map<string, string>();
  for (const head of headsIn(d.tracks)) {
    const { clip, track, rest } = head;
    if (clip.id === apart || (picked.has(clip.id) && !picked.has(rest.id))) continue;
    head.hand = picked.has(rest.id);
    track.clips = track.clips.filter((c) => c !== clip);
    d.heads.set(rest.id, head);
    restOf.set(clip.id, rest.id);
  }
  if (!d.heads.size) return { d, film: model, hand: [...ids] };
  return {
    d,
    film: model.map((t) => ({ ...t, clips: t.clips.filter((c) => !restOf.has(c.id)) })),
    hand: [...new Set(ids.map((id) => restOf.get(id) ?? id))],
  };
}

/** What is left of a clip, in order: it, and the halves cut off it. */
function piecesOf(d: Draft, id: string): { track: EditTrack; clip: EditClip }[] {
  const out = [];
  for (let next: string | undefined = id; next; next = d.cut.get(next)?.id) {
    const at = find(d, next);
    if (at) out.push(at);
  }
  return out;
}

/** The heads lifted, those going together (a picture's and its sound's) as one, by where their shots are. */
function headGroups(d: Draft): Head[][] {
  const groups = new Map<string, Head[]>();
  for (const head of d.heads.values()) groups.set(head.lead, [...(groups.get(head.lead) ?? []), head]);
  return [...groups.values()].sort((a, b) => a[0]!.rest.startMs - b[0]!.rest.startMs);
}

/** Where a dissolve is now: the end of the clip it comes in over, and how long it can be there; null: the two shots no longer meet. */
function meeting(d: Draft, [head]: readonly Head[]): { over: { track: EditTrack; clip: EditClip }; lap: number } | null {
  const rest = piecesOf(d, head!.rest.id)[0];
  const over = rest && piecesOf(d, head!.over.id).find(({ clip }) => meets(clip, rest.clip.startMs));
  if (!over) return null;
  const left = lenOf(over.clip);
  const lap = left < head!.over.ms - TOUCH_MS ? Math.min(head!.lap, left) : head!.lap;
  return lap >= DISSOLVE_MIN_MS ? { over, lap } : null;
}

/**
 * A shot whose dissolve goes, whole again: what its head showed is before its rest where that time is free, and with
 * `open` the remainder makes room after it, what follows on its track moving on. Where there is no such room, or the
 * shot's start was trimmed, it starts as its rest does. `rides`: the riders, not carried yet.
 */
function makeWhole(d: Draft, group: readonly Head[], open: boolean, rides?: Map<string, Ride>): void {
  const lead = group[0]!;
  const shots = group.flatMap((head) => piecesOf(d, head.rest.id).slice(0, 1));
  const first = shots[0]?.clip;
  let before = 0;
  let after = 0;
  if (first && Math.abs(firstOf(first, lead.lap) - lead.firstMs) <= MEET_MS * Math.max(1, first.speed)) {
    let room = Infinity;
    before = lead.lap;
    for (const { track, clip } of shots) {
      const others = [...track.clips.filter((c) => c !== clip), ...d.taken.filter((t) => t.track === track.index)];
      before = Math.min(before, clip.startMs - Math.max(0, ...others.filter((c) => c.startMs < clip.startMs).map((c) => c.endMs)));
      room = Math.min(room, ...others.filter((c) => c.startMs >= clip.startMs).map((c) => c.startMs - clip.endMs));
    }
    before = Math.max(0, before);
    after = open ? lead.lap - before : lead.hand ? Math.max(0, Math.min(lead.lap - before, room)) : 0;
  }
  for (const head of group) {
    d.heads.delete(head.rest.id);
    const here = piecesOf(d, head.rest.id)[0];
    if (!here) continue;
    const { clip: rest, track } = here;
    const ride = rides?.get(rest.id);
    if (ride) {
      const host = d.before.get(ride.host)?.clip;
      const by = ride.host === lead.rest.id ? before + after : before;
      ride.at = host && !host.still ? sourceMsAt(host, localMsOf(host, ride.at) - by) : ride.at - by;
    }
    if (open && after) rippleAt(d, rest.endMs, after, [track.index], new Set([rest.id]));
    setStart(rest, rest.startMs - before - after);
    shiftClip(rest, after);
    /* linked only to its head: alone again */
    if (!d.tracks.some((t) => t.clips.some((c) => c !== rest && c.link === rest.link))) delete rest.link;
  }
}

/**
 * The shots an edit parted from the clip they dissolve from, made whole before the riders are carried: on the tracks
 * it closes up or opens (`opens`), with room made for them.
 */
function partShots(d: Draft, rides: Map<string, Ride>, opens: (track: number) => boolean): void {
  for (const group of headGroups(d)) {
    const at = piecesOf(d, group[0]!.rest.id)[0];
    if (at && opens(at.track.index) && !meeting(d, group)) makeWhole(d, group, true, rides);
  }
}

/** The heads lifted put back against their rests; a dissolve longer than what is left of the clip before is as long as that. */
function layHeads(d: Draft): void {
  for (const group of headGroups(d)) {
    const now = meeting(d, group);
    if (!now) {
      makeWhole(d, group, false);
      continue;
    }
    for (const head of group) {
      d.heads.delete(head.rest.id);
      const at = piecesOf(d, head.rest.id)[0];
      if (!at) continue;
      const { clip, skewMs } = head;
      /* a sound out of step with its picture can have less before it */
      const lap = Math.min(head.lap, now.lap, at.clip.startMs - skewMs);
      if (lap < DISSOLVE_MIN_MS) continue;
      clip.endMs = at.clip.startMs - skewMs;
      clip.startMs = clip.endMs - lap;
      layPart(clip, head.part, headPart(at.clip, lap));
      layHead(d, head, at.track, now.over.track);
    }
  }
}

/** A head put on a track: its own when it is free there, else the nearest beside the clip it comes in over (a picture above it, a sound below), else a new one. */
function layHead(d: Draft, head: Head, home: EditTrack, over: EditTrack): void {
  const { clip } = head;
  const sound = isSound(head.track);
  const rowOf = (t: EditTrack): number => (t.index >= 0 ? t.index : (d.opened.get(t.clips[0]?.id ?? '') ?? 0) - 0.5);
  const fits = (t: EditTrack): boolean => t.index >= 0 && !t.locked && !t.captions && isSound(t) === sound && sameTrackFlags(t, head.track) && t !== home && t !== over
    && (sound || t.index < rowOf(over)) && !t.clips.some((c) => overlap(c, clip)) && !d.taken.some((x) => x.track === t.index && overlap(x, clip));
  const beside = fits(head.track) ? head.track : d.tracks.filter(fits)
    .sort((a, b) => Math.abs(a.index - rowOf(over)) - Math.abs(b.index - rowOf(over)))[0];
  if (beside) {
    beside.clips.push(clip);
    return;
  }
  /* a sound's under the tracks the caller's clips go on, whose places it names after this */
  const insert = sound ? Math.max(Math.ceil(rowOf(over)), ...d.taken.map((x) => x.track)) + 1 : Math.ceil(rowOf(over));
  let n = 0;
  const key = `head-${head.track.role}-${Boolean(head.track.muted)}-${Boolean(head.track.hidden)}`;
  let opened = openTrack(d, insert, `${key}-${n}`, head.track);
  while (opened.clips.some((c) => overlap(c, clip))) opened = openTrack(d, insert, `${key}-${++n}`, head.track);
  d.opened.set(clip.id, insert);
  opened.clips.push(clip);
}

/** A head playing the part of its shot it is laid back for: as it is written, moved in its file as far as that part did. */
function layPart(clip: EditClip, was: EditClip, now: EditClip): void {
  if (clip.still || !now.curve) {
    clip.speed = now.speed;
    if (!clip.still) clip.inMs = Math.max(0, clip.inMs + now.inMs - was.inMs);
    delete clip.curve;
    return;
  }
  if (now.curve === was.curve && Math.abs(now.inMs - was.inMs) < 0.5 && Math.abs(partEndMs(now) - partEndMs(was)) < 0.5) return;
  if (!samePace(clip, now)) clip.curve = now.curve;
  clip.inMs = now.inMs;
  clip.speed = now.speed;
}

/** A clip with what of its shot is under its dissolve: the whole shot, starting that much before it. */
export function shotOf(d: Draft, c: EditClip): EditClip {
  const lap = d.heads.get(c.id)?.lap;
  return lap ? withEdges(c, c.startMs - lap, c.endMs) : c;
}

/**
 * A clip put at a speed (with a curve, its average), playing the same part of its source, its start left where it is:
 * how much longer it is. For a shot with a dissolve that is the whole shot; the dissolve stays as long as it was, or as
 * the shot leaves it.
 */
export function setPace(d: Draft, c: EditClip, speed: number, curve?: SpeedCurve | null): number {
  const head = d.heads.get(c.id);
  const shot = shotOf(d, c);
  const length = (lenOf(shot) * shot.speed) / speed;
  const lap = !head || length < 2 * DISSOLVE_MIN_MS ? 0 : Math.min(head.lap, length - DISSOLVE_MIN_MS);
  const next: EditClip = { ...shot, startMs: c.startMs - lap, endMs: c.startMs - lap + length, speed };
  if (curve) next.curve = curve;
  else delete next.curve;
  if (lap) setStart(next, c.startMs);
  if (head) head.lap = lap;
  const grow = lenOf(next) - lenOf(c);
  if (!c.still) c.inMs = next.inMs;
  c.speed = next.speed;
  c.endMs += grow;
  if (next.curve) c.curve = next.curve;
  else delete c.curve;
  return grow;
}

/* ── the plan: what changed, as film.html's operations ── */

const sec = (ms: number): number => Math.round(ms) / 1000;

/**
 * The source end film.html writes (`#t=in,end`). A still can have a nonzero in point after a split; one with a time of
 * its own (`paced`) plays its seconds at its speed (a picture's is 1).
 */
const writtenEnd = (c: EditClip): number => (c.still ? c.inMs + lenOf(c) * c.speed : Math.min(srcEndOf(c), c.sourceMs));

/** The fields of a clip that changed from `was` to `now`, as ops.mjs's props take them. */
function changedFields(was: EditClip, now: EditClip): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  if (Math.abs(now.startMs - was.startMs) >= 0.5) out.at = sec(Math.max(0, now.startMs));
  if (!now.still && Math.abs(now.inMs - was.inMs) >= 0.5) out.start = sec(Math.max(0, now.inMs));
  if (Math.abs(writtenEnd(now) - writtenEnd(was)) >= 0.5) out.end = sec(writtenEnd(now));
  if (now.speed !== was.speed) out.speed = now.speed === 1 ? null : now.speed;
  if (now.curve !== was.curve) out.speedCurve = now.curve ?? null;
  if ((now.link ?? null) !== (was.link ?? null)) out.link = now.link ?? null;
  return out;
}

function planOf(d: Draft): EditPlan {
  layHeads(d);
  relinkCuts(d);
  const ops: Op[] = [];
  const edits: { clip: string; prop: string; value: PropValue }[] = [];
  const removes: Op[] = [];
  const placed = new Map<string, Placed>();
  const now = new Map<string, { clip: EditClip; track: number }>();
  for (const t of d.tracks) for (const c of t.clips) now.set(c.id, { clip: c, track: t.index });
  const destOf = (id: string, track: number): TrackDest => {
    const opened = d.opened.get(id);
    return opened != null ? { insert: opened } : track;
  };
  /*
   * A new track takes one clip as it opens (film.html opens a track per clip moved to `{ insert }`); the others on it
   * move onto it in a second step, by the place it has once all are open: the new tracks open in order of place, each
   * before the track that was there, so the i-th (in that order) is at `insert + i`.
   */
  const fresh = d.tracks.filter((t) => t.index < 0 && t.clips.length)
    .map((t) => ({ t, insert: d.opened.get(t.clips[0]!.id)! }))
    .sort((a, b) => a.insert - b.insert);
  const opener = new Set<string>();
  const joins = new Map<string, number>();
  fresh.forEach(({ t, insert }, i) => {
    const [first, ...rest] = [...t.clips].sort((a, b) => a.startMs - b.startMs);
    opener.add(first!.id);
    for (const c of rest) joins.set(c.id, insert + i);
  });
  const openEdits: { clip: string; prop: string; value: PropValue }[] = [];
  const joinEdits: { clip: string; prop: string; value: PropValue }[] = [];
  const splitIds = new Set(d.before.keys());
  for (const [id, was] of d.before) {
    /* Multiple disjoint overwrites can cut one source into more than two surviving pieces. Emit the
       whole chain, giving each right half a real id so subsequent splits address that half. */
    const firstRight = d.cut.get(id);
    if (firstRight && d.cut.has(firstRight.id)) {
      const pieces = [];
      for (let part: EditClip | undefined = now.get(id)?.clip ?? was.clip; part; part = d.cut.get(part.id)) {
        const live = now.get(part.id);
        if (live) pieces.push(live);
      }
      if (pieces.length) {
        let parent = was.clip;
        let parentId = id;
        for (let i = 0; i < pieces.length - 1; i++) {
          const cur = pieces[i]!;
          const next = pieces[i + 1]!.clip;
          const remainder = { ...next, endMs: pieces.at(-1)!.clip.endMs };
          let rightId = `${id}-b`;
          for (let n = 2; splitIds.has(rightId); n++) rightId = `${id}-b-${n}`;
          splitIds.add(rightId);
          ops.push({ op: 'split', clip: parentId, left: changedFields(parent, cur.clip), right: changedFields(parent, remainder), rightId });
          placed.set(cur.clip.id, { startMs: cur.clip.startMs, endMs: cur.clip.endMs, track: cur.track });
          parent = remainder;
          parentId = rightId;
        }
        const last = pieces.at(-1)!;
        for (const [prop, value] of Object.entries(changedFields(parent, last.clip))) edits.push({ clip: parentId, prop, value });
        placed.set(last.clip.id, { startMs: last.clip.startMs, endMs: last.clip.endMs, track: last.track });
        continue;
      }
    }
    /* A later overwrite may remove the left half of an earlier cut. Keep its surviving right half
       under the original id instead of deleting the whole source. */
    const cur = now.get(id) ?? (firstRight && !d.cut.has(firstRight.id) ? now.get(firstRight.id) : undefined);
    if (!cur) {
      removes.push({ op: 'remove', clip: id });
      placed.set(id, null);
      continue;
    }
    const fields = changedFields(was.clip, cur.clip);
    const dest = destOf(id, cur.track);
    const right = d.cut.get(id);
    if (right && now.has(id) && now.has(right.id)) {
      const rightFields = changedFields(was.clip, right);
      ops.push({ op: 'split', clip: id, left: fields, right: rightFields });
      placed.set(id, { startMs: cur.clip.startMs, endMs: cur.clip.endMs, track: dest });
      placed.set(right.id, { startMs: right.startMs, endMs: right.endMs, track: dest });
      continue;
    }
    const moved = typeof dest === 'object' || dest !== was.track;
    if (!Object.keys(fields).length && !moved) continue;
    for (const [prop, value] of Object.entries(fields)) edits.push({ clip: id, prop, value });
    if (joins.has(id)) joinEdits.push({ clip: id, prop: 'track', value: joins.get(id)! });
    else if (opener.has(id)) openEdits.push({ clip: id, prop: 'track', value: dest });
    else if (moved) edits.push({ clip: id, prop: 'track', value: dest });
    if (typeof dest === 'object' && !joins.has(id)) {
      /* applyProps writes flags before moving clips. Set them on the opener only after its track exists. */
      const opened = trackAt(d, cur.track);
      for (const prop of ['hidden', 'muted'] as const) if (opened?.[prop]) joinEdits.push({ clip: id, prop, value: true });
    }
    placed.set(id, { startMs: cur.clip.startMs, endMs: cur.clip.endMs, track: dest });
  }
  /* the openers in the order the new tracks open (see above) */
  const openOrder = (clip: string) => fresh.findIndex((f) => f.t.clips.some((c) => c.id === clip));
  openEdits.sort((a, b) => openOrder(a.clip) - openOrder(b.clip));
  if (edits.length || openEdits.length) ops.push({ op: 'props', edits: [...edits, ...openEdits] });
  if (joinEdits.length) ops.push({ op: 'props', edits: joinEdits });
  ops.push(...removes);
  return { ops, placed, shortMs: d.shortMs };
}

/**
 * A stretch of the film taken out, everything after it closed up (the library's captions: the words of a caption cut,
 * picture and sound with them): what lies in it goes, what crosses its edges is trimmed to them (a clip across the
 * whole of it is cut in two), and every clip after it moves back by its length, on every track but a locked one.
 */
export function planCutRange(model: EditModel, range: { startMs: number; endMs: number }): EditPlan {
  const { d } = draftShots(model, []);
  const { startMs: a, endMs: b } = range;
  const len = b - a;
  if (!(len > TOUCH_MS)) return emptyPlan();
  /* of a dissolve it takes from, what comes after it is left */
  for (const [id, head] of d.heads) {
    const cutMs = head.rest.startMs;
    if (a >= cutMs - TOUCH_MS || b <= cutMs - head.lap + TOUCH_MS) continue;
    head.lap = Math.min(head.lap, cutMs - b);
    if (head.lap < DISSOLVE_MIN_MS) d.heads.delete(id);
  }
  for (const t of d.tracks) {
    if (t.locked) continue;
    for (const c of [...t.clips]) {
      if (c.endMs <= a + TOUCH_MS) continue;
      if (c.startMs >= b - TOUCH_MS) { shiftClip(c, -len); continue; }
      if (c.startMs >= a - TOUCH_MS && c.endMs <= b + TOUCH_MS) { t.clips.splice(t.clips.indexOf(c), 1); continue; }
      if (c.startMs < a && c.endMs > b) {
        const right = cutAt(d, t, c, b);
        setEnd(c, a);
        if (right) shiftClip(right, -len);
        continue;
      }
      if (c.startMs < a) { setEnd(c, a); continue; }
      setStart(c, b);
      shiftClip(c, -len);
    }
  }
  return planOf(d);
}

/* the draft's own steps, for edits planned elsewhere (lib/transitions) */
export { carry, draftOf, find as findInDraft, follow, planOf, ridersOf, ridesOf, rippleAt, setEnd, setStart, trackAt };

/** An edit that changes nothing. */
export function emptyPlan(): EditPlan {
  return { ops: [], placed: new Map(), shortMs: 0 };
}

/* ── linked clips ── */

/** These clips and every clip linked to one of them. */
export function linkedIds(model: EditModel, ids: readonly string[]): string[] {
  const out = new Set(ids);
  const links = new Set<string>();
  for (const track of model) for (const c of track.clips) if (c.link && out.has(c.id)) links.add(c.link);
  if (links.size) for (const track of model) for (const c of track.clips) if (c.link && links.has(c.link)) out.add(c.id);
  return [...out];
}

/** A link value no clip has yet, from `base`. */
export function freshLink(model: EditModel, base: string, taken: ReadonlySet<string> = new Set()): string {
  const used = new Set([...taken, ...model.flatMap((t) => t.clips.flatMap((c) => (c.link ? [c.link] : [])))]);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/**
 * Link clips: they all get one `data-link`, the first's id (or a link one of them has already, so clips linked before
 * stay with them). Fewer than two clips link nothing.
 */
export function planLink(model: EditModel, ids: readonly string[]): Op[] {
  if (ids.length < 2) return [];
  const byId = new Map<string, EditClip>();
  for (const track of model) for (const c of track.clips) if (!byId.has(c.id)) byId.set(c.id, c);
  const picked = ids.map((id) => byId.get(id)).filter((c): c is EditClip => Boolean(c));
  if (picked.length < 2) return [];
  const kept = picked.find((c) => c.link)?.link;
  const link = kept ?? freshLink(model, picked[0]!.id);
  const edits = picked.filter((c) => c.link !== link).map((c) => ({ clip: c.id, prop: 'link', value: link }));
  return edits.length ? [{ op: 'props', edits }] : [];
}

/** Unlink clips: their `data-link` goes, and so does the last one's left alone with that link. */
export function planUnlink(model: EditModel, ids: readonly string[]): Op[] {
  const selected = new Set(ids);
  const gone = new Set<string>();
  // Keep affected groups in encounter order. Only a single remaining partner also loses its link.
  const partners = new Map<string, string | null | undefined>();
  for (const track of model) for (const c of track.clips) {
    if (c.link && selected.has(c.id)) {
      gone.add(c.id);
      partners.set(c.link, undefined);
    }
  }
  for (const track of model) for (const c of track.clips) {
    if (c.link && partners.has(c.link) && !gone.has(c.id)) {
      partners.set(c.link, partners.get(c.link) === undefined ? c.id : null);
    }
  }
  for (const id of partners.values()) if (id != null) gone.add(id);
  return gone.size ? [{ op: 'props', edits: [...gone].map((clip) => ({ clip, prop: 'link', value: null })) }] : [];
}

/* ── gaps ── */

/** The empty stretch of a track around `ms`, between two clips or before the first; null on a clip or after the last. */
export function gapAt(model: EditModel, track: number, ms: number): { startMs: number; endMs: number } | null {
  const clips = model.find((t) => t.index === track)?.clips ?? [];
  if (clips.some((c) => ms >= c.startMs && ms < c.endMs)) return null;
  const startMs = Math.max(0, ...clips.filter((c) => c.endMs <= ms).map((c) => c.endMs));
  const after = clips.filter((c) => c.startMs > ms).map((c) => c.startMs);
  if (!after.length) return null;
  const endMs = Math.min(...after);
  return endMs - startMs > TOUCH_MS ? { startMs, endMs } : null;
}

/** Close a gap: what comes after it on its track moves back (a ripple; with linkage, what rides on it along). */
export function planCloseGap(model: EditModel, track: number, gap: { startMs: number; endMs: number }, sw: Switches = NO_SWITCHES): EditPlan {
  const { d, film } = draftShots(model, []);
  if (trackAt(d, track)?.locked) return emptyPlan();
  const rides = ridersOf(film, sw.linkage, mainTrackOf(model));
  closeSpans(d, new Map([[track, [gap]]]));
  carry(d, rides);
  return planOf(d);
}

/** The gaps on a track: before its first clip and between clips (not after the last). */
export function gapsOf(model: EditModel, track: number): { startMs: number; endMs: number }[] {
  const spans: { startMs: number; endMs: number }[] = [];
  let end = 0;
  for (const c of [...(model.find((t) => t.index === track)?.clips ?? [])].sort((x, y) => x.startMs - y.startMs)) {
    if (c.startMs - end > TOUCH_MS) spans.push({ startMs: end, endMs: c.startMs });
    end = Math.max(end, c.endMs);
  }
  return spans;
}

/** Every gap on a track closed at once, as closing each does. Nothing on a locked track. */
export function planCloseTrackGaps(model: EditModel, track: number, sw: Switches = NO_SWITCHES): EditPlan {
  const spans = gapsOf(model, track);
  if (!spans.length || model.find((t) => t.index === track)?.locked) return emptyPlan();
  const { d, film } = draftShots(model, []);
  const rides = ridersOf(film, sw.linkage, mainTrackOf(model));
  closeSpans(d, new Map([[track, spans]]));
  carry(d, rides);
  return planOf(d);
}

/** The main track closed up, when its magnet is turned on (planCloseTrackGaps on the main track). */
export function planCloseMainGaps(model: EditModel, sw: Switches): EditPlan {
  const main = mainTrackOf(model);
  return main == null ? emptyPlan() : planCloseTrackGaps(model, main, sw);
}

/**
 * The gaps after these clips filled: each one's end drawn out to where the next clip on its track starts, nothing
 * moving (captions read through a pause). The last on its track stays, as does one with no more of its source to show
 * (it goes as far as it can) or on a locked track.
 */
export function planFillGaps(model: EditModel, ids: readonly string[]): EditPlan {
  const { d, hand } = draftShots(model, ids);
  const picked = new Set(hand);
  for (const track of d.tracks) {
    if (track.locked) continue;
    track.clips.forEach((clip, i) => {
      const next = track.clips[i + 1];
      if (!picked.has(clip.id) || !next || next.startMs - clip.endMs <= TOUCH_MS) return;
      setEnd(clip, clip.endMs + Math.min(next.startMs - clip.endMs, tailRoomOf(clip)));
    });
  }
  return planOf(d);
}

/**
 * Two shots written on different tracks can be an accidental overlap or an intentional overlay.
 * Only repair an explicit selection, keeping every start in place and trimming the outgoing tail.
 * A full frame can be either 33 or 34 ms at 30 fps. Keep both, and leave linked transitions alone.
 */
export function planTrimSubframeOverlaps(model: EditModel, ids: readonly string[]): EditPlan {
  if (ids.length < 2) return emptyPlan();
  const videos = videoCutIds(model);
  const d = draftOf(model);
  const picked = new Set(ids);
  const shots = d.tracks.flatMap((track) => track.clips.filter((c) => picked.has(c.id)))
    .sort((a, b) => a.startMs - b.startMs);
  const frame = Math.floor(frameMs(1));
  for (let i = 1; i < shots.length; i++) {
    const prev = shots[i - 1]!, next = shots[i]!;
    if (!videos.has(prev.id) || !videos.has(next.id) || prev.curve || prev.speed !== 1) continue;
    if (shots[i - 2]?.startMs === prev.startMs || shots[i + 1]?.startMs === next.startMs) continue;
    const overlap = prev.endMs - next.startMs;
    if (overlap <= 0 || overlap >= frame || next.startMs - prev.startMs < frame || next.endMs <= prev.endMs) continue;
    setEnd(prev, next.startMs);
  }
  return planOf(d);
}

/* ── delete ── */

/**
 * Delete clips. Without `ripple` they leave a gap (a lift), but on the main track with the magnet, which closes up;
 * with it the time they took closes on each of their tracks (a ripple delete). With linkage the titles and overlays
 * riding on a deleted main-track clip go with it (a sound stays where it is: a voice or music is never lost to a cut),
 * and what rides on the clips after it moves with them. A shot that came in over a deleted one by a dissolve stays,
 * whole (partShots). Clips on locked tracks stay.
 */
export function planRemove(model: EditModel, ids: readonly string[], opts: { ripple: boolean } & Partial<Switches>): EditPlan {
  const { d, film, hand } = draftShots(model, ids);
  const main = mainTrackOf(model);
  const deleted = new Set(hand);
  const rides = ridersOf(film, opts.linkage, main, deleted);
  /* the pictures riding on a deleted main-track clip go with it (they move and are deleted with the main track) */
  for (const [id, ride] of [...rides]) {
    if (!deleted.has(ride.host) || trackAt(d, d.before.get(id)!.track)?.role === 'audio') continue;
    rides.delete(id);
    deleted.add(id);
  }
  const spans = new Map<number, { startMs: number; endMs: number }[]>();
  for (const t of d.tracks) {
    if (t.locked) continue;
    const gone = t.clips.filter((c) => deleted.has(c.id));
    if (!gone.length) continue;
    t.clips = t.clips.filter((c) => !deleted.has(c.id));
    if (!opts.ripple && !(opts.magnet && t.index === main)) continue;
    spans.set(t.index, gone.map((c) => ({
      startMs: c.startMs,
      endMs: Math.min(c.endMs, ...t.clips.filter((s) => s.startMs > c.startMs + TOUCH_MS).map((s) => s.startMs)),
    })));
  }
  if (spans.size) closeSpans(d, spans);
  partShots(d, rides, (track) => spans.has(track));
  carry(d, rides);
  return planOf(d);
}

/* ── insert and overwrite: room for clips coming in ── */

export type EditMode = 'insert' | 'overwrite';

/**
 * Where an insert goes on a track: over a clip, before it when over its first half and
 * after it over the second; in a gap, where it was put (`atMs`, kept inside the gap); past the last clip, right after
 * it (so a first clip on an empty track starts at 0). `pointerMs` is where the hand is.
 */
export function insertPointOn(model: EditModel, track: number, pointerMs: number, atMs: number, skip?: ReadonlySet<string>): number {
  const clips = (model.find((t) => t.index === track)?.clips ?? []).filter((c) => !skip?.has(c.id));
  const over = clips.find((c) => pointerMs >= c.startMs && pointerMs < c.endMs);
  if (over) return pointerMs < (over.startMs + over.endMs) / 2 ? over.startMs : over.endMs;
  const lastEnd = Math.max(0, ...clips.map((c) => c.endMs));
  if (pointerMs >= lastEnd) return lastEnd;
  const gapStart = Math.max(0, ...clips.filter((c) => c.endMs <= pointerMs).map((c) => c.endMs));
  const gapEnd = Math.min(...clips.filter((c) => c.startMs > pointerMs).map((c) => c.startMs));
  return Math.min(Math.max(atMs, gapStart), gapEnd);
}

/**
 * Room for clips coming in, `durMs` long from `atMs`, on these tracks: an insert pushes what starts there on, on them
 * (a clip on them that `atMs` falls inside is cut there first, and its rest goes on with them; with linkage, what
 * rides on the main track goes along); an overwrite takes that time off them. The clips themselves are the caller's
 * (insert ops after these).
 */
export function planRoom(
  model: EditModel,
  spans: readonly { track: number; startMs: number; endMs: number }[],
  opts: { mode: EditMode } & Partial<Switches>,
): EditPlan {
  const { d, film } = draftShots(model, []);
  if (spans.some((s) => trackAt(d, s.track)?.locked)) return emptyPlan();
  d.taken.push(...spans);
  const rides = ridersOf(film, opts.linkage, mainTrackOf(model));
  if (opts.mode === 'overwrite') {
    const dests = spans.map((s) => s.track);
    for (const s of spans) clearLinked(d, dests, s.startMs, s.endMs);
    for (const s of spans) {
      const track = trackAt(d, s.track);
      if (track) clearRange(d, track, s.startMs, s.endMs);
    }
    carry(d, rides);
    return planOf(d);
  }
  if (!spans.length) return planOf(d);
  const at = Math.min(...spans.map((s) => s.startMs));
  const durMs = Math.max(...spans.map((s) => s.endMs)) - at;
  const dests = [...new Set(spans.map((s) => s.track))];
  for (const index of dests) {
    const track = trackAt(d, index)!;
    if (!track) continue;
    for (const c of [...track.clips]) cutAt(d, track, c, at);
  }
  const f = follow(d, dests);
  rippleAt(d, at, durMs, f.tracks, undefined, f.bound);
  partShots(d, rides, (track) => dests.includes(track));
  carry(d, rides);
  return planOf(d);
}

/* ── moving clips ── */

/** How moved clips go down: `place` never touches what is there (a taken spot opens a track); see planMove. */
export type MoveMode = EditMode | 'place';

export interface MoveSpec extends Partial<Switches> {
  /** The clips in hand, the one grabbed first. */
  ids: readonly string[];
  /** How far they move in time (where they land, after snapping). */
  deltaMs: number;
  /** Where the hand is (film ms, before the move): an insert goes before or after the clip under it. */
  pointerMs: number;
  /** The exact cut pointed at by a clip-edge drop. */
  insertAtMs?: number;
  /** A clip replaced by the one in hand, on its own track. */
  replaceId?: string;
  /** Clips going to another track (an index), or to a new one (`{ insert }`). The rest stay on theirs. */
  to?: ReadonlyMap<string, TrackDest>;
  mode: MoveMode;
}

/**
 * Clips moved. Place: they land where they were let go; on a track where that time is taken they go instead to a new
 * track opened beside it (newTrackSide), so nothing there is cut or moved. Overwrite: they land where they were let go
 * and take that time off the tracks they land on. Insert (⌥): they are lifted out (the time they took closes on their
 * tracks) and go in at the insert point of the track the grabbed one lands on, pushing what comes after on.
 *
 * With the magnet, the main track stays closed up: the time clips leave on it closes, and clips the
 * grabbed one takes onto it go in end to end at the insert point there (a move along it reorders). With linkage what
 * rides on main-track clips stays on their footage (carry). A new track takes clips as they are. Null when a track it
 * would change is locked.
 */
export function planMove(model: EditModel, spec: MoveSpec): (EditPlan & { landMs: number }) | null {
  const { d, film, hand: picked } = draftShots(model, spec.ids, spec.replaceId);
  const ids = picked.filter((id) => d.before.has(id));
  const lead = ids[0];
  if (!lead) return null;
  const hand = new Set(ids);
  const replacing = spec.replaceId != null ? d.before.get(spec.replaceId) : undefined;
  const destOf = (id: string): TrackDest => spec.to?.get(id) ?? d.before.get(id)!.track;
  for (const id of ids) {
    const dest = destOf(id);
    if (trackAt(d, d.before.get(id)!.track)?.locked) return null;
    if (typeof dest === 'number' && (!trackAt(d, dest) || trackAt(d, dest)!.locked)) return null;
    /* a cue onto a caption track, and nothing else: never to a new track */
    const cue = Boolean(d.before.get(id)!.clip.cue);
    if (typeof dest === 'number' ? Boolean(trackAt(d, dest)!.captions) !== cue : cue) return null;
  }
  if (spec.replaceId != null && (!replacing || ids.length !== 1 || hand.has(spec.replaceId)
    || replacing.clip.cue || replacing.track !== destOf(lead))) return null;
  const main = mainTrackOf(model);
  /* A horizontal selection across tracks is one translation: repacking its main-track clips would reset the
     whole selection's landing (including captions), or change the distance between it and the captions. */
  const translatingGroup = spec.mode === 'place'
    && new Set(ids.map(id => d.before.get(id)!.track)).size > 1
    && ids.every(id => destOf(id) === d.before.get(id)!.track);
  const magnet = !translatingGroup && Boolean(spec.magnet) && magnetOn(model, main, true);
  const rides = ridersOf(film, spec.linkage, main, hand);
  /* take them off their tracks */
  const lifted = new Map<string, EditClip>();
  const spans = new Map<number, { startMs: number; endMs: number }[]>();
  for (const t of d.tracks) {
    const removed = [];
    for (const c of t.clips) {
      if (!hand.has(c.id)) continue;
      lifted.set(c.id, c);
      removed.push({ startMs: c.startMs, endMs: c.endMs });
    }
    if (!removed.length) continue;
    spans.set(t.index, removed);
    t.clips = t.clips.filter((c) => !hand.has(c.id));
  }
  const leadWas = d.before.get(lead)!.clip;
  const leadDest = destOf(lead);
  let landMs = Math.max(0, leadWas.startMs + spec.deltaMs);
  /* the group keeps its shape; none goes before 0 */
  const offset = (c: EditClip) => c.startMs - leadWas.startMs;
  const minOffset = Math.min(...[...lifted.values()].map(offset));
  landMs = Math.max(landMs, -minOffset);

  /* the time they leave closes: with ⌥ on every track they left, with the magnet on the main track */
  const closing = spec.mode === 'insert' && spec.insertAtMs == null ? spans
    : magnet && spans.has(main!) ? new Map([[main!, spans.get(main!)!]]) : null;
  const shifts = closing ? closeSpans(d, closing) : [];
  /* they go in between, what follows moving on: with ⌥, or onto the main track with the magnet */
  const insertOn = !replacing && typeof leadDest === 'number' && (spec.mode === 'insert' || (magnet && leadDest === main)) ? leadDest : null;
  /* onto the main track with the magnet, the clips going there go in end to end (it stays closed up) */
  const packed = insertOn != null && magnet && insertOn === main
    ? [...lifted.values()].filter((c) => destOf(c.id) === main).sort((a, b) => a.startMs - b.startMs)
    : [];
  const startOf = new Map<string, number>();
  const inserted = new Set<string>();
  if (insertOn != null) {
    /* the insert point, worked out on the track as it was (where the hand is), then carried through the lift */
    const point = spec.insertAtMs ?? insertPointOn(film, insertOn, spec.pointerMs, landMs + minOffset, hand);
    const at = Math.max(0, mapThrough(point, insertOn, shifts));
    if (packed.length) {
      let t = at;
      for (const c of packed) {
        startOf.set(c.id, t);
        inserted.add(c.id);
        t += lenOf(c);
      }
      landMs = startOf.get(lead)!;
    } else {
      landMs = Math.max(-minOffset, at - minOffset);
      for (const [id] of lifted) if (typeof destOf(id) === 'number') inserted.add(id);
    }
    const going = [...lifted.values()].filter((c) => inserted.has(c.id));
    const startsIn = going.map((c) => startOf.get(c.id) ?? landMs + offset(c));
    const roomAt = Math.min(...startsIn);
    const durMs = Math.max(...going.map((c, i) => startsIn[i]! + lenOf(c))) - roomAt;
    const dests = packed.length ? [main!] : [...new Set(going.map((c) => destOf(c.id) as number))];
    for (const index of dests) {
      const track = trackAt(d, index);
      if (track) for (const c of [...track.clips]) cutAt(d, track, c, roomAt);
    }
    const f = follow(d, dests);
    rippleAt(d, roomAt, durMs, f.tracks, undefined, f.bound);
  }
  if (replacing) {
    const track = trackAt(d, replacing.track)!;
    const target = track.clips.find((c) => c.id === spec.replaceId)!;
    landMs = target.startMs;
    track.clips = track.clips.filter((c) => c !== target);
    const diff = lenOf(leadWas) - lenOf(target);
    if (diff > 0 || (diff < 0 && magnet && track.index === main)) {
      rippleAt(d, target.endMs, diff, [track.index], undefined, [track.index]);
    }
    inserted.add(lead);
  }

  /* put them down */
  for (const c of lifted.values()) {
    const startMs = startOf.get(c.id) ?? landMs + offset(c);
    c.endMs = startMs + lenOf(c);
    c.startMs = startMs;
  }
  /* placing: a track where any of them would overlap a clip left there takes none of them; a new track beside it takes
     them all (they never overlap each other there: the group keeps its shape, one track per track) */
  const taken = new Set<number>();
  if (spec.mode === 'place') {
    for (const [id, c] of lifted) {
      const dest = destOf(id);
      if (typeof dest !== 'number' || taken.has(dest) || inserted.has(id) || c.cue) continue;
      if ((trackAt(d, dest)?.clips ?? []).some((x) => overlap(x, c))) taken.add(dest);
    }
  }
  for (const [id, c] of lifted) {
    const dest = destOf(id);
    if (typeof dest === 'number' && taken.has(dest)) {
      const side = newTrackSide(dest, trackAt(d, dest)?.role);
      d.opened.set(id, side);
      openTrack(d, side, `beside-${dest}`).clips.push(c);
      continue;
    }
    if (typeof dest === 'object') {
      /* a new track for each track the clips came from: a group keeps its rows */
      d.opened.set(id, dest.insert);
      openTrack(d, dest.insert, `from-${d.before.get(id)!.track}`).clips.push(c);
      continue;
    }
    const track = trackAt(d, dest)!;
    if (spec.mode === 'overwrite' && !inserted.has(id)) {
      clearLinked(d, [dest], c.startMs, c.endMs, hand);
      clearRange(d, track, c.startMs, c.endMs, hand);
    }
    track.clips.push(c);
  }
  const shots = d.heads.size > 0;
  if (shots) {
    const put = new Map([...lifted.values()].map((c) => [c, c.startMs]));
    partShots(d, rides, (track) => spec.mode === 'insert' || (magnet && track === main));
    /* one that made room took the clips linked to it on its track along: those on other tracks go as far */
    for (const [c, startMs] of put) {
      const by = c.link ? Math.max(0, ...[...put].filter(([x]) => x.link === c.link).map(([x, was]) => x.startMs - was)) : 0;
      const home = find(d, c.id)?.track;
      const to = { startMs: startMs + by, endMs: startMs + by + lenOf(c) };
      if (by && c.startMs === startMs && home && !home.clips.some((x) => x !== c && !rides.has(x.id) && overlap(x, to))) shiftClip(c, by);
    }
  }
  carry(d, rides);
  const plan = planOf(d);
  return { ...plan, landMs: shots ? find(d, lead)?.clip.startMs ?? landMs : landMs };
}

/* ── trims ── */

/** One clip's part in a trim: which edge moves (`start` takes the in point along), or the whole clip, or its content. */
export type EdgeKind = 'start' | 'end' | 'shift' | 'slip';
export interface EdgeMove { id: string; kind: EdgeKind }

/**
 * How far an edge can go, both ways: not past its source, not shorter than the shortest clip, not into a neighbor
 * on its track that is not moving along (one that is, the other side of a roll, is not a fence). `shot`: the clip with
 * what a dissolve's head has of it (shotOf).
 */
function rangeOf(track: EditTrack, c: EditClip, kind: EdgeKind, moving: ReadonlySet<string>, shot: EditClip): [number, number] {
  let lo = -Infinity;
  let hi = Infinity;
  const others = track.clips.filter((x) => x !== c);
  const prev = others.filter((x) => x.endMs <= c.startMs + TOUCH_MS).sort((a, b) => b.endMs - a.endMs)[0];
  const next = others.filter((x) => x.startMs >= c.endMs - TOUCH_MS).sort((a, b) => a.startMs - b.startMs)[0];
  const fenceStart = prev && !moving.has(`${prev.id}:end`) ? prev.endMs - c.startMs : -c.startMs;
  const fenceEnd = next && !moving.has(`${next.id}:start`) ? next.startMs - c.endMs : Infinity;
  if (kind === 'start') {
    lo = Math.max(c.startMs - shot.startMs - headRoomOf(c), fenceStart);
    hi = Math.max(0, lenOf(c) - MIN_BLOCK_MS);
  } else if (kind === 'end') {
    lo = -Math.max(0, lenOf(c) - MIN_BLOCK_MS);
    hi = Math.min(tailRoomOf(c), fenceEnd);
  } else if (kind === 'shift') {
    lo = fenceStart;
    hi = fenceEnd;
  } else {
    /* the content moves with the hand: dragged right, earlier playback frames come into the clip */
    if (c.still) return [0, 0];
    const [before, past] = [shot.inMs / c.speed, Math.max(0, c.sourceMs - srcEndOf(shot)) / c.speed];
    [lo, hi] = c.reverse ? [-before, past] : [-past, before];
  }
  return [Math.min(lo, 0), Math.max(hi, 0)];
}

function applyEdge(c: EditClip, kind: EdgeKind, ms: number): void {
  if (kind === 'start') setStart(c, c.startMs + ms);
  else if (kind === 'end') setEnd(c, c.endMs + ms);
  else if (kind === 'shift') shiftClip(c, ms);
  else slip(c, (c.reverse ? ms : -ms) * c.speed);
}

/** A clip's content moved `ms` along its file: a speed curve goes with its place in the clip, not with the content. */
function slip(c: EditClip, ms: number): void {
  const inMs = Math.max(0, c.inMs + ms);
  if (c.curve) c.curve = curveSlid(c.curve, inMs - c.inMs);
  c.inMs = inMs;
}

/**
 * Edges moved together by one amount, kept to what every one of them allows: a trim (one edge, and the same edge of
 * linked clips), a slip (the content of clips, the inspector's source bar), a shift (clips moved into free time).
 * Moves on locked tracks are left out. With linkage what rides on a main-track clip stays on its footage (a slip moves
 * it, a trim does not).
 */
export function planEdges(model: EditModel, moves: readonly EdgeMove[], deltaMs: number, sw: Switches = NO_SWITCHES): EditPlan & { deltaMs: number } {
  const { d, film, hand } = draftShots(model, moves.map((m) => m.id));
  const rides = ridersOf(film, sw.linkage, mainTrackOf(model), new Set(hand));
  const lifted = new Set([...d.heads.values()].map((h) => h.clip.id));
  const live = moves
    .filter((m) => !lifted.has(m.id))
    .map((m) => ({ m, at: find(d, m.id) }))
    .filter((x): x is { m: EdgeMove; at: { track: EditTrack; clip: EditClip } } => Boolean(x.at && !x.at.track.locked));
  const moving = new Set(live.flatMap(({ m }) => (m.kind === 'shift' ? [`${m.id}:start`, `${m.id}:end`] : [`${m.id}:${m.kind}`])));
  let lo = -Infinity;
  let hi = Infinity;
  for (const { m, at } of live) {
    const [a, b] = rangeOf(at.track, at.clip, m.kind, moving, shotOf(d, at.clip));
    lo = Math.max(lo, a);
    hi = Math.min(hi, b);
  }
  /* `+ 0`: no -0 from a fence at 0 */
  const amount = (live.length ? Math.min(Math.max(deltaMs, Math.min(lo, 0)), Math.max(hi, 0)) : 0) + 0;
  if (amount) for (const { m, at } of live) applyEdge(at.clip, m.kind, amount);
  carry(d, rides);
  return { ...planOf(d), deltaMs: amount };
}

/**
 * A ripple trim: one edge of these clips (the first is the one in hand, the rest linked to it) moves by `deltaMs` and
 * what comes after follows on their tracks (with linkage, what rides on the main track along). The start edge trims
 * the head and keeps the clip where it starts: it is the clip that gets shorter, and what follows moves
 * back. Shortening stops where the clips' own tracks have no room.
 *
 * A cue is not footage but when its words show: it is trimmed on its own edge, and the cues after it stay where they
 * are (moving them would take them off their speech).
 */
export function planRippleTrim(
  model: EditModel,
  ids: readonly string[],
  edge: 'start' | 'end',
  deltaMs: number,
  sw: Switches = NO_SWITCHES,
): EditPlan & { deltaMs: number } {
  const { d, film, hand } = draftShots(model, ids);
  const rides = ridersOf(film, sw.linkage, mainTrackOf(model), new Set(hand));
  const parts = hand.map((id) => find(d, id)).filter((x): x is { track: EditTrack; clip: EditClip } => Boolean(x && !x.track.locked));
  const main = parts[0];
  if (!main) return { ...emptyPlan(), deltaMs: 0 };
  /*
   * A cue's start and end are when its words show, not footage to pull: trimming one edge moves that edge
   * alone. Rippling the cues after it would move them off their speech, and rippling this one would take
   * its other edge instead (a head trim that shortens the tail, which is what a person sees as deleting
   * the end they did not ask for).
   */
  if (parts.every(({ clip }) => clip.cue)) {
    return planEdges(model, parts.map(({ clip }) => ({ id: clip.id, kind: edge })), deltaMs, sw);
  }
  /* how much longer each gets (a head pulled left lengthens too) */
  let grow = edge === 'end' ? deltaMs : -deltaMs;
  for (const { clip } of parts) {
    grow = Math.max(grow, -Math.max(0, lenOf(clip) - MIN_BLOCK_MS));
    grow = Math.min(grow, edge === 'end' ? tailRoomOf(clip) : headRoomOf(clip) - (d.heads.get(clip.id)?.lap ?? 0));
  }
  const point = main.clip.endMs;
  const { tracks, bound } = follow(d, parts.map((p) => p.track.index));
  const skip = new Set(parts.map((p) => p.clip.id));
  if (grow < 0) {
    const room = Math.min(...bound.map((i) => roomBefore(trackAt(d, i)!, point, skip)));
    grow = Math.max(grow, -room);
  }
  if (!grow) return { ...planOf(d), deltaMs: 0 };
  for (const { clip } of parts) {
    if (edge === 'start') {
      setStart(clip, clip.startMs - grow);
      shiftClip(clip, grow);
    } else setEnd(clip, clip.endMs + grow);
  }
  rippleAt(d, point, grow, tracks, skip, bound);
  carry(d, rides);
  return { ...planOf(d), deltaMs: edge === 'end' ? grow : -grow };
}

/**
 * Ripple trim to the playhead (Q and W): `start` takes off the head up to `atMs`, `end` the tail from it, and what
 * comes after closes up. Null when `atMs` is not inside the first clip.
 */
export function planRippleTrimTo(model: EditModel, ids: readonly string[], edge: 'start' | 'end', atMs: number, sw: Switches = NO_SWITCHES): EditPlan | null {
  const { film, hand } = draftShots(model, ids);
  const lead = film.flatMap((t) => t.clips).find((c) => c.id === hand[0]);
  if (!lead || !(atMs > lead.startMs + TOUCH_MS && atMs < lead.endMs - TOUCH_MS)) return null;
  const plan = planRippleTrim(model, ids, edge, edge === 'start' ? atMs - lead.startMs : atMs - lead.endMs, sw);
  return plan.ops.length ? plan : null;
}

/* ── speed ── */

/** Whether a clip plays at a speed: one with a time of its own (a video, a sound, a page), not a picture or a cue. */
export const takesSpeed = (c: EditClip): boolean => !c.still || Boolean(c.paced);

/**
 * A new speed for clips (the first and those linked to it): each keeps its part of the source, so its length on the
 * film changes. With `ripple` what comes after on their tracks follows; without, a clip that would run into the next
 * one cannot get that slow: `slowest` says how slow it can go, and nothing changes. With linkage what rides on a
 * main-track clip stays on its footage.
 *
 * `edge` is the edge that moves (the timeline's speed handles): the end, or, without `ripple`, the start, each clip
 * keeping its end, and then the clip before it is the limit. Rippling, the start stays: what follows moves instead.
 *
 * `curve`: the first clip's speed changes along these points, `speed` their average over its part; the footage linked
 * to it gets the same bend at the same moments of the film (a page linked to it, one speed). Null: one speed for them
 * all, `speed`. Without it a clip that has a curve keeps it, brought to the new average.
 */
export function planSpeed(
  model: EditModel,
  ids: readonly string[],
  speed: number,
  opts: { ripple: boolean; edge?: 'start' | 'end'; curve?: SpeedCurve | null } & Partial<Switches>,
): EditPlan & { slowest?: number } {
  const { d, film, hand } = draftShots(model, ids);
  const rides = ridersOf(film, opts.linkage, mainTrackOf(model), new Set(hand));
  const parts = hand.map((id) => find(d, id)).filter((x): x is { track: EditTrack; clip: EditClip } => Boolean(x && !x.track.locked && takesSpeed(x.clip)));
  const main = parts[0];
  if (!main || !(speed > 0)) return emptyPlan();
  const was = { startMs: main.clip.startMs, inMs: main.clip.inMs };
  const curves = new Map(parts.map(({ clip }) => {
    if (opts.curve === undefined) return [clip, clip.curve];
    if (!opts.curve || clip.page || clip.still) return [clip, undefined];
    /* where its file is at the film moment the first clip starts, against where that one's is */
    const byMs = clip.inMs - was.inMs - (clip.startMs - was.startMs) * clip.speed;
    return [clip, clip === main.clip ? opts.curve : curveSlid(opts.curve, byMs)];
  }));
  /* linked footage that plays another part than the first clip, or a shot with more of it under its dissolve, has an
     average of its own along the same curve */
  const speeds = new Map(parts.map(({ clip }) => {
    const shot = shotOf(d, clip), curve = curves.get(clip);
    if (opts.curve && curve && (clip !== main.clip || shot !== clip)) return [clip, curveAverage(curve, shot.inMs / 1000, partEndMs(shot) / 1000)];
    return [clip, curve && shot.speed !== clip.speed ? (shot.speed * speed) / clip.speed : speed];
  }));
  if (!opts.ripple) {
    const head = opts.edge === 'start';
    const slowest = slowestOf(d, parts, head, (c) => speed / speeds.get(c)!);
    if (speed < slowest - 1e-9) return { ...emptyPlan(), slowest: Math.ceil(slowest * 100) / 100 };
    for (const { clip } of parts) {
      const by = setPace(d, clip, speeds.get(clip)!, curves.get(clip));
      if (head) shiftClip(clip, -by);
    }
    carry(d, rides);
    return planOf(d);
  }
  const point = main.clip.endMs;
  const { tracks, bound } = follow(d, parts.map((p) => p.track.index));
  const skip = new Set(parts.map((p) => p.clip.id));
  let by = 0;
  for (const { clip } of parts) {
    const longer = setPace(d, clip, speeds.get(clip)!, curves.get(clip));
    if (clip === main.clip) by = longer;
  }
  rippleAt(d, point, by, tracks, skip, bound);
  carry(d, rides);
  return planOf(d);
}

/**
 * How slow clips can get without a ripple: each grows only into the free time after it (its head: before it, back to
 * the film's start). `asked`: for a shot with a dissolve, the speed asked for against the one all of the shot gets.
 */
function slowestOf(d: Draft, parts: readonly { track: EditTrack; clip: EditClip }[], head: boolean, asked?: (c: EditClip) => number): number {
  let slowest = 0;
  for (const { track, clip } of parts) {
    let free: number;
    if (head) {
      const prev = track.clips.filter((x) => x !== clip && x.endMs <= clip.startMs + TOUCH_MS);
      free = Math.max(0, clip.startMs - Math.max(0, ...prev.map((x) => x.endMs)));
    } else {
      const next = track.clips.filter((x) => x !== clip && x.startMs >= clip.endMs - TOUCH_MS);
      if (!next.length) continue;
      free = Math.max(0, Math.min(...next.map((x) => x.startMs)) - clip.endMs);
    }
    const shot = shotOf(d, clip);
    const needed = (lenOf(shot) * shot.speed) / (lenOf(shot) + free);
    slowest = Math.max(slowest, shot === clip ? needed : needed * (asked?.(clip) ?? clip.speed / shot.speed));
  }
  return slowest;
}

/**
 * The slowest speed planSpeed takes without a ripple for clips (the first and those linked to it, set together): on
 * the hundredth, up; 0 when none of them has a clip after it. What the inspector's slider shades as out of reach.
 */
export function slowestSpeed(model: EditModel, ids: readonly string[]): number {
  const { d, hand } = draftShots(model, ids);
  const parts = hand.flatMap((id) => d.tracks.flatMap((track) => {
    const clip = track.clips.find((c) => c.id === id);
    return clip && !track.locked && takesSpeed(clip) ? [{ track, clip }] : [];
  }));
  return Math.ceil(slowestOf(d, parts, false) * 100) / 100;
}

/* ── where a sound taken off a video goes ── */

/**
 * The track for a video's sound taken apart from it: the first sound track with room for it over `range` (below the
 * video first), else a new one opened under the last sound track (or at the bottom).
 */
export function soundTrackFor(model: EditModel, range: { startMs: number; endMs: number }, fromTrack: number): TrackDest {
  const free = (t: EditTrack) => t.role === 'audio' && !t.locked
    && !t.clips.some((c) => c.startMs < range.endMs - TOUCH_MS && c.endMs > range.startMs + TOUCH_MS);
  const below = model.filter((t) => t.index > fromTrack).find(free) ?? model.find(free);
  if (below) return below.index;
  const sounds = model.filter((t) => t.role === 'audio');
  const last = Math.max(-1, ...model.map((t) => t.index));
  return { insert: sounds.length ? Math.max(...sounds.map((t) => t.index)) + 1 : last + 1 };
}

/**
 * Videos' sounds taken apart from their pictures in one edit: each video silent and linked (`data-link`) to its own
 * sound, the same file's sound alone at the same seconds and speed, on a sound track with room for it. The sounds
 * placed earlier in the edit count, so two that overlap don't land on one track, and a track opened for one is there
 * for the next. Videos not in `model` are left as they are. `more`: the file's other sounds a video has no clip of yet
 * (their numbers, film.html's #track=), taken off with it (planAddStreams).
 */
export function planDetachAudio(model: EditModel, videos: readonly Clip[], more: (video: Clip) => readonly number[] = () => []): Op[] {
  return planSounds(model, videos, (video) => [1, ...more(video)], true);
}

/**
 * A video file's other sounds (a recording with the microphone and the computer's sound apart: the video's own is the
 * file's first) each put in as a clip of its own, in one edit: the same file's sound `#track=<n>` at the video's
 * seconds and speed, on a sound track with room for it, linked to the video (`data-link`) so they move, trim, split
 * and delete together. `streams`: which of its sounds each video has no clip of (lib/clip-streams missingStreams);
 * none, it is left as it is.
 */
export function planAddStreams(model: EditModel, videos: readonly Clip[], streams: (video: Clip) => readonly number[]): Op[] {
  return planSounds(model, videos, streams, false);
}

/** Sounds of videos' files put in under them, linked to them (`silence`: the videos silent from then on). */
function planSounds(model: EditModel, videos: readonly Clip[], streamsOf: (video: Clip) => readonly number[], silence: boolean): Op[] {
  let tracks: EditTrack[] = model.map((t) => ({ ...t, clips: [...t.clips] }));
  const links = new Set<string>();
  const edits: PropEdit[] = [];
  const inserts: Op[] = [];
  for (const video of videos) {
    const streams = streamsOf(video);
    const from = tracks.find((t) => t.clips.some((c) => c.id === video.id));
    const placed = from?.clips.find((c) => c.id === video.id);
    if (!from || !placed || !streams.length) continue;
    const link = video.attrs?.['data-link'] ?? freshLink(model, video.id, links);
    links.add(link);
    if (silence) edits.push({ clip: video.id, prop: 'volume', value: 0 });
    edits.push({ clip: video.id, prop: 'link', value: link });
    const settings = clipAudio(video);
    for (const stream of streams) {
      const track = soundTrackFor(tracks, placed, from.index);
      const volume = stream === 1 ? clipVolumeKeys(video) : null;
      const audio = stream === 1 ? settings : settings?.preservesPitch === false ? { preservesPitch: false } : null;
      const voiceClean = stream === 1 ? clipMix(video).chain?.[0]?.amount : undefined;
      const audioRepair = stream === 1 ? audioRepairOf(video) : null;
      const fade = stream === 1 ? clipFade(video) : null;
      const attrs: Record<string, string> = { 'data-link': link };
      if (stream === 1 && video.attrs?.['data-sound-role']) attrs['data-sound-role'] = video.attrs['data-sound-role'];
      inserts.push({
        op: 'insert',
        clip: {
          src: video.src,
          sound: true,
          ...(stream > 1 ? { stream } : {}),
          ...(video.at != null ? { at: video.at } : {}),
          ...(video.time ? { time: video.time } : {}),
          ...(video.speed != null ? { speed: video.speed } : {}),
          ...(video.speedCurve ? { speedCurve: video.speedCurve } : {}),
          ...(video.reverse ? { reverse: true } : {}),
          /* the video's own sound keeps its level, its volume over its time and how it is changed; another of its file's
             is heard at its own, its pitch gone with the speed where the video's is */
          ...(stream <= 1 && video.volume != null && video.volume !== 0 ? { volume: video.volume } : {}),
          ...(volume || audio || voiceClean || audioRepair || fade ? { overrides: [{
            ...(volume ? { volume } : {}), ...(audio ? { audio } : {}), ...(voiceClean ? { voiceClean } : {}),
            ...(audioRepair ? { audioRepair } : {}), ...(fade ? { fade } : {}),
          }] } : {}),
          attrs,
        },
        track,
      });
      /* the sound as the next one sees it: on its track, or on a track opened for it (those after it one further down) */
      const sound: EditClip = { ...placed, id: `${video.id}~sound${stream > 1 ? stream : ''}`, link, stream };
      if (typeof track === 'number') tracks.find((t) => t.index === track)!.clips.push(sound);
      else {
        tracks = tracks.map((t) => (t.index >= track.insert ? { ...t, index: t.index + 1 } : t));
        tracks.push({ index: track.insert, role: 'audio', clips: [sound] });
        tracks.sort((a, b) => a.index - b.index);
      }
    }
  }
  return edits.length ? [{ op: 'props', edits }, ...inserts] : [];
}

/**
 * A project file dropped on the timeline: which kind of clip it becomes and where it lands.
 *
 * A web page becomes an mg clip, a video or a still a video clip, a sound an audio clip — voice, sfx or music is read
 * from its path. A track has no kind (SPEC): any of them goes on any track. Documents cannot go on the timeline.
 *
 * There is one landing rule (assetDropSpot) and both the preview and the drop ask it, so a file lands where its
 * preview was drawn. Its first rule: never stack on a clip on the same track — stacked clips spread into two rows that
 * share a badge and look broken. With an edit mode asked for (⌥: an overwrite), a file dropped onto a track goes onto it
 * whatever is there: an insert pushes it on, an overwrite cuts it out (lib/timeline-edit planRoom), and only the empty
 * space above or below the tracks opens a new one. Without one, a taken spot opens a new track, shown by a line.
 */
import { filmAudioRoleOf, filmSrcIsPage, filmSrcIsStill, filmSrcKind, type FilmBox } from './film.ts';

import type { ResourceDragItem } from 'openfilm/studio';
import { exactRate, frameMs, timecodeFps } from './timecode.ts';
import { trackByLane } from './timeline-clipboard.ts';
import {
  MIN_BLOCK_MS,
  newTrackSide,
  rangeOverlaps,
  type DropBand,
} from './timeline-drag.ts';
import type { EditMode } from './timeline-edit.ts';
import { renumberTracks, type TimelineBlockKind, type TimelineTrack } from './timeline-layout.ts';

export type AssetClipKind = 'mg' | 'video' | 'audio';

export function assetClipKindOf(file: { path: string; kind: string }): AssetClipKind | null {
  /* a web page (`scenes/intro.html`) is an mg clip, its src the page's path; so is a page the pane names one without
     its ending (a bundle of Saved, a folder holding its page) */
  if (filmSrcIsPage(file.path) || file.kind === 'mg') return 'mg';
  if (file.kind === 'video' || file.kind === 'image') return 'video';
  if (file.kind === 'audio') return 'audio';
  return null;
}

/**
 * How long a dropped still, or a web page without a duration, stays: four seconds. The number matters less than
 * having one: neither has a length, a drag cannot ask for one, and
 * film.html needs a length for it (`#t=0,4`). A person can pull the edge right after. (An agent writing film.html
 * gives the fragment itself.)
 */
export const STILL_DROP_MS = 4000;

/** A file with no end of its own: a still, or a page without a duration. Its clip's `time` is its length. */
function isEndless(file: { path: string; kind: string; endless?: boolean }): boolean {
  const kind = assetClipKindOf(file);
  return (kind === 'video' && filmSrcIsStill(file.path)) || (kind === 'mg' && file.endless === true);
}

/** The length a dropped clip is drawn and written with. */
export function dropDurMsOf(file: { path: string; kind: string; durationMs?: number; endless?: boolean; range?: ResourceDragItem['range'] }): number {
  if (file.range && file.range.outMs > file.range.inMs && !isEndless(file)) return file.range.outMs - file.range.inMs;
  if (file.durationMs && file.durationMs > 0) return Math.max(MIN_BLOCK_MS, file.durationMs);
  /* for a still this is the `time` written, so preview, placeholder and film.html share it — or the clip would change
     length once written */
  if (isEndless(file)) return STILL_DROP_MS;
  return Math.max(MIN_BLOCK_MS, 1000);
}

/** The film's canvas, in px. */
export type StageSize = { w: number; h: number };

/**
 * Where a dropped video or still sits: in its own shape, as large as the canvas holds, centered, so one side meets the
 * canvas's edge. Without a box it would be the whole canvas with the picture letterboxed inside
 * it, and the box a person picks would not be the picture. None when its shape is the canvas's, or not known yet.
 */
export function assetFitBox(file: { w?: number | undefined; h?: number | undefined }, stage: StageSize | null | undefined): FilmBox | null {
  if (!stage || !(stage.w > 0 && stage.h > 0) || !(file.w && file.w > 0 && file.h && file.h > 0)) return null;
  const k = Math.min(stage.w / file.w, stage.h / file.h);
  const w = Math.min(stage.w, Math.round(file.w * k));
  const h = Math.min(stage.h, Math.round(file.h * k));
  /* within 2 px of the canvas each way is its shape: the clip fills it as it is */
  if (stage.w - w <= 2 && stage.h - h <= 2) return null;
  return { x: Math.round((stage.w - w) / 2), y: Math.round((stage.h - h) / 2), w, h };
}

/**
 * A dropped page that sets no size of its own, on a canvas of another size: kept at the size it is shown at alone
 * (`size`, 1920 × 1080), scaled whole into the canvas and centered, as a picture is. Left to itself it would be laid
 * out again at the canvas's size, so a 16:9 page would turn 21:9 on a 21:9 canvas. Null on a canvas of its size.
 */
export function assetPageFit(
  file: { reflows?: boolean | undefined; w?: number | undefined; h?: number | undefined },
  stage: StageSize | null | undefined,
): { size: StageSize; box: FilmBox } | null {
  if (!file.reflows || !stage || !(stage.w > 0 && stage.h > 0) || !(file.w && file.w > 0 && file.h && file.h > 0)) return null;
  if (file.w === stage.w && file.h === stage.h) return null;
  const size = { w: file.w, h: file.h };
  return { size, box: assetFitBox(size, stage) ?? { x: 0, y: 0, w: stage.w, h: stage.h } };
}

/**
 * The file as a film.html clip: `src` (its kind is the track it lands on, see assetDropInsert); a still, or a page
 * without a duration, also gets `time`, which is its length, not a trim. A video or still of another shape than the
 * canvas gets a box in its own shape (assetFitBox), a page without a size of its own its size and box (assetPageFit).
 * A video file the pane calls a sound (a song kept as an .mp4: workspace-resources resourceKindOf) is the sound alone,
 * `sound: true`, an <audio> of the file: written as a <video>, it would be a picture that never draws.
 */
export function assetClipElement(
  file: Pick<ResourceDragItem, 'path' | 'kind' | 'endless' | 'reflows' | 'range'> & { w?: number | undefined; h?: number | undefined },
  stage?: StageSize | null,
): Record<string, unknown> | null {
  const kind = assetClipKindOf(file);
  if (!kind) return null;
  const src = file.path;
  const box = kind === 'video' ? assetFitBox(file, stage) : null;
  const page = kind === 'mg' ? assetPageFit(file, stage) : null;
  return {
    src,
    ...(kind === 'audio' && filmSrcKind(src) === 'video' ? { sound: true } : {}),
    ...(isEndless(file) ? { time: [0, STILL_DROP_MS / 1000] } : {}),
    ...(file.range && file.range.outMs > file.range.inMs && !isEndless(file) ? { time: [file.range.inMs / 1000, file.range.outMs / 1000] } : {}),
    ...(box ? { box } : {}),
    ...(page ? { box: page.box, size: page.size } : {}),
  };
}

/** The clip's color and row height: sounds as voice / sfx / music by path. */
export function assetBlockKindOf(file: { path: string; kind: string }): TimelineBlockKind | null {
  const kind = assetClipKindOf(file);
  if (!kind) return null;
  return kind === 'audio' ? filmAudioRoleOf(file.path) : kind;
}

/** Where the pointer is: the row index and its band; out of range is -1 / tracks.length. */
export interface AssetLaneHit {
  lane: number;
  band: DropBand;
}

/**
 * Where a drop lands — the one answer the preview and the drop share.
 *
 * `into`: onto an existing row (the time is free there, or the track is locked: refused, but the slot is still drawn
 * where the user points). `new-track`: a new track at film.html index `docAt`, its insert line drawn at the top of
 * row `laneIndex` (which may be tracks.length: at the very bottom).
 */
export type AssetDropSpot =
  | { action: 'into'; laneIndex: number; lane: string; docIndex: number | null; locked: boolean }
  | { action: 'new-track'; laneIndex: number; docAt: number };

/** The time taken on a film.html track (every row spread from it). */
function occupiedOf(
  tracks: readonly TimelineTrack[],
  docIndex: number | null,
  laneIndex: number,
): { startMs: number; endMs: number }[] {
  const rows = docIndex == null
    ? [tracks[laneIndex]].filter((tr): tr is TimelineTrack => Boolean(tr))
    : tracks.filter((tr) => tr.docIndex === docIndex);
  return rows.flatMap((tr) => tr.blocks.map((b) => ({ startMs: b.startMs, endMs: b.endMs })));
}

/** A new track at film.html index `docAt`: which row its insert line is drawn on top of. */
export function newTrackSpot(tracks: readonly TimelineTrack[], docAt: number): AssetDropSpot {
  const i = tracks.findIndex((tr) => tr.docIndex != null && tr.docIndex >= docAt);
  return { action: 'new-track', laneIndex: i >= 0 ? i : tracks.length, docAt };
}

/** A text of the library (a line of words, a name card, a callout…): it goes on a row of text (TimelineTrack `text`). */
const libraryText = (file: { saved?: string | undefined }) => Boolean(file.saved?.startsWith('openfilm/text/'));

/**
 * A thing of the library laid over the film (a sticker, a text, an effect): never on the main track, where it would
 * cut the film it goes over; on a track above it.
 */
export const libraryOverlay = (file: { saved?: string | undefined }) => /^openfilm\/(stickers|text|effects)\//.test(file.saved ?? '');

/** A track with no film on it: things of the library laid over it only (stickers, text, effects), or nothing yet. */
const overlayOnly = (track: TimelineTrack) => Boolean(track.overlay || track.text) || !track.blocks.length;

/**
 * A sound goes on a sound track (A), a picture (a page, a video, a still) on a picture track (V), as the timeline names
 * them. When a drop has no explicit position for a track of its kind, use a free one nearby (a text only on a
 * row of text), or open one beside the other tracks of its kind.
 */
function ownKindSpot(
  tracks: readonly TimelineTrack[],
  sound: boolean,
  text: boolean,
  range: { startMs: number; endMs: number },
  near: number,
  /** Not on the main track (a thing laid over the film: libraryOverlay). */
  overMain = false,
): AssetDropSpot {
  const own = (tr: TimelineTrack) => tr.docIndex != null && !tr.captions && (tr.role === 'audio') === sound && !(overMain && tr.main && !overlayOnly(tr));
  const free = tracks
    .map((tr, laneIndex) => ({ tr, laneIndex }))
    .filter(({ tr, laneIndex }) => own(tr) && !tr.locked && (!text || tr.text) && !rangeOverlaps(range, occupiedOf(tracks, tr.docIndex ?? null, laneIndex)))
    .sort((a, b) => Math.abs(a.laneIndex - near) - Math.abs(b.laneIndex - near))[0];
  if (free) return { action: 'into', laneIndex: free.laneIndex, lane: free.tr.lane, docIndex: free.tr.docIndex ?? null, locked: false };
  const sounds = tracks.filter((tr) => tr.docIndex != null && tr.role === 'audio').map((tr) => tr.docIndex!);
  const pictures = tracks.filter((tr) => tr.docIndex != null && tr.role !== 'audio' && !tr.captions).map((tr) => tr.docIndex!);
  const docEnd = tracks.reduce((m, tr) => (tr.docIndex != null ? Math.max(m, tr.docIndex + 1) : m), 0);
  if (sound) return newTrackSpot(tracks, sounds.length ? Math.max(...sounds) + 1 : pictures.length ? Math.max(...pictures) + 1 : docEnd);
  return newTrackSpot(tracks, pictures.length ? Math.max(...pictures) : sounds.length ? Math.min(...sounds) : docEnd);
}

export function assetDropSpot(
  file: Pick<ResourceDragItem, 'path' | 'kind' | 'range' | 'durationMs' | 'saved'>,
  tracks: readonly TimelineTrack[],
  hit: AssetLaneHit | null,
  atMs: number,
  /** Onto a track whatever is there (the edit makes room); without, a taken spot opens a new track. */
  edit?: EditMode,
): AssetDropSpot | null {
  if (!assetClipKindOf(file)) return null;
  const durMs = dropDurMsOf(file);
  const startMs = Math.max(0, atMs);
  const range = { startMs, endMs: startMs + durMs };
  const onFilm = tracks.filter((tr) => tr.docIndex != null);
  const sound = assetClipKindOf(file) === 'audio';

  /* pointing at a row: a sound over a picture opens its own track beside that picture */
  if (hit && hit.lane >= 0 && hit.lane < tracks.length) {
    const target = tracks[hit.lane]!;
    if (sound && target.docIndex != null && target.role !== 'audio') {
      return newTrackSpot(tracks, target.docIndex + (hit.band === 'below' ? 1 : 0));
    }
    if (target.docIndex != null && !target.captions && (target.role === 'audio') !== sound) {
      return ownKindSpot(tracks, sound, libraryText(file), range, hit.lane, libraryOverlay(file));
    }
    /* a sticker, text or effect let go on the main track: over it, on a track above (never cutting the film); onto
       it when it holds no film, only things laid over it */
    if (target.main && target.docIndex != null && libraryOverlay(file) && !overlayOnly(target)) return ownKindSpot(tracks, false, libraryText(file), range, hit.lane, true);
    /* its top or bottom edge = a new track above / below (without an edit mode) */
    if (target.docIndex != null && hit.band !== 'body' && !edit) {
      return newTrackSpot(tracks, hit.band === 'above' ? target.docIndex : target.docIndex + 1);
    }
    /* a caption track takes its cues alone: anything dropped on it gets a row of its own, just above it */
    if (target.captions && target.docIndex != null) return newTrackSpot(tracks, target.docIndex);
    /* a text of the library onto a row of another kind: a row of text of its own, just above it */
    if (libraryText(file) && target.docIndex != null && !target.text && !edit) return newTrackSpot(tracks, target.docIndex);
    if (target.locked) {
      return { action: 'into', laneIndex: hit.lane, lane: target.lane, docIndex: target.docIndex ?? null, locked: true };
    }
    if (edit || !rangeOverlaps(range, occupiedOf(tracks, target.docIndex ?? null, hit.lane))) {
      return { action: 'into', laneIndex: hit.lane, lane: target.lane, docIndex: target.docIndex ?? null, locked: false };
    }
    /* the time is taken: no stacking, a new track beside this one (newTrackSide) */
    if (target.docIndex != null) return newTrackSpot(tracks, newTrackSide(target.docIndex, target.role));
    /* a row not on film.html cannot open a track: land on it as it is */
    return { action: 'into', laneIndex: hit.lane, lane: target.lane, docIndex: null, locked: false };
  }

  /* An explicit drop above or below every row opens a track there. A sound placed without that choice uses its kind. */
  if (hit && hit.lane < 0 && onFilm.length) return newTrackSpot(tracks, onFilm[0]!.docIndex!);
  if (sound && onFilm.length && (!hit || hit.band === 'body')) return ownKindSpot(tracks, true, false, range, tracks.length);
  const docEnd = onFilm.reduce((m, tr) => Math.max(m, tr.docIndex! + 1), 0);
  return { action: 'new-track', laneIndex: tracks.length, docAt: docEnd };
}

/** What the drop tells whoever writes it — folded from `assetDropSpot`, so preview and drop agree. */
export interface AssetDropTarget {
  /** Onto an existing row: its lane name. Null for a new track or without an answer. */
  lane: string | null;
  /** A new track: its film.html index. */
  insertTrackAt: number | null;
  /** Onto an existing row: what happens to what is there (an insert pushes it on, an overwrite cuts it out). */
  edit?: EditMode;
}

export function assetDropTargetOf(spot: AssetDropSpot | null, edit?: EditMode): AssetDropTarget {
  if (!spot) return { lane: null, insertTrackAt: null };
  if (spot.action === 'new-track') return { lane: null, insertTrackAt: spot.docAt };
  return { lane: spot.lane, insertTrackAt: null, ...(edit ? { edit } : {}) };
}

export type AssetDropPlan =
  | { element: Record<string, unknown>; kind: AssetClipKind; at: number; track?: number | { insert: number } }
  | { error: 'not-clip' | 'locked' };

/**
 * The insert a drop becomes. Onto an existing track: `track: index`; a new one: `track: { insert: index }`. A locked
 * target is refused — the user pointed at it, and quietly going elsewhere would confuse more than "locked". Without an
 * answer, no track is named and the insert finds one of the kind.
 */
export function assetDropInsert(
  file: Pick<ResourceDragItem, 'path' | 'kind' | 'range' | 'endless' | 'reflows' | 'w' | 'h'>,
  tracks: readonly TimelineTrack[],
  target: AssetDropTarget,
  atMs: number,
  stage?: StageSize | null,
): AssetDropPlan {
  const element = assetClipElement(file, stage);
  if (!element) return { error: 'not-clip' };
  const kind = assetClipKindOf(file)!;
  /* where it was dropped: on the frame grid, or on the edge it snapped to (the timeline decides, see its dropAt) */
  const at = Math.max(0, Math.round(atMs)) / 1000;
  if (target.insertTrackAt != null) return { element, kind, at, track: { insert: target.insertTrackAt } };
  if (!target.lane) return { element, kind, at };
  const track = trackByLane(tracks, target.lane);
  if (!track) return { element, kind, at };
  if (track.locked) return { error: 'locked' };
  if (track.docIndex == null) return { element, kind, at };
  return { element, kind, at, track: track.docIndex };
}

/** One clip of a run of dropped files: what assetDropInsert's plan says, per file, and how long it is. */
export type AssetRunInsert = { element: Record<string, unknown>; at: number; durMs: number; track?: number | { insert: number } };

/**
 * Files dropped from the computer, once imported: one after another from `atMs`, each starting on the frame after the
 * one before it ends, on one track. The landing is assetDropSpot's for the whole run, so none of them stacks on a
 * clip; the first opens a new track when it lands on one, the rest follow it there. Files that cannot be clips (a
 * document) are left out; none left is `not-clip`.
 */
export function assetRunInsert(
  files: readonly Pick<ResourceDragItem, 'path' | 'kind' | 'range' | 'durationMs' | 'endless' | 'reflows' | 'w' | 'h'>[],
  tracks: readonly TimelineTrack[],
  hit: AssetLaneHit | null,
  atMs: number,
  edit?: EditMode,
  stage?: StageSize | null,
  target?: AssetDropTarget,
): { inserts: AssetRunInsert[] } | { error: 'not-clip' | 'locked' } {
  const usable = files.filter((f) => assetClipElement(f));
  if (!usable.length) return { error: 'not-clip' };
  const { spans, durationMs } = runTiming(usable, atMs);
  const whole = { path: usable[0]!.path, kind: usable[0]!.kind, durationMs };
  const first = assetDropInsert(usable[0]!, tracks, target ?? assetDropTargetOf(assetDropSpot(whole, tracks, hit, spans[0]!.startMs, edit)), atMs, stage);
  if ('error' in first) return first;
  /* after the first: the track it went onto (a new one is at the index it was opened at) */
  const then = typeof first.track === 'object' ? first.track.insert : first.track;
  const inserts = usable.map((file, i) => {
    const track = i === 0 ? first.track : then;
    const { startMs, durMs } = spans[i]!;
    return { element: assetClipElement(file, stage)!, at: startMs / 1000, durMs, ...(track != null ? { track } : {}) };
  });
  return { inserts };
}

/**
 * Where a sound dropped on the picture goes: the first sound track free from `atMs` for `durMs`, else a new track
 * below every other (as a lane hit for assetDropSpot / assetRunInsert).
 */
export function soundLaneHit(tracks: readonly TimelineTrack[], atMs: number, durMs: number): AssetLaneHit {
  const range = { startMs: Math.max(0, atMs), endMs: Math.max(0, atMs) + durMs };
  const free = tracks.findIndex((tr, i) => tr.role === 'audio' && tr.docIndex != null && !tr.locked
    && !rangeOverlaps(range, occupiedOf(tracks, tr.docIndex, i)));
  return { lane: free >= 0 ? free : tracks.length, band: 'body' };
}

type RunItem = Pick<ResourceDragItem, 'path' | 'kind' | 'range' | 'durationMs' | 'endless'>;

/** The preview, collision check and actual writes must all use the same millisecond positions. */
function runTiming(files: readonly RunItem[], atMs?: number) {
  const spans: { startMs: number; durMs: number }[] = [];
  const start = Math.max(0, Math.round(atMs ?? 0));
  let end = start;
  let picture = false;
  for (const file of files) {
    const kind = assetClipKindOf(file);
    if (!kind) continue;
    let at = end;
    if (atMs != null && spans.length) {
      at = frameMs(Math.ceil((end * exactRate(timecodeFps())) / 1000 - 1e-6));
      /* The first frame after a shot can be at 1066.667 ms. Writing 1067 leaves that frame blank.
         Start the next picture on the near side of that sample, never inside the preceding shot. */
      if (picture && kind === 'video') at = Math.max(Math.ceil(end), Math.floor(at + 1e-6));
    }
    const durMs = dropDurMsOf(file);
    spans.push({ startMs: Math.round(at), durMs });
    end = at + durMs;
    picture = kind === 'video';
  }
  return { spans, durationMs: atMs == null ? end : Math.round(end) - start };
}

/** Combined length. At a known landing, include the frame alignment between clips used by assetRunInsert. */
export function assetRunMs(files: readonly RunItem[], atMs?: number): number {
  return runTiming(files, atMs).durationMs;
}

/**
 * What a drop will look like, for the preview while dragging; the landing is assetDropSpot's. Onto a row: a
 * see-through slot; a new track: only the line between tracks (a slot on the neighbor would look stacked). `atMs` is
 * already snapped. The length is the file's own, else a placeholder; the real length comes once it is written.
 */
export type AssetDropPreview = {
  kind: AssetClipKind;
  blockKind: TimelineBlockKind;
  title: string;
  startMs: number;
  endMs: number;
  /** The row the slot is on; for a new track, where the line is (may be `tracks.length`). */
  laneIndex: number;
  newTrack: boolean;
  /** A new track's film.html index (the drop uses the same answer); null onto an existing row. */
  docAt: number | null;
  /** The row's lane name; null for a new track. */
  lane: string | null;
  error: 'locked' | null;
  /** What it is drawn as once put in, when not by its kind: a line of words, or a sticker of the library. */
  look?: 'text' | 'sticker';
};

export function assetDropPreview(
  file: Pick<ResourceDragItem, 'path' | 'kind' | 'name' | 'range' | 'durationMs' | 'saved' | 'words'>,
  tracks: readonly TimelineTrack[],
  hit: AssetLaneHit | null,
  atMs: number,
  edit?: EditMode,
  spot = assetDropSpot(file, tracks, hit, atMs, edit),
): AssetDropPreview | null {
  const kind = assetClipKindOf(file);
  const blockKind = assetBlockKindOf(file);
  if (!spot || !kind || !blockKind) return null;
  const durMs = dropDurMsOf(file);
  const startMs = Math.max(0, atMs);
  /* drawn as it will be: a line of words its words, a sticker as a sticker (the timeline's own looks for them) */
  const look = file.words != null ? 'text' as const : file.saved?.startsWith('openfilm/stickers/') ? 'sticker' as const : undefined;
  const base = { kind, blockKind, title: file.words || clipTitleOf(file), startMs, endMs: startMs + durMs, ...(look ? { look } : {}) };
  if (spot.action === 'new-track') {
    return { ...base, laneIndex: spot.laneIndex, newTrack: true, docAt: spot.docAt, lane: null, error: null };
  }
  return {
    ...base,
    laneIndex: spot.laneIndex,
    newTrack: false,
    docAt: null,
    lane: spot.lane,
    error: spot.locked ? 'locked' : null,
  };
}

/** The clip's name, as the timeline names evaluated clips: an MG without its extension, the rest with it. */
function clipTitleOf(file: Pick<ResourceDragItem, 'name' | 'path' | 'kind'>): string {
  const base = file.name || file.path.split('/').pop() || file.path;
  if (assetClipKindOf(file) !== 'mg') return base;
  return base.replace(/\.[a-z0-9]{1,5}$/i, '') || base;
}

/**
 * A dropped clip not written yet. Writing it and evaluating the film again takes from a few hundred ms to seconds;
 * with nothing on the timeline meanwhile people think the drop missed and drop again. So it is drawn at once,
 * see-through, until the real clip arrives. Everything needed to draw it is known at drop time.
 */
export interface PendingDrop {
  id: string;
  blockKind: TimelineBlockKind;
  title: string;
  /** film.html's src: the real clip is recognized by it (see withPendingBlocks). */
  src: string;
  startMs: number;
  endMs: number;
  /** Onto an existing row: its lane name. */
  lane: string | null;
  /** A new track: its film.html index. */
  insertTrackAt: number | null;
  generation?: 'running' | 'failed';
  trackClips?: readonly string[];
}

/** How the clip is drawn from the moment it is dropped. */
export function pendingDropOf(
  file: Pick<ResourceDragItem, 'path' | 'kind' | 'name' | 'range' | 'durationMs'>,
  target: AssetDropTarget,
  atMs: number,
): PendingDrop | null {
  const element = assetClipElement(file);
  const blockKind = assetBlockKindOf(file);
  if (!element || !blockKind || typeof element.src !== 'string') return null;
  /* the same start as the write (assetDropInsert's `at` is this / 1000), so the real clip is recognized */
  const startMs = Math.max(0, Math.round(atMs));
  const durMs = dropDurMsOf(file);
  return {
    id: `pending:${element.src}@${startMs}`,
    blockKind,
    title: clipTitleOf(file),
    src: element.src,
    startMs,
    endMs: startMs + durMs,
    lane: target.lane,
    insertTrackAt: target.insertTrackAt,
  };
}

/**
 * The drops not written yet, laid onto the timeline. A drop steps aside by itself once a clip of the same src overlaps
 * it — not by timing its removal, which shows one clip turning into two and back.
 */
export function withPendingBlocks(
  tracks: readonly TimelineTrack[],
  drops: readonly PendingDrop[],
): TimelineTrack[] {
  /* recognized by "same file, overlapping time", not an exact start: the placeholder's length is a guess (a new file
     is not probed yet) and the written start may be rounded by a millisecond. Too strict, and the placeholder stays
     next to the real clip until the write returns. */
  const live = drops.filter((d) => !tracks.some(
    (tr) => tr.blocks.some((b) => b.src === d.src && b.startMs < d.endMs && b.endMs > d.startMs),
  ));
  if (!live.length) return [...tracks];

  const out = tracks.map((tr) => ({ ...tr, blocks: [...tr.blocks] }));
  let opened = false;
  for (const drop of live) {
    const block = {
      id: drop.id,
      title: drop.title,
      startMs: drop.startMs,
      endMs: drop.endMs,
      kind: drop.blockKind,
      src: drop.src,
      ...(drop.generation ? { generation: drop.generation } : {}),
      /* see-through: not written yet. No `loc`: it cannot be selected or dragged, there is nowhere to write an edit */
      off: true,
    };
    const into = drop.trackClips?.length
      ? out.findIndex((tr) => tr.blocks.some((b) => b.clipId && drop.trackClips?.includes(b.clipId)))
      : drop.lane != null ? out.findIndex((tr) => tr.lane === drop.lane) : -1;
    if (into >= 0) {
      const row = out[into]!;
      row.blocks = [...row.blocks, block].sort((a, b) => a.startMs - b.startMs);
      continue;
    }
    const kind = laneKindForHint(drop.blockKind);
    const role = kind === 'audio' ? 'audio' : drop.blockKind === 'mg' ? 'mg' : 'video';
    /*
     * The new track may already be on film.html, still empty: film.html changes at once, the evaluation catches up
     * later, and layoutTracks has drawn an empty row for it. Adding another row here would draw the track twice.
     *
     * Matched by index, kind and emptiness together: the insert shifted every track after it, so in the not yet
     * updated projection the same index may be another track — putting a video into the MG row. Without such a row,
     * a new row (a brief double track beats a clip on the wrong row).
     */
    const settled = drop.insertTrackAt != null
      ? out.findIndex((tr) => tr.docIndex === drop.insertTrackAt
        && tr.kind === kind
        && !tr.blocks.length
        && (kind === 'audio' || tr.role === role))
      : -1;
    if (settled >= 0) {
      const row = out[settled]!;
      row.blocks = [block];
      continue;
    }
    const at = drop.insertTrackAt != null
      ? out.findIndex((tr) => tr.docIndex != null && tr.docIndex >= drop.insertTrackAt!)
      : -1;
    out.splice(at >= 0 ? at : out.length, 0, {
      lane: drop.id,
      role,
      index: 0,
      name: null,
      kind,
      blocks: [block],
    });
    opened = true;
  }
  /* rows not on film.html have no badge from layoutTracks; give them one now rather than a blank head */
  return opened ? renumberTracks(out) : out;
}

/** The kind of row a clip kind goes on. */
function laneKindForHint(kind: TimelineBlockKind): 'visual' | 'audio' {
  return kind === 'voice' || kind === 'sfx' || kind === 'music' ? 'audio' : 'visual';
}

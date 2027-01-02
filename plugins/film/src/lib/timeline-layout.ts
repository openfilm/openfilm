/**
 * The timeline's arithmetic: milliseconds to pixels, zoom, ruler steps, and which tracks a film spreads into.
 *
 * Kept apart because these are the things that go wrong at the edges and are hardest to see on screen: a zero-length
 * clip turns a division into Infinity, a wrong ruler step only looks "a bit dense", a wrong track index shows the
 * wrong name on a row.
 */
import { layerBlocks } from '../../server/track-layout.mjs';
import { clipSpan } from '../../lib/film-doc.mjs';
import { fileStem, filmSrcIsLibrary, filmTrackBadges, filmTrackKind, filmTrackPrefix, type FilmBox } from './film.ts';

import { DISPLAY_FPS, exactRate } from './timecode.ts';
import { localMsOf, type SpeedCurve } from './clip-clock.ts';

/**
 * What film.html says about a clip beyond its placement. Only drag gestures and menus read these; placement never
 * does.
 */
export interface TimelineClipMeta {
  /** Word cues (voice only), relative to the clip's own start. */
  cues?: readonly { word: string; tMs: number }[];
  /** The `at` as written, only when it is a reference (`"sc-02.end"`); dragging the clip turns it into a number. */
  atRef?: string;
  /** The duration as written, only when it is a reference. */
  durRef?: string;
  /** It has no length: no `time`, and none of its own (a still, a page without a duration). Drawn at a stand-in length. */
  noLength?: boolean;
}

/** A row's kind on film.html: the kind of clip it holds. */
export type FilmLaneRole = 'mg' | 'video' | 'audio';
export type TimelineLaneKind = 'visual' | 'audio';

/* ── Zoom ─────────────────────────────────────────────────────────────────── */

/** Where a project keeps the library's things it uses (studio/server saved.mjs takeSaved): their pages are under it. */
const LIBRARY_PAGES = 'saved/openfilm/';

/**
 * Zoom is how much time one screen shows, not a pixel density.
 *
 * 100% = the whole film just fills the width. Default 80%: a 10 s film shows 12.5 s, with room on the right. Widest:
 * four times the film, and never less than an empty timeline shows (a short film keeps the view it was put in at).
 * Narrowest: always 1 s (30 frames), whatever the film's length, so a short film can still be
 * zoomed all the way in.
 */
/** The narrowest view: 1 s = 30 frames. */
export const VIEW_SPAN_MIN_MS = 1000;
/** The time shown across a new or cleared timeline, before the first clip sets the length. */
export const VIEW_SPAN_EMPTY_MS = 18_000;
/** How far a short film can zoom out. */
const VIEW_SPAN_MAX_FLOOR_MS = 30_000;
/** The widest view, as a multiple of the film's length. */
export const VIEW_SPAN_MAX_FACTOR = 4;
/** Widest zoom: the film takes a quarter of the view. */
export const ZOOM_MIN = 1 / VIEW_SPAN_MAX_FACTOR;
/** Opening zoom: the film takes 80%. */
export const ZOOM_DEFAULT = 0.8;

/** One zoom click. 1.6×: four clicks is about ten times. */
export const ZOOM_STEP = 1.6;

/** The most time one view can show. */
export function viewSpanMaxMs(totalMs: number): number {
  return Math.max(Math.max(0, totalMs) * VIEW_SPAN_MAX_FACTOR, VIEW_SPAN_MAX_FLOOR_MS);
}

/** The lowest zoom (relative to fitting the film). */
export function zoomMinOf(totalMs: number): number {
  if (!(totalMs > 0)) return ZOOM_MIN;
  return totalMs / viewSpanMaxMs(totalMs);
}

/** The highest zoom: film length / 1 s; a 1 s film tops out at 100%. */
export function zoomMaxOf(totalMs: number): number {
  if (!(totalMs > 0)) return ZOOM_MIN;
  return Math.max(zoomMinOf(totalMs), totalMs / VIEW_SPAN_MIN_MS);
}

/** How many milliseconds one view shows at this zoom. */
export function viewSpanMs(totalMs: number, zoom: number): number {
  /* an empty timeline gets a span that means something, not the narrowest one (see VIEW_SPAN_EMPTY_MS) */
  if (!(totalMs > 0)) return VIEW_SPAN_EMPTY_MS;
  const z = clamp(zoom, zoomMinOf(totalMs), zoomMaxOf(totalMs));
  return clamp(totalMs / z, VIEW_SPAN_MIN_MS, viewSpanMaxMs(totalMs));
}

/** Pixels per millisecond at this zoom, from how much time the view shows. */
export function zoomedPxPerMs(totalMs: number, width: number, zoom: number): number {
  if (width <= 0) return 0;
  const span = viewSpanMs(totalMs, zoom);
  if (!(span > 0)) return 0;
  return width / span;
}

/**
 * The zoom that keeps `pxPerMs` once the film is `totalMs` long — the inverse of `zoomedPxPerMs`. A drag past the
 * end, an undo or an agent's change of length changes the zoom factor, not the time in view.
 */
export function zoomForPxPerMs(totalMs: number, width: number, pxPerMs: number): number {
  if (!(totalMs > 0) || width <= 0 || !(pxPerMs > 0)) return ZOOM_DEFAULT;
  return clamp((pxPerMs * totalMs) / width, zoomMinOf(totalMs), zoomMaxOf(totalMs));
}

/** Leave a quarter of the viewport after the last frame for the next drop. This space belongs to the ruler alone. */
export function canvasTimeMs(totalMs: number, width: number, pxPerMs: number): number {
  if (!(pxPerMs > 0)) return Math.max(0, totalMs);
  const view = Math.max(0, width) / pxPerMs;
  return Math.max(totalMs + view / 4, view);
}

/** The furthest the dragged clip (and those moving with it) reaches. 0 when nothing is being dragged. */
export function dragReachMs(preview: {
  endMs: number;
  moves?: readonly { endMs: number }[];
} | null | undefined): number {
  if (!preview) return 0;
  let ms = preview.endMs;
  for (const move of preview.moves ?? []) {
    if (move.endMs > ms) ms = move.endMs;
  }
  return Math.max(0, ms);
}

/**
 * The time the canvas spans during a drag: the dragged right edge plus some room after it, so the ruler grows as the
 * clip moves right instead of after release. Density still follows the film's length; only the canvas grows.
 */
export function liveCanvasMs(args: {
  canvasMs: number;
  clipEndMs: number;
  dragReachMs?: number;
  tailMs?: number;
}): number {
  const reach = Math.max(0, args.clipEndMs, args.dragReachMs ?? 0);
  const tail = (args.dragReachMs ?? 0) > 0 ? Math.max(0, args.tailMs ?? 0) : 0;
  return Math.max(0, args.canvasMs, reach + tail);
}

/**
 * The thumb covers the visible fraction of the scrollable canvas, including the space after the last clip.
 */
export function filmZoomThumb(args: {
  zoom: number;
  width: number;
  fromMs?: number;
  totalMs?: number;
  viewMs?: number;
  minThumbPx?: number;
}): { left: number; width: number; canDrag: boolean } {
  const { width } = args;
  const canDrag = args.zoom > 1;
  if (!(width > 0)) return { left: 0, width: 0, canDrag };
  const ratio = args.zoom > 0 ? Math.min(1, 1 / args.zoom) : 1;
  const minThumb = canDrag ? Math.min(width, Math.max(0, args.minThumbPx ?? 16)) : 0;
  const thumb = Math.min(width, Math.max(minThumb, ratio * width));
  const travel = width - thumb;
  const totalMs = args.totalMs ?? 0;
  const viewMs = args.viewMs ?? 0;
  const fromMs = args.fromMs ?? 0;
  const scrollable = Math.max(0, totalMs - viewMs);
  const left = !canDrag || travel <= 0 || scrollable <= 0
    ? 0
    : clamp((fromMs / scrollable) * travel, 0, travel);
  return { left, width: thumb, canDrag };
}

/** Slider position (0–1) ↔ zoom, exponential: fine steps at low zoom, fast at high zoom. The top follows the film. */
export function sliderToZoom(pos: number, totalMs = 0): number {
  const lo = zoomMinOf(totalMs);
  const hi = zoomMaxOf(totalMs);
  if (hi <= lo) return lo;
  return lo * (hi / lo) ** clamp(pos, 0, 1);
}

export function zoomToSlider(zoom: number, totalMs = 0): number {
  const lo = zoomMinOf(totalMs);
  const hi = zoomMaxOf(totalMs);
  if (hi <= lo) return 0;
  return Math.log(clamp(zoom, lo, hi) / lo) / Math.log(hi / lo);
}

/** The millisecond at a horizontal position, clamped to `maxMs` (canvas or film length, the caller's choice). */
export function timeAtPx(px: number, pxPerMs: number, maxMs: number): number {
  if (pxPerMs <= 0) return 0;
  return clamp(px / pxPerMs, 0, maxMs);
}

/**
 * How many views of ticks to draw ahead. The ruler's scrollLeft changes at once while the view state catches up a
 * frame later; without padding a fast flick shows an empty ruler. Counted in views because zoomed in, a flick is a
 * whole view.
 */
export const RULER_VIEW_PAD = 3;

/** The milliseconds to draw ticks for: the view plus `padViews` views either side, clamped to `maxMs`. */
export function rulerWindowMs(args: {
  leftPx: number;
  widthPx: number;
  pxPerMs: number;
  maxMs: number;
  padViews?: number;
}): { fromMs: number; toMs: number } {
  const width = Math.max(0, args.widthPx);
  const pad = width * (args.padViews ?? RULER_VIEW_PAD);
  return {
    fromMs: timeAtPx(args.leftPx - pad, args.pxPerMs, args.maxMs),
    toMs: timeAtPx(args.leftPx + width + pad, args.pxPerMs, args.maxMs),
  };
}

/** A short film draws its whole ruler at once; only past this many ticks does it draw around the view. */
export const RULER_TICK_DOM_MAX = 800;

export function rulerCoverMs(args: {
  leftPx: number;
  widthPx: number;
  pxPerMs: number;
  maxMs: number;
  tickMs: number;
  padViews?: number;
}): { fromMs: number; toMs: number } {
  const maxMs = Math.max(0, args.maxMs);
  if (!(args.tickMs > 0)) return { fromMs: 0, toMs: maxMs };
  const full = Math.floor(maxMs / args.tickMs) + 1;
  if (full <= RULER_TICK_DOM_MAX) return { fromMs: 0, toMs: maxMs };
  return rulerWindowMs(args);
}

function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

/* ── Ruler ────────────────────────────────────────────────────────────────── */

/**
 * Label and tick spacing, worked out separately: labels need room to read (≥96 px), ticks are lines and can sit
 * 12 px apart. One shared spacing would force a choice between overlapping labels and ticks too sparse to aim by.
 *
 * Steps are in frames of the project's rate, then whole seconds, because frames are what gets lined up: a
 * "1/2/5 × 10ⁿ ms" family gives 200 ms steps that are neither whole seconds nor whole frames. A step shorter than a
 * second divides the second's frames (5 at 25 fps, 6 at 24), so the ticks of every second fall alike and a label sits
 * on each whole second. At 23.976, 29.97 and 59.94 the ticks start again on each second of the clock, as the
 * timecode counts (lib/timecode), so the last step of a second is a frame short now and then.
 */
export interface RulerSteps {
  /** A label every this many milliseconds (nominal: at 29.97 a frame step is 1001/30 ms). */
  labelMs: number;
  /** A tick every this many milliseconds. Always divides labelMs: a label must sit on a tick. */
  tickMs: number;
  /** The rate the steps are counted in. */
  fps: number;
  /** The steps in frames: under a second's worth, frames within each second; else whole seconds' frames. */
  labelFrames: number;
  tickFrames: number;
}

/* the least room between two labels: 64 px was too tight for `00:12` */
const MIN_LABEL_PX = 96;
const MIN_FRAME_LABEL_PX = 150;
const MIN_TICK_PX = 12;

/** Whole-second intervals also used by OpenCut Classic. See docs/provenance.md for the ruler design reference. */
const SECOND_STEPS = [1, 2, 3, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** Whole frames a second at `fps`, as frames are numbered in it (30 at 29.97). */
function framesPerSecond(fps: number): number {
  return Math.max(1, Math.round(exactRate(fps)));
}

/** Every step in frames, fine to coarse: the divisors of a second's frames (from `from`), then whole seconds. */
function frameStepLadder(fps: number, from: number): number[] {
  const perSec = framesPerSecond(fps);
  const frames: number[] = [];
  for (let n = from; n < perSec; n++) if (perSec % n === 0) frames.push(n);
  return [...frames, ...SECOND_STEPS.map((s) => s * perSec)];
}

/** The first step at least `minPx` wide (in frames); the coarsest when none is. */
function coarsestStep(ladder: readonly number[], msPerFrame: number, pxPerMs: number, minPx: number): number {
  const found = ladder.find((frames) => frames * msPerFrame * pxPerMs >= minPx);
  return found ?? ladder[ladder.length - 1]!;
}

export function rulerSteps(pxPerMs: number, fps = DISPLAY_FPS, empty = false): RulerSteps {
  const perSec = framesPerSecond(fps);
  if (!(pxPerMs > 0)) return { labelMs: 1000, tickMs: 1000, fps, labelFrames: perSec, tickFrames: perSec };
  /* a frame's nominal length: a second is perSec of them */
  const msPerFrame = 1000 / perSec;
  /* from 2: a label every frame leaves no room for a tick between labels */
  const labels = empty ? SECOND_STEPS.filter((s) => s >= 3).map((s) => s * perSec)
    : frameStepLadder(fps, 2).filter((n) => n >= perSec || n * msPerFrame * pxPerMs >= MIN_FRAME_LABEL_PX);
  const ticks = frameStepLadder(fps, empty ? Math.ceil(perSec / 2) : 1);
  const labelFrames = coarsestStep(labels, msPerFrame, pxPerMs, MIN_LABEL_PX);
  const wanted = coarsestStep(ticks, msPerFrame, pxPerMs, MIN_TICK_PX);

  /* the tick step must divide the label step, or labels fall between ticks: from the wanted step go coarser until one
     divides; failing that, ticks only at the labels */
  const tickFrames = labelFrames % wanted === 0
    ? wanted
    : ticks.find((frames) => frames >= wanted && labelFrames % frames === 0) ?? labelFrames;

  return { labelMs: labelFrames * msPerFrame, tickMs: tickFrames * msPerFrame, fps, labelFrames, tickFrames };
}

/** A tick on the ruler: where (ms), and whether it carries a label. */
export type RulerMark = { ms: number; label: boolean };

/**
 * The ticks in `[fromMs, toMs]`, only the visible stretch (zoomed in, a long film has tens of thousands). Steps of
 * whole seconds fall on the clock's seconds; finer ones on frames, counted again from each second.
 */
export function rulerMarks(fromMs: number, toMs: number, steps: RulerSteps): RulerMark[] {
  if (toMs < fromMs || !(steps.tickFrames > 0)) return [];
  const perSec = framesPerSecond(steps.fps);
  const out: RulerMark[] = [];
  if (steps.tickFrames >= perSec) {
    const tickSecs = Math.round(steps.tickFrames / perSec);
    const labelSecs = Math.max(1, Math.round(steps.labelFrames / perSec));
    for (let s = Math.floor(Math.max(0, fromMs) / 1000 / tickSecs) * tickSecs; s * 1000 <= toMs; s += tickSecs) {
      out.push({ ms: s * 1000, label: s % labelSecs === 0 });
    }
    return out;
  }
  const rate = exactRate(steps.fps);
  const labelSecs = steps.labelFrames >= perSec ? Math.max(1, Math.round(steps.labelFrames / perSec)) : 0;
  for (let s = Math.floor(Math.max(0, fromMs) / 1000); s * 1000 <= toMs; s++) {
    /* the frames that start within second s: from its first to the next second's first */
    const first = Math.ceil(s * rate - 1e-9);
    const count = Math.ceil((s + 1) * rate - 1e-9) - first;
    for (let j = 0; j < count; j += steps.tickFrames) {
      /* a second's first tick is the clock's whole second, labeled as one even where no frame starts on it */
      const ms = j === 0 ? s * 1000 : ((first + j) * 1000) / rate;
      if (ms < fromMs) continue;
      if (ms > toMs) break;
      out.push({ ms, label: labelSecs ? j === 0 && s % labelSecs === 0 : j % steps.labelFrames === 0 });
    }
  }
  return out;
}

/* ── Tracks and clips ─────────────────────────────────────────────────────── */

/**
 * The colors a person marks clips with on the timeline, as editors label them (#574): film.html's `data-label`, an
 * attribute of Studio's own that says nothing to the film (SPEC §1), so it goes with the clip when it is moved, cut,
 * copied or shared. Any other value is no label.
 */
export const CLIP_LABELS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const;
export type ClipLabel = (typeof CLIP_LABELS)[number];

/** The label a clip of film.html carries (`data-label`), or null. */
export function clipLabel(clip: Record<string, unknown> | undefined): ClipLabel | null {
  const v = (clip?.attrs as Record<string, unknown> | undefined)?.['data-label'];
  return typeof v === 'string' && (CLIP_LABELS as readonly string[]).includes(v) ? v as ClipLabel : null;
}

/** What a clip on the timeline is — the timeline's own grouping: its color and the kind of row it sits on. */
export type TimelineBlockKind = 'mg' | 'video' | 'voice' | 'sfx' | 'music' | 'caption';

export interface TimelineBlock {
  id: string;
  title: string;
  generation?: 'running' | 'failed';
  /** The library's text (isLibraryText): the words it says, as its overrides set them; absent when they are its own. */
  words?: string;
  /** A caption track's cue (lib/caption-blocks): its file, id, one-based line and film.html track. Edited as a clip. */
  cue?: { src: string; id: string; index?: number; track?: number };
  /** Its title is the name the person gave it (ownName), shown over its words or the library's name for it. */
  named?: boolean;
  startMs: number;
  endMs: number;
  kind: TimelineBlockKind;
  /** Its bar's color, in place of its kind's (a layer's label, in Motion). */
  color?: string;
  /** The color the person marked it with (film.html's `data-label`): its bar's, over any other. */
  label?: ClipLabel;
  /** Where its keyframes are, ms from its start: marked on its bar (a layer's, in Motion). */
  keysMs?: readonly number[];
  /** Turned off (or on a hidden track): drawn see-through. */
  off?: boolean;
  /** This clip alone is disabled; a hidden track is represented separately by `off`. */
  disabled?: boolean;
  /**
   * Where the clip is written in film.html (`film.html#track.clip`). Without it the clip can be selected but not
   * edited: there is nowhere to write a change.
   */
  loc?: string;
  /**
   * How it can be changed, and where its parent window starts. `parentStartMs` is required: `at` is relative to it,
   * and without it a clip inside a scene at 30 s would be moved to 30 s of the film.
   */
  anchor?: {
    move?: 'at'; resize?: 'end'; trimFrom?: number; still?: boolean; parentStartMs: number;
  };
  /** The file the clip plays (project-relative path); its waveform and poster are found by it. */
  src?: string;
  /** Who speaks (voice only). */
  cast?: string;
  /**
   * How far the clip can still be pulled at either end (ms of film). Absent = no source to run out of (an MG page).
   * No `tailMs` = the right edge is unlimited: an MG past its end holds its last frame.
   */
  room?: { headMs: number; tailMs?: number };
  /**
   * Where the next clip on its film.html track starts (ms of film): a clip made longer stops there, from the timeline
   * (see timeline-drag trimFence) or the inspector — clips on one track do not overlap. Absent = nothing after it.
   */
  nextMs?: number;
  /** The source's own length (ms of the source): a trim is written inside `[0, sourceDurMs]`. */
  sourceDurMs?: number;
  /**
   * The source millisecond the clip starts at (its in point). The waveform needs it: the peaks are the whole file's,
   * and the clip shows only `[inMs, inMs + length)` of it.
   */
  inMs?: number;
  /** Source ms per film ms (the clip's `speed`); absent = 1. The block covers `[inMs, inMs + length × speed)` of its source. */
  speed?: number;
  /** Its speed over its time, `speed` the average (lib/clip-clock). */
  curve?: SpeedCurve;
  /** The block plays the source range from its upper end. */
  reverse?: boolean;
  /** Gain in dB. */
  gainDb?: number;
  /** Linear volume from film.html; 1 = as is. */
  volume?: number;
  /** Music: ducks under voices. */
  duck?: boolean;
  /** Video: without its own sound. */
  silent?: boolean;
  /** A video or compound clip with sound: its audio band shows the waveform. */
  ownAudio?: boolean;
  /**
   * A sound of a file that holds several (a recording with the microphone and the computer's sound apart): which one it
   * plays, from 1 (film.html's #track=), and how many the file has when known. Its waveform is that sound's.
   */
  stream?: number;
  streams?: number;
  /** A video whose file has sounds after its first that no clip linked to it plays (lib/clip-streams missingStreams). */
  streamsMissing?: readonly number[];
  /** The clip's id in film.html. */
  clipId?: string;
  /** film.html's `box`: where its picture sits. */
  box?: FilmBox;
  /** The source's own size (a page's width × height, a video's frame), when known: where its picture lands. */
  size?: { w: number; h: number };
  z?: number;
  /** Word cues relative to the clip's start. Drawn on voice clips. */
  cues?: readonly { word: string; tMs: number }[];
  /** The `at` is a reference (as written): shown in the tooltip; dragging the clip turns it into a number. */
  atRef?: string;
  /** The duration is a reference (as written). */
  durRef?: string;
  /** It has no length (see TimelineClipMeta): the film cannot be drawn until it gets one. */
  noLength?: boolean;
  /**
   * Something of the Library tried on the film (lib/tried-place): `new`, no clip of the film but where the thing would
   * lie; `lit`, a clip of the film it would change; `placed`, a clip that has just gone in.
   */
  tried?: 'new' | 'lit' | 'placed';
  /** What kind of thing that is (`new`). */
  triedOf?: string;
}

export interface TimelineTrack {
  lane: string;
  /** The film.html track's kind (mg / video / audio). */
  role: FilmLaneRole;
  /** Which row of the same track (overlapping clips spread into extra rows). */
  index: number;
  /** Row title. */
  name: string | null;
  /**
   * The row's badge: `V2` / `V1` / `A1` (pictures counted bottom up, sound top
   * down), one per drawn row (rows of one track spread by overlap each get their own, see badgeRows).
   */
  badge?: string;
  kind: TimelineLaneKind;
  /** The film.html track index. Rows spread by overlap share it. Absent = a row not on film.html (a pending drop). */
  docIndex?: number;
  muted?: boolean;
  hidden?: boolean;
  locked?: boolean;
  /**
   * film.html has clips on this track that are not drawn yet (just put back by an undo, the preview still evaluating
   * them). What is worked out from the drawn clips alone — closing a gap — would move clips onto them.
   */
  incomplete?: boolean;
  /** How tall the row is drawn, px, when the person set it (lib/track-heights); else the timeline's own for its kind. */
  height?: number;
  /** Room under the row's clips, px: the picked clip's moving properties (components/MotionLanes). */
  extra?: number;
  /** Extra height for shot grades in the editor, outside the film document. */
  colorStripH?: number;
  /**
   * The main track's rows: the lowest picture track, where the magnet and linkage act (lib/timeline-edit mainTrackOf),
   * marked and drawn taller than the others.
   */
  main?: boolean;
  /** A caption track (SPEC §1 Captions): its WebVTT file and name. It has no clips; its row draws the file's cues. */
  captions?: { src: string; label?: string };
  /**
   * A row of nothing but the heads of transitions on one track (lib/transitions foldHeads): drawn as nothing, each
   * transition shown by its mark on the track it comes in over.
   */
  folded?: boolean;
  /** A track of the library's text only: drawn as a caption track is, narrow, each clip by its words. */
  text?: boolean;
  /**
   * A track of things of the library laid over the film only (stickers, effects, filters, templates' pages): no video
   * or picture of the film on it. Drawn low, as a text track is; such things may go on it even when it is the main
   * track (they cut no film there).
   */
  overlay?: boolean;
  /** Where something tried would go between two clips of this row, or after one (lib/tried-place): a mark there. */
  triedAt?: { ms: number; name: string; of: string };
  blocks: TimelineBlock[];
}

/** A track as the evaluated film reports it (only what the timeline draws). */
type DocTrackRef = {
  index: number; name: string; kind: string;
  hidden?: boolean; muted?: boolean; locked?: boolean;
};

/** The evaluated film, as the timeline needs it: every clip with its time, file, track and film.html location. */
export interface TimelineFilm {
  scenes: readonly {
    key: string; label: string; startMs: number; durMs: number;
    loc?: string; anchor?: TimelineBlock['anchor'];
    track?: DocTrackRef;
    meta?: TimelineClipMeta;
    clipId?: string;
    src?: string;
    /** The element's own length. With it a trim stops where the element ends. */
    sourceDurMs?: number;
    /** The element millisecond the clip starts at. */
    inMs?: number;
    /** A page's speed: its seconds per film second (absent = 1). */
    speed?: number;
    box?: TimelineBlock['box'];
    size?: TimelineBlock['size'];
    z?: number;
    silent?: boolean;
    volume?: number;
    ownAudio?: boolean;
  }[];
  sounds: readonly {
    key: string; kind: 'voice' | 'music' | 'sfx'; src: string; startMs: number; durMs: number;
    /** Which of its file's sounds, from 1, and how many the file has (TimelineBlock `stream`). */
    stream?: number; streams?: number;
    /** Who speaks (voice only). */
    cast?: string;
    loc?: string; anchor?: TimelineBlock['anchor'];
    /** The source's whole length: how far the clip can still be pulled. */
    sourceDurMs?: number;
    /** The source millisecond the clip starts at. */
    inMs?: number;
    speed?: number;
    curve?: SpeedCurve;
    rate?: number;
    reverse?: boolean;
    gainDb?: number;
    duck?: boolean;
    off?: boolean;
    track?: DocTrackRef;
    meta?: TimelineClipMeta;
    clipId?: string;
  }[];
  videos: readonly {
    key: string;
    src: string;
    /** Its file's sounds after its first with no clip linked to it (TimelineBlock `streamsMissing`). */
    streamsMissing?: readonly number[];
    startMs: number;
    durMs: number;
    inMs?: number;
    speed?: number;
    curve?: SpeedCurve;
    reverse?: boolean;
    /** The file's whole length: how far the clip can still be pulled. */
    sourceDurMs?: number;
    label?: string;
    loc?: string;
    track?: DocTrackRef;
    meta?: TimelineClipMeta;
    clipId?: string;
    box?: TimelineBlock['box'];
    size?: TimelineBlock['size'];
    z?: number;
    gainDb?: number;
    volume?: number;
    silent?: boolean;
  }[];
  captions: readonly { key: string; startMs: number; durMs: number; text: string; loc?: string }[];
  /** Video clips whose file was not probed (yet): whether they carry sound is not known. */
  unprobed?: number;
  /**
   * film.html as on disk. The evaluated lists only hold clips with a length, so an empty track vanishes from them;
   * the timeline still draws it, as a place to drop onto.
   */
  doc?: unknown;
}

/** A clip on its way to a row (see layered). */
interface Block {
  id: string;
  title: string;
  nextMs?: number;
  named?: boolean;
  words?: string;
  startMs: number;
  endMs: number;
  kind: TimelineBlock['kind'];
  loc?: string;
  anchor?: TimelineBlock['anchor'];
  src?: string;
  cast?: string;
  room?: TimelineBlock['room'];
  sourceDurMs?: number;
  inMs?: number;
  speed?: number;
  curve?: SpeedCurve;
  reverse?: boolean;
  gainDb?: number;
  volume?: number;
  duck?: boolean;
  silent?: boolean;
  ownAudio?: boolean;
  stream?: number;
  streams?: number;
  streamsMissing?: readonly number[];
  off?: boolean;
  clipId?: string;
  box?: TimelineBlock['box'];
  size?: TimelineBlock['size'];
  z?: number;
  cues?: readonly { word: string; tMs: number }[];
  atRef?: string;
  durRef?: string;
  noLength?: boolean;
}

/** The meta fields onto the block; nothing for empty ones. */
function metaFields(meta: TimelineClipMeta | undefined): Pick<Block, 'cues' | 'atRef' | 'durRef' | 'noLength'> {
  if (!meta) return {};
  return {
    ...(meta.cues?.length ? { cues: meta.cues } : {}),
    ...(meta.atRef ? { atRef: meta.atRef } : {}),
    ...(meta.durRef ? { durRef: meta.durRef } : {}),
    ...(meta.noLength ? { noLength: true } : {}),
  };
}

/**
 * A clip's tooltip, with its references as written: `03-generate@[pours] + 0.05` says why it is where it is, which a
 * number of seconds cannot — and it is the only hint that dragging the clip unties it from the narration.
 */
export function blockTitleOf(block: { title: string; atRef?: string | undefined; durRef?: string | undefined }): string {
  const notes = [
    block.atRef ? `at: ${block.atRef}` : null,
    block.durRef ? `duration: ${block.durRef}` : null,
  ].filter(Boolean);
  return notes.length ? `${block.title} · ${notes.join(' · ')}` : block.title;
}

/** The same row allocation is used when exporting Studio's row names. */
const layered = layerBlocks;

/** Right half of trimFence for a whole track, before splitting overlaps into rows. The earliest
 * start at or after this one with a different block id wins. Equal starts fence each other. */
function trimEnds(blocks: Block[]): void {
  blocks.sort((a, b) => a.startMs - b.startMs);
  let first: Block | undefined, other: Block | undefined;
  for (let end = blocks.length; end > 0;) {
    let i = end;
    const start = blocks[end - 1]!.startMs;
    do {
      const b = blocks[--i]!;
      if (first?.id !== b.id) other = first;
      first = b;
    } while (i > 0 && blocks[i - 1]!.startMs === start);
    for (let j = i; j < end; j++) {
      const b = blocks[j]!;
      const next = first?.id === b.id ? other : first;
      if (next) b.nextMs = Math.max(next.startMs, b.endMs);
    }
    end = i;
  }
}

/**
 * Each clip where film.html puts it now.
 *
 * The evaluated spans can be an edit behind film.html: an edit (or an undo) applies to film.html at once, the preview
 * evaluates it a moment later. Drawn from the old spans, a ripple delete just undone still shows its closed gap — and
 * the next edit, worked out from those clips, writes the wrong times (two clips overlapping on one track). So where
 * film.html says a clip's timing plainly (a numeric `at`, a length by its `#t=`, read by the format's own clipSpan),
 * that wins; when both agree, nothing changes.
 */
function withDocTimes(film: TimelineFilm): TimelineFilm {
  const clips = new Map<string, Record<string, unknown> & { src: string }>();
  for (const track of docTracksOf(film.doc)) {
    for (const c of Array.isArray(track.clips) ? track.clips : []) {
      const clip = c as Record<string, unknown>;
      if (typeof clip?.id === 'string' && typeof clip.src === 'string' && !clips.has(clip.id)) {
        clips.set(clip.id, clip as Record<string, unknown> & { src: string });
      }
    }
  }
  if (!clips.size) return film;
  const fix = <T extends {
    clipId?: string; startMs: number; durMs: number; sourceDurMs?: number;
  }>(entry: T): T => {
    const clip = entry.clipId ? clips.get(entry.clipId) : undefined;
    if (!clip) return entry;
    const at = clip.at == null ? 0 : typeof clip.at === 'number' ? clip.at : null;
    let length: number | null = null;
    try {
      length = clipSpan(clip as Parameters<typeof clipSpan>[0], entry.sourceDurMs != null ? entry.sourceDurMs / 1000 : undefined).length;
    } catch { /* film.html alone cannot say (or says something impossible): the preview's length stands */ }
    const startMs = at != null && Math.abs(at * 1000 - entry.startMs) >= 1 ? Math.round(at * 1000) : entry.startMs;
    /* the end rounded as one (start and length rounded apart can end a millisecond late: into the next clip) */
    const durMs = length != null && Number.isFinite(length) && length > 0 && Math.abs(length * 1000 - entry.durMs) >= 1
      ? (at != null ? Math.round((at + length) * 1000) - startMs : Math.round(length * 1000)) : entry.durMs;
    if (startMs === entry.startMs && durMs === entry.durMs) return entry;
    return { ...entry, startMs, durMs };
  };
  return {
    ...film,
    scenes: film.scenes.map(fix),
    videos: film.videos.map(fix),
    sounds: film.sounds.map(fix),
  };
}

/** Where a project keeps a text of the library once taken (server takeSaved: `saved/openfilm/text-<name>/`). */
const LIBRARY_TEXT = 'saved/openfilm/text-';
/**
 * Whether a clip is one of the library's texts (a line of words, a name card, a callout…): the project's copy, or one
 * that came in with a thing of Saved (a preset) or that a compound clip's film names from its folder (`../../saved/…`).
 */
export const isLibraryText = (src: string | undefined): boolean => {
  const path = src?.split('#')[0] ?? '';
  return path.startsWith(LIBRARY_TEXT) || path.includes(`/${LIBRARY_TEXT}`);
};

/** The words a clip's overrides give its page (each part's text), joined; null when none. */
function overrideWords(clip: Record<string, unknown> | undefined): string | null {
  const list = Array.isArray(clip?.overrides) ? clip.overrides as { text?: unknown }[] : [];
  const words = list.map((o) => (typeof o?.text === 'string' ? o.text.trim() : '')).filter(Boolean);
  return words.length ? words.join(' · ') : null;
}

function docTracksOf(doc: unknown): readonly Record<string, unknown>[] {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return [];
  const tracks = (doc as { tracks?: unknown }).tracks;
  if (!Array.isArray(tracks)) return [];
  return tracks.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object');
}

/** A film.html track's kind: written on older films, otherwise worked out from its clips (see filmTrackKind). */
function docTrackKind(track: Record<string, unknown>): string {
  if (typeof track.kind === 'string') return track.kind;
  const clips = Array.isArray(track.clips) ? track.clips : [];
  return filmTrackKind({
    clips: clips.filter((c): c is { src: string } => !!c && typeof (c as { src?: unknown }).src === 'string'),
  });
}

/**
 * Row badges: V1, V2… for picture tracks (footage, stills, pages, captions), A1… for sound tracks, counted
 * from position and kind, never read from the film (filmTrackBadges).
 *
 * Counted per drawn row, not per film.html track: a track spread into four rows by overlap is A2, A3, A4, A5 and the
 * music under it is A6. Four rows all called A2 could not be pointed at.
 */
function badgeRows<T extends { role: string; captions?: unknown }>(rows: readonly T[]): (T & { badge: string })[] {
  /* a caption track is picture: drawn over the rows under it, counted with them */
  const badges = filmTrackBadges(rows.map((row) => ({ kind: row.captions ? 'video' : row.role })));
  return rows.map((row, i) => ({ ...row, badge: badges[i]! }));
}

/** A film.html track's caption file and name, when it is a caption track. */
function captionsOf(track: Record<string, unknown>): { src: string; label?: string } | null {
  const c = track.captions as { src?: unknown; label?: unknown } | undefined;
  return c && typeof c.src === 'string' ? { src: c.src, ...(typeof c.label === 'string' && c.label ? { label: c.label } : {}) } : null;
}

/**
 * A badge for rows not on film.html yet — the see-through row of a drop in flight (see withPendingBlocks), which
 * layoutTracks cannot count. Rows with a badge keep it; a new row takes the lowest free number of its prefix. It is
 * a placeholder: when the drop is written, the whole column is renumbered.
 */
export function renumberTracks<T extends { role: string; badge?: string }>(
  rows: readonly T[],
): T[] {
  const taken = new Set(rows.map((row) => row.badge).filter((b): b is string => !!b));
  return rows.map((row) => {
    if (row.badge) return row;
    const prefix = filmTrackPrefix(row.role);
    let n = 1;
    while (taken.has(`${prefix}${n}`)) n += 1;
    const badge = `${prefix}${n}`;
    taken.add(badge);
    return { ...row, badge };
  });
}

/**
 * How far a clip can still be pulled at either end; unlimited without a source length.
 *
 * The left edge moves the in point and keeps `end` (see timeline-drag editsForMoves), so it reaches back to the start
 * of the source; the right edge moves `end`, so it reaches the end of the source. Limiting the left edge by what is
 * left after the clip too locked it in place once the clip ran to the end of its file: a video shortened from the left
 * could not be pulled back.
 */
function trimRoom(
  durMs: number,
  sourceDurMs?: number,
  inMs?: number,
  speed = 1,
  reverse = false,
  curve?: SpeedCurve,
): Pick<Block, 'room' | 'sourceDurMs'> {
  if (sourceDurMs == null) return {};
  if (curve) {
    /* at the speeds its curve says there */
    const clip = { startMs: 0, endMs: durMs, inMs: inMs ?? 0, speed, reverse, curve };
    const [head, tail] = reverse ? [sourceDurMs, 0] : [0, sourceDurMs];
    return { room: { headMs: Math.max(0, -localMsOf(clip, head)), tailMs: Math.max(0, localMsOf(clip, tail) - durMs) }, sourceDurMs };
  }
  const inPoint = Math.max(0, inMs ?? 0);
  /* the source's slack, in film ms: a sped-up clip reaches the end of its file sooner */
  const k = speed > 0 ? speed : 1;
  const spare = Math.max(0, sourceDurMs - inPoint - durMs * k);
  return {
    room: {
      headMs: (reverse ? spare : inPoint) / k,
      tailMs: (reverse ? inPoint : spare) / k,
    },
    sourceDurMs,
  };
}

function speedOf(speed: number | undefined, curve?: SpeedCurve): Pick<Block, 'speed' | 'curve'> {
  return { ...(speed != null && speed > 0 && speed !== 1 ? { speed } : {}), ...(curve ? { curve } : {}) };
}

function soundBlockOf(s: TimelineFilm['sounds'][number]): Block {
  return {
    id: s.key,
    title: nameOf(s.src) || s.clipId || '',
    startMs: s.startMs,
    endMs: s.startMs + s.durMs,
    kind: s.kind,
    src: s.src,
    ...(s.stream ? { stream: s.stream, ...(s.streams ? { streams: s.streams } : {}) } : {}),
    ...(s.cast ? { cast: s.cast } : {}),
    ...(s.loc ? { loc: s.loc } : {}),
    ...(s.anchor ? { anchor: s.anchor } : {}),
    ...(s.inMs ? { inMs: s.inMs } : {}),
    ...(s.clipId ? { clipId: s.clipId } : {}),
    ...(s.off ? { off: true } : {}),
    ...speedOf(s.speed ?? s.rate, s.curve),
    ...(s.reverse ? { reverse: true } : {}),
    ...audioExtras(s),
    ...trimRoom(s.durMs, s.sourceDurMs, s.inMs, s.speed ?? s.rate, s.reverse, s.curve),
    ...metaFields(s.meta),
  };
}

function audioExtras(s: {
  gainDb?: number;
  volume?: number;
  duck?: boolean;
  silent?: boolean;
}): Pick<Block, 'gainDb' | 'volume' | 'duck' | 'silent'> {
  return {
    ...(s.gainDb != null ? { gainDb: s.gainDb } : {}),
    ...(s.volume != null ? { volume: s.volume } : {}),
    ...(s.duck != null ? { duck: s.duck } : {}),
    ...(s.silent ? { silent: true } : {}),
  };
}

function visualExtras(v: {
  clipId?: string;
  src?: string;
  box?: TimelineBlock['box'];
  size?: TimelineBlock['size'];
  z?: number;
}): Pick<Block, 'clipId' | 'src' | 'box' | 'size' | 'z'> {
  return {
    ...(v.clipId ? { clipId: v.clipId } : {}),
    ...(v.src ? { src: v.src } : {}),
    ...(v.box ? { box: v.box } : {}),
    ...(v.size ? { size: v.size } : {}),
    ...(v.z != null ? { z: v.z } : {}),
  };
}

function videoBlockOf(
  v: TimelineFilm['videos'][number],
  anchor?: TimelineBlock['anchor'],
  ownAudio?: boolean,
): Block {
  return {
    id: v.key,
    title: nameOf(v.src) || v.clipId || '',
    startMs: v.startMs,
    endMs: v.startMs + v.durMs,
    kind: 'video',
    src: v.src,
    inMs: v.inMs,
    ...(v.loc ? { loc: v.loc } : {}),
    ...(anchor ? { anchor } : {}),
    ...(ownAudio ? { ownAudio: true } : {}),
    ...(v.streamsMissing?.length ? { streamsMissing: v.streamsMissing } : {}),
    ...speedOf(v.speed, v.curve),
    ...(v.reverse ? { reverse: true } : {}),
    ...trimRoom(v.durMs, v.sourceDurMs, v.inMs, v.speed, v.reverse, v.curve),
    ...audioExtras(v),
    ...visualExtras(v),
    ...metaFields(v.meta),
  };
}

/**
 * The rows a film shows on the timeline: one per film.html track, in film.html order, a track spread into extra rows
 * where its clips overlap (see layered) — no overlap within a row is what makes a timeline readable.
 *
 * A video clip is reported twice, as a window (scene) and as footage (video), with the same loc: the timeline draws
 * the video one (it has the in point and the waveform) and skips the window.
 *
 * A block's id is the evaluated key (`label@startMs`); it changes when the clip moves, so it serves for selection,
 * not as a lasting reference.
 */
export function layoutTracks(evaluated: TimelineFilm): TimelineTrack[] {
  const film = withDocTimes(evaluated);
  const disabled = new Set(docTracksOf(film.doc).flatMap((tr) => (Array.isArray(tr.clips) ? tr.clips : [])
    .filter((c) => c && typeof c === 'object' && c.disabled).map((c) => c.id)));
  const labels = new Map(docTracksOf(film.doc).flatMap((tr) => (Array.isArray(tr.clips) ? tr.clips as Record<string, unknown>[] : []))
    .flatMap((c) => { const label = typeof c?.id === 'string' ? clipLabel(c) : null; return label ? [[c.id as string, label] as const] : []; }));
  const tracks: TimelineTrack[] = [];
  interface DocRow {
    name: string; kind: string; blocks: Block[];
    hidden?: boolean; muted?: boolean; locked?: boolean;
    captions?: { src: string; label?: string };
  }
  const byIndex = new Map<number, DocRow>();
  const take = (t: DocTrackRef): DocRow => {
    let row = byIndex.get(t.index);
    if (!row) {
      row = { name: t.name, kind: t.kind, blocks: [] };
      byIndex.set(t.index, row);
    }
    if (t.hidden) row.hidden = true;
    if (t.muted) row.muted = true;
    if (t.locked) row.locked = true;
    return row;
  };
  /* the clip ids seen on each evaluated track, to pin the row back to film.html's current index (see below) */
  const claimed = new Map<number, string[]>();
  const claim = (index: number, clipId: string | undefined): void => {
    if (!clipId) return;
    const list = claimed.get(index) ?? [];
    list.push(clipId);
    claimed.set(index, list);
  };

  const sceneAnchor = new Map<string, TimelineBlock['anchor']>();
  /* a video's own size is on its scene (one is registered for every picture clip) */
  const sceneSize = new Map<string, NonNullable<TimelineBlock['size']>>();
  // A location can occur more than once during an edit. Null means it has multiple
  // sources, so there is always a scene with a different source at that key.
  const byClip = new Map<string, string | null>();
  const byLoc = new Map<string, string | null>();
  const anonymous = new Map<string, string | null>();
  const remember = (index: Map<string, string | null>, key: string, src: string) => {
    const previous = index.get(key);
    index.set(key, previous === undefined || previous === src ? src : null);
  };
  for (const s of film.scenes) {
    if (s.loc && s.anchor) sceneAnchor.set(s.loc, s.anchor);
    if (s.loc && s.size) sceneSize.set(s.loc, s.size);
    if (!s.src) continue;
    if (s.clipId) remember(byClip, s.clipId, s.src);
    if (s.loc) {
      remember(byLoc, s.loc, s.src);
      if (!s.clipId) remember(anonymous, s.loc, s.src);
    }
  }

  /* a video playing inside a page carries the page's location and clip id: it belongs to the page's block; only a
     video placed on a track replaces its scene's window */
  const mainVideos = film.videos.filter((video) => {
    const owner = video.clipId ? byClip.get(video.clipId) : undefined;
    if (owner !== undefined && owner !== video.src) return false;
    // Fall back to the location only when at least one side has no id.
    const at = video.loc ? (video.clipId ? anonymous : byLoc).get(video.loc) : undefined;
    return at === undefined || at === video.src;
  });

  /* matched by loc, not by track kind: MG and footage can be neighbors on one picture track */
  const videoLocs = new Set<string>();
  for (const v of mainVideos) {
    if (v.track && v.loc) videoLocs.add(v.loc);
  }

  const docClips = new Map(docTracksOf(film.doc).flatMap((t) => (Array.isArray(t.clips) ? t.clips as Record<string, unknown>[] : []))
    .filter((c) => typeof c?.id === 'string').map((c) => [c.id as string, c]));
  /* a clip called by the name the person gave it, not its file's */
  const named = (b: Block): Block => {
    const own = ownName(b.clipId ? docClips.get(b.clipId) : undefined);
    return own ? { ...b, title: own, named: true } : b;
  };
  for (const s of film.scenes) {
    if (!s.track || s.durMs <= 0 || (s.loc != null && videoLocs.has(s.loc))) continue;
    claim(s.track.index, s.clipId);
    const words = isLibraryText(s.src) ? overrideWords(s.clipId ? docClips.get(s.clipId) : undefined) ?? fileStem(s.src ?? '') : null;
    const own = ownName(s.clipId ? docClips.get(s.clipId) : undefined);
    take(s.track).blocks.push({
      id: s.key,
      ...(words != null ? { words } : {}),
      /* a clip is called by its file, as in any editor (its id is film.html's, shown in the inspector); a page's
         file name drops the extension: `.html` says what it is written in, not what the clip is */
      title: own ?? (fileStem(s.src ?? '') || s.clipId || fileStem(s.label)),
      ...(own ? { named: true } : {}),
      startMs: s.startMs,
      endMs: s.startMs + s.durMs,
      kind: 'mg',
      ...(s.loc ? { loc: s.loc } : {}),
      ...(s.anchor ? { anchor: s.anchor } : {}),
      /* an MG's right edge is unlimited (past its end it holds the last frame); its left edge stops at its start,
         with or without a duration of its own (without the limit a left edge past 0 only slid the page along), at
         its speed. A thing of the library's is pulled out as far as there is room: it lengthens (film-shape: as a
         still) */
      ...(filmSrcIsLibrary(s.src) ? {} : { room: { headMs: Math.max(0, s.inMs ?? 0) / (s.speed && s.speed > 0 ? s.speed : 1) } }),
      ...speedOf(s.speed),
      ...visualExtras(s),
      ...(s.ownAudio ? { ownAudio: true } : {}),
      ...audioExtras(s),
      ...metaFields(s.meta),
    });
  }

  /* A video's own sound is also reported as a sound. It is not a clip of its own: drawn, it would overlap the video
     exactly, the track would spread into two rows with the same badge. It is skipped and the video marked "has sound"
     (its audio band draws the waveform).

     Matching by loc alone is not enough: right after a drop the film is evaluated before every clip carries its loc,
     and an unmatched sound would show as an extra audio track for a second. So a sound with no place in film.html, on
     the same file over exactly the same span as a video, is that video's sound. */
  const videoSpans = new Map<string, TimelineFilm['videos'][number][]>();
  if (film.sounds.some((s) => !s.loc)) {
    for (const v of mainVideos) {
      if (!v.track || v.durMs <= 0) continue;
      const list = videoSpans.get(v.src) ?? [];
      list.push(v);
      videoSpans.set(v.src, list);
    }
    for (const list of videoSpans.values()) list.sort((a, b) => a.startMs - b.startMs);
  }
  /* a video's own sound stays with its clip */
  const ownAudioOf = (s: TimelineFilm['sounds'][number]): boolean => {
    if (s.loc && videoLocs.has(s.loc)) return true;
    /* a sound that is a clip of film.html is one of its own, even of a video's file at the video's very seconds (its
       sound taken apart from the picture) */
    if (s.loc) return false;
    const spans = videoSpans.get(s.src);
    if (!spans) return false;
    let lo = 0, hi = spans.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (s.startMs - spans[mid]!.startMs > 2) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < spans.length; i++) {
      const span = spans[i]!;
      if (span.startMs - s.startMs > 2) break;
      if (Math.abs(span.durMs - s.durMs) <= 2) return true;
    }
    return false;
  };
  const videoHasOwnAudio = new Set<string>();
  for (const s of film.sounds) {
    if (ownAudioOf(s)) videoHasOwnAudio.add(`${s.src}@${Math.round(s.startMs)}`);
  }

  for (const v of mainVideos) {
    if (!v.track || v.durMs <= 0) continue;
    claim(v.track.index, v.clipId);
    const size = v.loc ? sceneSize.get(v.loc) : undefined;
    take(v.track).blocks.push(named(videoBlockOf(
      size ? { ...v, size } : v,
      v.loc ? sceneAnchor.get(v.loc) : undefined,
      videoHasOwnAudio.has(`${v.src}@${Math.round(v.startMs)}`),
    )));
  }

  for (const s of film.sounds) {
    if (!s.track || !Number.isFinite(s.durMs) || s.durMs <= 0) continue;
    if (ownAudioOf(s)) continue;
    claim(s.track.index, s.clipId);
    take(s.track).blocks.push(named(soundBlockOf(s)));
  }

  /*
   * film.html and the evaluated lists can be two versions apart: an edit applies to film.html at once (inserting a
   * track shifts every index after it) while the evaluation catches up later. Read by the old indexes, every row would
   * wear the name of the track above it, and the empty-track pass below would add one more row.
   *
   * Clips know which film.html clip they are (the id is stable), so each row is pinned to film.html's current index by
   * them. Rows without a known clip keep their index; when both sides agree this changes nothing.
   */
  const docIndexOfClip = new Map<string, number>();
  docTracksOf(film.doc).forEach((t, i) => {
    const clips = Array.isArray(t.clips) ? t.clips : [];
    for (const c of clips) {
      const id = c && typeof c === 'object' ? (c as { id?: unknown }).id : null;
      if (typeof id === 'string' && id && !docIndexOfClip.has(id)) docIndexOfClip.set(id, i);
    }
  });
  if (docIndexOfClip.size) {
    const moved = [...byIndex.entries()].map(([index, row]) => {
      const real = (claimed.get(index) ?? [])
        .map((id) => docIndexOfClip.get(id))
        .find((i) => i != null);
      return [real ?? index, row] as const;
    });
    byIndex.clear();
    for (const [index, row] of moved) {
      const there = byIndex.get(index);
      if (!there) {
        byIndex.set(index, row);
        continue;
      }
      /* two rows pinned to one track (a clip just moved here, the old row still reported): one row, no clip lost */
      there.blocks.push(...row.blocks);
      if (row.hidden) there.hidden = true;
      if (row.muted) there.muted = true;
      if (row.locked) there.locked = true;
    }
  }

  /* tracks with no evaluated clip (clips: []) are still on film.html, and drawn so things can be dragged onto them;
     a track just opened by a drop comes in here too, so the drop's placeholder joins it (see withPendingBlocks) */
  for (const [index, t] of docTracksOf(film.doc).entries()) {
    if (byIndex.has(index)) continue;
    const kind = docTrackKind(t);
    const captions = captionsOf(t);
    byIndex.set(index, {
      name: captions?.label ?? kind,
      kind: captions ? 'mg' : kind,
      blocks: [],
      ...(captions ? { captions } : {}),
      ...(t.hidden ? { hidden: true } : {}),
      ...(t.muted ? { muted: true } : {}),
      ...(t.locked ? { locked: true } : {}),
    });
  }

  const add = (
    lane: string,
    role: FilmLaneRole,
    kind: TimelineLaneKind,
    blocks: Block[],
    name?: string | null,
    docIndex?: number,
    flags?: { hidden?: boolean; muted?: boolean; locked?: boolean; incomplete?: boolean; captions?: { src: string; label?: string } },
  ): void => {
    const hidden = Boolean(flags?.hidden);
    const muted = Boolean(flags?.muted);
    const locked = Boolean(flags?.locked);
    trimEnds(blocks);
    const painted = blocks.map((b) => {
      const label = b.clipId ? labels.get(b.clipId) : undefined;
      return { ...b, ...(hidden ? { off: true } : {}), ...(b.clipId && disabled.has(b.clipId) ? { disabled: true, off: true } : {}), ...(label ? { label } : {}) };
    });
    const layers = layered(painted);
    /* an empty track still takes a row: rows split on overlap, no clips is not no track */
    if (!layers.length) layers.push([]);
    for (const [i, row] of layers.entries()) {
      tracks.push({
        lane: i ? `${lane}#${i + 1}` : lane,
        role,
        index: i + 1,
        name: name == null || name === '' ? null : (i ? `${name} ${i + 1}` : name),
        kind,
        ...(docIndex != null ? { docIndex } : {}),
        muted,
        hidden,
        locked,
        ...(flags?.incomplete ? { incomplete: true } : {}),
        ...(flags?.captions ? { captions: flags.captions } : {}),
        ...(row.length && row.every((b) => b.words != null) ? { text: true } : {}),
        ...(row.length && row.some((b) => b.words == null) && row.every((b) => b.src?.startsWith(LIBRARY_PAGES)) ? { overlay: true } : {}),
        blocks: row,
      });
    }
  };

  const rows = [...byIndex.entries()].sort((a, b) => a[0] - b[0]);
  /* nothing at all: no rows, so the timeline shows its "drag assets here" state instead of dead rows (with length 0
     every gesture is off). Partly empty tracks are drawn: they are where things get dropped. */
  if (rows.every(([, row]) => row.blocks.length === 0 && !row.captions)) return [];
  const docTracks = docTracksOf(film.doc);
  for (const [index, row] of rows) {
    const drawn = new Set(row.blocks.map((b) => b.clipId));
    const docClips = docTracks[index]?.clips;
    const incomplete = Array.isArray(docClips) && docClips.some((c) => {
      const id = (c as { id?: unknown } | null)?.id;
      return typeof id === 'string' && !drawn.has(id);
    });
    const role: FilmLaneRole = row.kind === 'mg' || row.kind === 'video' ? row.kind : 'audio';
    add(
      `doc-${index}`,
      role,
      role === 'audio' ? 'audio' : 'visual',
      row.blocks,
      row.name || row.kind,
      index,
      {
        hidden: row.hidden,
        muted: row.muted,
        locked: row.locked,
        incomplete,
        ...(row.captions ? { captions: row.captions } : {}),
      },
    );
  }

  /* badges last, per drawn row top to bottom (see badgeRows); the main track marked (the lowest picture track) */
  const badged = badgeRows(tracks);
  const pictures = badged.filter((r) => r.role !== 'audio' && r.docIndex != null && !r.captions && !r.text).map((r) => r.docIndex!);
  const main = pictures.length ? Math.max(...pictures) : null;
  return main == null ? badged : badged.map((r) => (r.docIndex === main ? { ...r, main: true } : r));
}

/**
 * The name shown on a clip without an id (a row not on film.html): the file name with its extension
 * (`assets/videos/opening.mp4` → `opening.mp4`). A clip on film.html is shown by its id, which names it in the film.
 */
/**
 * The name a clip was given in Studio (`data-name`, the timeline's Rename), else the preset of the person's own it came
 * in as (`data-preset`, a compound clip); null when it is called by its file.
 */
export function ownName(clip: Record<string, unknown> | undefined): string | null {
  const attrs = clip?.attrs as Record<string, unknown> | undefined;
  for (const key of ['data-name', 'data-preset']) {
    const v = attrs?.[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

function nameOf(path: string): string {
  return path.split('/').pop() ?? path;
}


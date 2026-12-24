/**
 * A film's canvas: the sizes it may have, a shape with its short side kept (`canvasFor`), and the shape of the film's own
 * footage ("Fit (original)", `originalShape`), which a film with nothing on it takes from the first picture put on it
 * (`canvasOfFirst`), whoever puts it there: the edit, or the Library beside a film (lib/film-trying).
 */
import { DEFAULT_STAGE } from '../../lib/film-doc.mjs';
import { filmSrcKind } from './film.ts';
import { customFilmFrame, FILM_FRAME_IDS, FRAME_RATIO_LIMIT, frameRatioOf, type FilmFrameId } from './film-frame.ts';

type Size = { w: number; h: number };

/**
 * A canvas's sides, in px: a long side up to 16384, so a wall of screens at an event fits at 1080 high (8640 × 1080,
 * 10800 × 1080 at 10:1), standing up too (#723).
 */
export const CANVAS_SIDE = { min: 16, max: 16384 } as const;
/** The most pixels a canvas holds: an 8192 × 8192 square's, the largest one before its sides went past 8192. */
export const CANVAS_AREA_MAX = 8192 * 8192;
/** How far from square a canvas may be, either way: as far as a frame (1:10 to 10:1). */
const CANVAS_STRETCH = FRAME_RATIO_LIMIT;

/**
 * A canvas `side` (its width or height) of `n` px, the other side kept: whole even px within CANVAS_SIDE and
 * CANVAS_AREA_MAX, and no more than 10 times the other side or less than a tenth of it.
 */
export function canvasSide(n: number, other: number): number {
  const lo = Math.max(CANVAS_SIDE.min, other / CANVAS_STRETCH);
  const hi = Math.min(CANVAS_SIDE.max, other * CANVAS_STRETCH, CANVAS_AREA_MAX / other);
  return Math.min(Math.floor(hi / 2) * 2, Math.max(Math.ceil(lo / 2) * 2, Math.round(n / 2) * 2));
}

/**
 * A canvas `w` × `h` in even px (H.264 samples chroma in 2×2 blocks and refuses odd dimensions), made smaller whole,
 * its shape kept, when a side is past CANVAS_SIDE or its pixels past CANVAS_AREA_MAX.
 */
function within(w: number, h: number): Size {
  const k = Math.min(1, CANVAS_SIDE.max / w, CANVAS_SIDE.max / h, Math.sqrt(CANVAS_AREA_MAX / (w * h)));
  const even = (n: number) => Math.max(2, (k < 1 ? Math.floor(n * k / 2) : Math.round(n / 2)) * 2);
  return { w: even(w), h: even(h) };
}

/** The canvas in another shape, its short side kept (a typed size is taken as it is elsewhere). */
export function canvasFor(stage: Size, frame: FilmFrameId): Size {
  const ratio = frame === 'native' ? null : frameRatioOf(frame);
  if (ratio == null) return within(stage.w, stage.h);
  const short = Math.min(stage.w, stage.h);
  return ratio >= 1 ? within(short * ratio, short) : within(short, short / ratio);
}

/** Whether the stage has this ratio: its width within 2 px of it (a size made from a ratio is rounded to even px). */
export const shaped = (stage: Size, ratio: number) => Math.abs(stage.w - stage.h * ratio) <= 2;

/**
 * The canvas's "Fit (original)" shape: the first picture's own (`original`), by its name when it is within 1% of one
 * (1920 × 1088 is 16:9), 16:9 while there is none; null when it is past 1:10 or 10:1. And whether the stage has it now.
 */
export function originalShape(stage: Size, original: Size | null): { frame: FilmFrameId | null; current: boolean } {
  const ratio = original ? original.w / original.h : 16 / 9;
  const named = FILM_FRAME_IDS.find((id) => id !== 'native' && Math.abs(ratio / frameRatioOf(id)! - 1) < 0.01);
  const frame = named ?? (original ? customFilmFrame(original.w, original.h) : null);
  return { frame, current: Boolean(frame && shaped(stage, frameRatioOf(frame)!)) };
}

/**
 * What a person picked for a project's canvas while Studio is open, by the project's id: a shape or a size by its name,
 * which its footage may have too (16:9 picked is not "Fit (original)"). Nothing picked: it fits its footage.
 */
export const canvasPicked = new Map<string, { shape?: string; size?: string }>();

/**
 * The canvas of a film that fits its footage, as its first picture (`own` in size) is put on it: that picture's shape,
 * the short side kept. Null: it stays as it is, which it does when another shape was picked, or written in the film.
 */
export function canvasOfFirst(stage: Size, own: Size, picked?: string): Size | null {
  if (picked ? picked !== 'original' : !shaped(stage, 16 / 9)) return null;
  const { frame, current } = originalShape(stage, own);
  return frame && !current ? canvasFor(stage, frame) : null;
}

/** The same for a project's film, nothing being seen in it yet (what is only heard has no shape). */
export function canvasOfFilm(projectId: string, film: { stage?: Size | null | undefined; tracks: readonly { clips: readonly { src: string; sound?: unknown }[] }[] } | null, own: Size): Size | null {
  if (film?.tracks.some((track) => track.clips.some((clip) => !clip.sound && filmSrcKind(clip.src) !== 'sound'))) return null;
  return canvasOfFirst(film?.stage ?? DEFAULT_STAGE, own, canvasPicked.get(projectId)?.shape);
}

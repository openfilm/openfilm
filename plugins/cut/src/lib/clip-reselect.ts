/**
 * Reselect part (a slip edit): which part of its file a clip on the
 * timeline plays, picked again on the whole file, the clip keeping its place and its length. The window is as long
 * as the part the clip plays (its length on the film × its speed); a reversed clip's window is picked the same way and
 * still plays backward.
 *
 * It is the slip edit (lib/timeline-edit planEdges `slip`): `#t=start,end` written again, nothing new in film.html.
 * The clips linked to it that play the same file (the sound taken off it) slip along, so the picture and its sound
 * stay together; clips riding on it (titles over it) stay where they are on the film.
 */
import {
  compoundFolder, filmSrcIsPage, filmSrcIsStill, linkedIds, planEdges, type EditModel, type EditPlan, type TimelineBlock,
} from '@openfilm/film/page';

/** Whether a clip has a part of its file to pick: `ok`; `whole` (it plays the whole file, nothing else to pick); null (no time of its own to pick: a picture, a page, words). */
export type Reselectable = 'ok' | 'whole' | null;

/** The kinds that play a part of a file: a video and the sounds. */
const TIMED = new Set<TimelineBlock['kind']>(['video', 'voice', 'sfx', 'music']);

/** Less than this left over (source ms) is no other part to pick: under a frame. */
const ROOM_MS = 1;

/**
 * The part of the file a clip plays now, as the dialog draws it, in source ms on the file's own time (earliest
 * first, a reversed clip's too): where it starts, how long it is, and how long the file is.
 */
export interface ReselectWindow {
  inMs: number;
  spanMs: number;
  totalMs: number;
  speed: number;
  reverse: boolean;
}

/** The part the clip plays now; null for a clip with no part of a file to pick. */
export function reselectWindow(block: TimelineBlock): ReselectWindow | null {
  if (!block.clipId || !block.loc || block.cue || !TIMED.has(block.kind) || !block.src) return null;
  if (filmSrcIsStill(block.src) || filmSrcIsPage(block.src) || compoundFolder(block.src)) return null;
  const from = block.anchor?.trimFrom;
  if (from == null || block.anchor?.still || block.anchor?.resize !== 'end') return null;
  const totalMs = block.sourceDurMs;
  if (!(totalMs != null && totalMs > 0)) return null;
  const speed = block.speed && block.speed > 0 ? block.speed : 1;
  const inMs = Math.max(0, from * 1000);
  const spanMs = Math.max(0, Math.min((block.endMs - block.startMs) * speed, totalMs - inMs));
  return { inMs, spanMs, totalMs, speed, reverse: block.reverse === true };
}

/** Whether Reselect part is offered for a clip, and whether there is anything else to pick. */
export function reselectable(block: TimelineBlock): Reselectable {
  const w = reselectWindow(block);
  if (!w) return null;
  return w.totalMs - w.spanMs < ROOM_MS ? 'whole' : 'ok';
}

/**
 * The clips that move with it: itself, and those linked to it that play the same file (its sound taken off it), so
 * they stay in sync. A clip linked to it that plays something else (another file, a picture, a page) stays: it has
 * no part of this file, and its own room would hold this one back.
 */
export function reselectIds(model: EditModel, clipId: string, srcOf: (id: string) => string | undefined): string[] {
  const src = srcOf(clipId);
  const clips = new Map(model.flatMap((t) => t.clips.map((c) => [c.id, c] as const)));
  return linkedIds(model, [clipId]).filter((id) => id === clipId || (srcOf(id) === src && !clips.get(id)?.still));
}

/** The in point (source ms) a slip of `deltaMs` of film gives the clip: dragged right, earlier frames come in. */
const inAfter = (w: ReselectWindow, deltaMs: number) => w.inMs + (w.reverse ? deltaMs : -deltaMs) * w.speed;

/**
 * How far the window can go, as in points (source ms): within the file, and within what every clip moving along
 * allows (their own files); none on a locked track.
 */
export function reselectBounds(model: EditModel, ids: readonly string[], w: ReselectWindow): { minMs: number; maxMs: number } {
  const moves = ids.map((id) => ({ id, kind: 'slip' as const }));
  const lo = planEdges(model, moves, -Number.MAX_SAFE_INTEGER).deltaMs;
  const hi = planEdges(model, moves, Number.MAX_SAFE_INTEGER).deltaMs;
  const a = inAfter(w, lo);
  const b = inAfter(w, hi);
  return { minMs: Math.max(0, Math.min(a, b)), maxMs: Math.min(w.totalMs - w.spanMs, Math.max(a, b)) };
}

/**
 * The window at `inMs`, on the clip's frame grid (a frame of the film is `speed` frames' worth of the file, as the
 * inspector's source bar moves) and inside `bounds`.
 */
export function placeWindow(w: ReselectWindow, bounds: { minMs: number; maxMs: number }, inMs: number, frameMs: number): number {
  const step = frameMs * w.speed;
  const snapped = step > 0 ? w.inMs + Math.round((inMs - w.inMs) / step) * step : inMs;
  return Math.min(bounds.maxMs, Math.max(bounds.minMs, snapped));
}

/**
 * The edit that makes the clip (and `ids`, the clips moving with it) play from `inMs` of its file: its place and
 * length unchanged. Null when nothing changes (the same part, or a locked track).
 */
export function planReselect(model: EditModel, ids: readonly string[], w: ReselectWindow, inMs: number): EditPlan | null {
  const deltaMs = ((inMs - w.inMs) / w.speed) * (w.reverse ? 1 : -1);
  if (Math.abs(deltaMs) < 0.5) return null;
  const plan = planEdges(model, ids.map((id) => ({ id, kind: 'slip' as const })), deltaMs);
  return plan.ops.length ? plan : null;
}

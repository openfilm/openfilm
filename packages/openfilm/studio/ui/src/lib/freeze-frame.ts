/**
 * Freeze frame: the frame of a video clip under the playhead, made a still (studio/server/files.mjs freezeFrame) and
 * put in at the playhead on the clip's track: an insert cuts the video there and what follows on that track moves on
 * by the still's length (with linkage, what rides on the main track along); an overwrite has the still
 * cover that much of the video after the playhead. The still looks as the video does (its box, class and style).
 */
import type { Clip, Op } from '../api.ts';
import { planRoom, type EditMode, type EditModel, type Switches } from './timeline-edit.ts';
import { snapToFrame } from './timecode.ts';
import type { TimelineBlock } from './timeline-layout';

/** How long a freeze frame lasts: 3 s. */
export const FREEZE_MS = 3000;

/** The moment of the clip's file the playhead is on (ms), or null when the playhead is not on the clip. */
export function freezeSourceMs(block: Pick<TimelineBlock, 'startMs' | 'endMs' | 'inMs' | 'speed' | 'reverse'>, atMs: number): number | null {
  if (!(atMs >= block.startMs && atMs < block.endMs)) return null;
  const offset = block.reverse ? block.endMs - atMs : atMs - block.startMs;
  const sourceMs = Math.round((block.inMs ?? 0) + offset * (block.speed ?? 1));
  return block.reverse && atMs === block.startMs ? Math.max(0, sourceMs - 1) : sourceMs;
}

export interface FreezeSpec extends Partial<Switches> {
  /** The video clip, as film.html has it. */
  clip: Clip;
  /** Its track (film.html index). */
  track: number;
  /** The playhead. */
  atMs: number;
  /** The still made of its frame (a project path). */
  still: string;
  mode: EditMode;
  durMs?: number;
}

/** The edit: the still in at the playhead, and room made for it. Null when the track is locked. */
export function planFreeze(model: EditModel, spec: FreezeSpec): Op[] | null {
  if (model.find((t) => t.index === spec.track)?.locked) return null;
  const startMs = Math.max(0, snapToFrame(spec.atMs));
  const durMs = spec.durMs ?? FREEZE_MS;
  const { box, class: cls, style } = spec.clip;
  const still: Partial<Clip> & { src: string } = {
    src: spec.still,
    time: [0, durMs / 1000],
    ...(box ? { box } : {}),
    ...(cls ? { class: cls } : {}),
    ...(style ? { style } : {}),
  };
  const room = planRoom(model, [{ track: spec.track, startMs, endMs: startMs + durMs }], { mode: spec.mode, magnet: spec.magnet, linkage: spec.linkage });
  return [{ op: 'insert', clip: still, at: Math.round(startMs) / 1000, track: spec.track }, ...room.ops];
}

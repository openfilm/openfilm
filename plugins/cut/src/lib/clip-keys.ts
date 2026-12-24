/**
 * The keyframes of the clips in hand, as a section of the inspector whose properties move by them (a mask's, a color's)
 * is given them: read, and written with the clip's look as one change.
 */
import type { Motion } from '@openfilm/film/page';
import type { LookSet } from './look.ts';

/** One clip's: what moves is seen, and changed, where the playhead is. */
export interface ClipKeys {
  motion: Motion;
  /** The playhead, s of the clip; null: it is not on it. */
  at: number | null;
  frame: number;
  /** The clip's keyframes written, and `set` of its style with them, as one change. */
  commit(motion: Motion, set: LookSet): void;
  onSeek(s: number): void;
}

/** Several clips', in the order they are in hand: what is changed of them together is for all of each one's move. */
export interface ClipsKeys {
  motions: readonly Motion[];
  commit(changes: readonly { motion: Motion; set: LookSet }[]): void;
}

/**
 * A saved group of clips (a template of the Library, several clips a person kept as one) as a film of its own: what a
 * compound clip of it plays, laid out for the picture it goes into, its music under it.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import type { SavedGroupClip } from 'openfilm/studio';
import { mapClipSources } from '../../lib/film-doc.mjs';
import { placedGroup } from '../../lib/placed-group.mjs';
import { PARTS, srcInto } from '../../server/compound.mjs';
import { applyOps, type FilmValue } from '../../server/ops.mjs';
import { groupInsertOps } from './saved-insert.ts';

/** On a compound clip made of clips a person kept as one: the name they are kept by. */
export const PRESET_ATTR = 'data-preset';

const round = (secs: number) => Math.round(secs * 1000) / 1000;

/** How long clips run on a film's time: to the last one's end. */
export function filmLength(tracks: readonly { clips: readonly { at?: number | undefined; time?: readonly number[] | undefined }[] }[]): number {
  return round(Math.max(0, ...tracks.flatMap((track) => track.clips.map((c) => (c.at ?? 0) + ((c.time?.[1] ?? 0) - (c.time?.[0] ?? 0))))));
}

/** A template's music under all of it (`ofMs` long, the song `ms`), fading out at its end. */
export function tuneUnder(src: string, ofMs: number, ms = Infinity): SavedGroupClip {
  const len = Math.min(ofMs, ms) / 1000;
  /* past every track of the group: a new track there goes last (ops.mjs) */
  return { track: 1000, at: 0, clip: { src, time: [0, len], overrides: [{ fade: [0, Math.min(1.5, len / 3)] }] } };
}

/**
 * The film a group of clips makes on a `stage`, to be kept in a folder under parts/ (`name`: whichever, they are all as
 * deep), and how long it is, in seconds.
 */
export function groupFilm(clips: readonly SavedGroupClip[], stage: { w: number; h: number }, name: string, { keyframes, tune }: { keyframes?: Record<string, string> | undefined; tune?: SavedGroupClip | null | undefined } = {}): { film: FilmValue; length: number } {
  const laid = [...placedGroup(clips, stage), ...(tune ? [tune] : [])].map((c) => ({ ...c, clip: mapClipSources({ ...c.clip, src: String(c.clip.src) }, (src) => srcInto(src, `${PARTS}/${name}`)) }));
  const film = applyOps({ stage: { ...stage }, tracks: [] } as unknown as FilmValue, groupInsertOps(laid, 0, 0, [], keyframes) as never) as FilmValue;
  return { film, length: filmLength(film.tracks as never) };
}

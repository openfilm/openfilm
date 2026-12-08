/**
 * A clip's volume on the timeline: a thin line across its sound, dragged up or down. The top of the sound's area is
 * the loudest a clip goes (500%, lib/loudness), the bottom silence; as is, it sits a little above the middle.
 *
 * The line goes by a fader's taper, the cube root of the volume: the levels people set most (−20 dB to 0) take most
 * of the height. It writes what the inspector's Volume writes (`volume` in film.html, `gainDb` otherwise), on its
 * 0.1 dB steps: one edit, one undo step.
 *
 * Pure: the timeline draws a drag's line from here while the hand is on it, and writes it on release.
 */
import { backwardsEase, clipVolumeKeys, filmGainDbToVolume, filmSrcIsStill, filmVolumeToGainDb, levelAt, parseFilmDocLoc, type VolumeEase } from '@openfilm/film/page';
import type { ClipEdit } from './film-clip-edits.ts';
import { dbToVolume, VOLUME_MAX, volumeToDb } from './loudness.ts';

/** Within this many px of where the volume as is sits, the line lets go at it. */
const SNAP_PX = 2;

/** A clip as its volume line sees it. */
export interface VolumeClip {
  kind: string;
  loc?: string;
  volume?: number;
  gainDb?: number;
  ownAudio?: boolean;
}

/** A video clip whose sound can be taken off it onto a track of its own: footage in film.html, not a picture. */
export function canDetachAudio(block: { kind: string; clipId?: string; src?: string }): boolean {
  return block.kind === 'video' && Boolean(block.clipId) && !(block.src && filmSrcIsStill(block.src));
}

/** One of those with a sound to take off: its own, not muted. */
export function hasSoundToDetach(block: { kind: string; clipId?: string; src?: string; ownAudio?: boolean; silent?: boolean }): boolean {
  return canDetachAudio(block) && Boolean(block.ownAudio) && !block.silent;
}

/** Whether a clip has a volume: sounds always, a video when it carries its own sound (a page has none). */
export function hasVolume(clip: VolumeClip): boolean {
  return clip.kind === 'voice' || clip.kind === 'sfx' || clip.kind === 'music' || (clip.kind === 'video' && Boolean(clip.ownAudio));
}

/** A clip's linear volume (1 as is): film.html's `volume`, or a code-shaped film's `gainDb`. */
export function volumeOf(clip: VolumeClip): number {
  return clip.volume ?? filmGainDbToVolume(clip.gainDb ?? 0);
}

/** Where the line sits for `volume`: px down from the top of the sound's area, `areaPx` high. */
export function volumeLineY(volume: number, areaPx: number): number {
  return areaPx * (1 - Math.cbrt(Math.min(VOLUME_MAX, Math.max(0, volume)) / VOLUME_MAX));
}

/** The volume of the line at `y` (as volumeLineY), on the inspector's 0.1 dB steps; near as is, exactly as is. */
export function volumeAtLineY(y: number, areaPx: number): number {
  if (!(areaPx > 0)) return 1;
  const at = Math.max(0, Math.min(areaPx, y));
  if (Math.abs(at - volumeLineY(1, areaPx)) <= SNAP_PX) return 1;
  return dbToVolume(volumeToDb(VOLUME_MAX * (1 - at / areaPx) ** 3));
}

/** A volume as the line's label says it: `0.0 dB` as is, `−6.0 dB`, `+3.5 dB`, `−∞ dB` silent. */
export function volumeText(volume: number): string {
  if (!(volume > 0)) return '−∞ dB';
  const db = volumeToDb(volume);
  return `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(1)} dB`;
}

/** The edit that gives a clip `volume`, as the inspector's Volume writes it; null when it has it already. */
export function volumeEdit(clip: VolumeClip, volume: number): ClipEdit | null {
  if (!clip.loc || !hasVolume(clip)) return null;
  const v = Math.round(volume * 1000) / 1000;
  if (v === Math.round(volumeOf(clip) * 1000) / 1000) return null;
  if (parseFilmDocLoc(clip.loc) != null) return { loc: clip.loc, prop: 'volume', value: v };
  return { loc: clip.loc, prop: 'gainDb', value: filmVolumeToGainDb(v) ?? null };
}

/* ── volume over time: points on the line (film.html's own entry `volume`, SPEC §1) ── */

/**
 * A clip's volume points as film.html keeps them: `[second of its file, level]`, in order of that time, and the curve
 * of the stretch to the next when it is not linear (`ease-in`, `ease-out`, `ease-in-out`: as the file plays forward).
 * The level is the clip's own, times its `volume` (Cut writes points with `volume` at 1: the first point takes the
 * clip's volume).
 */
export type VolumeKey = readonly [number, number, VolumeEase?];
export type VolumeKeys = readonly VolumeKey[];
/** A point as it is written. */
type Point = [number, number, VolumeEase?];
const point = (x: number, v: number, ease?: VolumeEase): Point => (ease ? [x, v, ease] : [x, v]);

/** A clip's points from its film.html row, or null without any. */
export function volumeKeysOf(clip: { overrides?: readonly unknown[] } | null | undefined): Point[] | null {
  return clipVolumeKeys(clip);
}

/** A clip as its points sit on it: where it is on the film, and the part of its file it plays. */
export interface KeyedClip { startMs: number; endMs: number; inMs?: number; speed?: number; reverse?: boolean }

/** Milliseconds into the clip on the film where the second `s` of its file plays (backwards when reversed). */
export function keyMs(clip: KeyedClip, s: number): number {
  const speed = clip.speed ?? 1, inMs = clip.inMs ?? 0;
  const ms = (s * 1000 - inMs) / speed;
  return clip.reverse ? clip.endMs - clip.startMs - ms : ms;
}

/** The second of its file the clip plays `ms` into it on the film (keyMs's inverse), to the millisecond. */
export function keySec(clip: KeyedClip, ms: number): number {
  const speed = clip.speed ?? 1, inMs = clip.inMs ?? 0;
  const at = clip.reverse ? clip.endMs - clip.startMs - ms : ms;
  return Math.round(inMs + at * speed) / 1000;
}

/**
 * A point as the clip shows it: ms into it on the film, its level, which of film.html's points it is, and the curve
 * of the stretch after it along the clip (none: linear; a reversed clip hears its file's stretch before it, backwards).
 */
export interface ClipKey { ms: number; level: number; i: number; ease?: VolumeEase }

/** A clip's points as it shows them, in order along it (a reversed clip's last point first). */
export function clipKeys(keys: VolumeKeys | null | undefined, clip: KeyedClip): ClipKey[] {
  const all = keys ?? [];
  return all.map(([s, level, ease], i) => {
    const after = clip.reverse ? backwardsEase(all[i - 1]?.[2]) : ease;
    return { ms: keyMs(clip, s), level, i, ...(after ? { ease: after } : {}) };
  }).sort((a, b) => a.ms - b.ms);
}

/** The level of a clip's points `ms` into it (1 without any): as it is heard (film-doc levelAt). */
export function keyLevelAt(keys: readonly ClipKey[], ms: number): number {
  return keys.length ? levelAt(keys.map((k) => point(k.ms, k.level, k.ease)), ms) : 1;
}

/* ── a point's curve: the stretch after it along the clip, as its menu sets it ── */

/** How the stretch after a point goes: Ease In starts it slow, Ease Out ends it slow, Ease both, Linear neither. */
export type VolumeCurve = 'linear' | VolumeEase;

/**
 * Which of film.html's points holds the curve of the stretch after the `i`th along the clip: itself (its file's
 * stretch to the next), or on a reversed clip the one before it in its file (heard backwards). Null: none comes after.
 */
function curveHolder(keys: VolumeKeys, clip: KeyedClip, i: number): number | null {
  const at = clip.reverse ? i - 1 : i;
  return at >= 0 && at < keys.length - 1 ? at : null;
}

/** The curve of the stretch after the `i`th point along the clip (Linear when nothing comes after it). */
export function curveAfter(keys: VolumeKeys, clip: KeyedClip, i: number): VolumeCurve {
  const at = curveHolder(keys, clip, i);
  const ease = at == null ? undefined : keys[at]![2];
  return (clip.reverse ? backwardsEase(ease) : ease) ?? 'linear';
}

/** The points with the stretch after the `i`th along the clip given `curve` (a last point has none: as they were). */
export function withCurve(keys: VolumeKeys, clip: KeyedClip, i: number, curve: VolumeCurve): Point[] {
  const at = curveHolder(keys, clip, i);
  const ease = curve === 'linear' ? undefined : clip.reverse ? backwardsEase(curve) : curve;
  return keys.map(([x, v, e], k) => point(x, v, k === at ? ease : e));
}

/** A point copied: its level as heard (times its clip's volume), and the curve after it. */
export interface CopiedVolumeKey { heard: number; curve: VolumeCurve }

/** The `i`th point copied (null: no such point). */
export function copiedVolumeKey(keys: VolumeKeys, clip: KeyedClip & VolumeClip, i: number): CopiedVolumeKey | null {
  const k = keys[i];
  return k ? { heard: volumeOf(clip) * k[1], curve: curveAfter(keys, clip, i) } : null;
}

/** A copied point pasted `ms` into a clip: as loud as it was heard, its curve after it (one within half a frame replaced). */
export function pastedVolumeKey(keys: VolumeKeys | null | undefined, clip: KeyedClip & VolumeClip, ms: number, copied: CopiedVolumeKey, frameMs: number): { keys: Point[]; i: number } {
  const per = volumeOf(clip) > 0 ? volumeOf(clip) : 1;
  const added = withKeyAt(keys, clip, ms, copied.heard / per, frameMs);
  const s = keySec(clip, ms);
  const i = added.findIndex(([x]) => x === s);
  return { keys: withCurve(added, clip, i, copied.curve), i };
}

/** A level to the ten-thousandth, as film.html keeps it. */
const level4 = (v: number) => Math.round(Math.max(0, v) * 1e4) / 1e4;

/**
 * The points with one added `ms` into the clip at `level` (the point within `frameMs / 2` of it changed instead), in
 * order of the file's time.
 */
export function withKeyAt(keys: VolumeKeys | null | undefined, clip: KeyedClip, ms: number, level: number, frameMs: number): Point[] {
  const s = keySec(clip, ms);
  const near = Math.max((frameMs / 2 / 1000) * (clip.speed ?? 1), 0.0005);
  /* one there already is changed: its curve stays */
  const was = (keys ?? []).find(([x]) => Math.abs(x - s) < near);
  const rest = (keys ?? []).filter(([x]) => Math.abs(x - s) >= near);
  return [...rest.map(([x, v, e]) => point(x, v, e)), point(s, level4(level), was?.[2])].sort((a, b) => a[0] - b[0]);
}

/** The points without the `i`th of film.html's; null when none is left. */
export function withoutKey(keys: VolumeKeys, i: number): Point[] | null {
  const rest = keys.filter((_, k) => k !== i).map(([x, v, e]) => point(x, v, e));
  return rest.length ? rest : null;
}

/**
 * The `i`th point moved to `ms` into the clip at `level`: never onto or past the points beside it along the clip (a
 * millisecond of its file short of them), nor off the clip.
 */
export function movedKey(keys: VolumeKeys, clip: KeyedClip, i: number, ms: number, level: number): Point[] {
  const shown = clipKeys(keys, clip);
  const at = shown.findIndex((k) => k.i === i);
  const lenMs = clip.endMs - clip.startMs;
  const gap = 1 / (clip.speed ?? 1);
  const lo = at > 0 ? shown[at - 1]!.ms + gap : 0;
  const hi = at < shown.length - 1 ? shown[at + 1]!.ms - gap : lenMs;
  const s = keySec(clip, Math.max(Math.min(lo, hi), Math.min(Math.max(lo, hi), ms)));
  const next = keys.map(([x, v, e], k) => (k === i ? point(s, level4(level), e) : point(x, v, e)));
  return next.sort((a, b) => a[0] - b[0]);
}

/**
 * Which points a press on the line `ms` into the clip takes: the two the stretch is between, or the first before it
 * and the last after it (the line holds their level there). Indices into film.html's points.
 */
export function segmentKeys(keys: readonly ClipKey[], ms: number): number[] {
  if (!keys.length) return [];
  const after = keys.findIndex((k) => k.ms > ms);
  if (after === 0) return [keys[0]!.i];
  if (after < 0) return [keys[keys.length - 1]!.i];
  return [keys[after - 1]!.i, keys[after]!.i];
}

/** The points with some at other levels (by index into film.html's points). */
export function withLevels(keys: VolumeKeys, levels: ReadonlyMap<number, number>): Point[] {
  return keys.map(([x, v, e], i) => point(x, levels.has(i) ? level4(levels.get(i)!) : v, e));
}

/**
 * The edits that give a clip `keys` (null: none), one step: the points, and its `volume` folded in. A clip that gets
 * its first point keeps its volume in it (`volume` goes back to 1, so film.html reads as it sounds); one that loses
 * its last keeps the level `heard` (as heard where the playhead is), as its `volume`.
 */
export function volumeKeysEdits(clip: VolumeClip & { loc?: string }, had: VolumeKeys | null | undefined, keys: VolumeKeys | null, heard?: number): ClipEdit[] {
  if (!clip.loc || parseFilmDocLoc(clip.loc) == null || !hasVolume(clip)) return [];
  const edits: ClipEdit[] = [];
  const volume = volumeOf(clip);
  if (keys?.length) {
    const fold = !had?.length && volume !== 1 && volume > 0;
    const written = keys.map(([x, v, e]) => point(x, fold ? level4(v * volume) : v, e));
    edits.push({ loc: clip.loc, prop: 'volumeKeys', value: written });
    if (fold) edits.push({ loc: clip.loc, prop: 'volume', value: null });
  } else {
    edits.push({ loc: clip.loc, prop: 'volumeKeys', value: null });
    if (heard != null) {
      const v = Math.round(Math.max(0, heard) * 1000) / 1000;
      if (v !== Math.round(volume * 1000) / 1000) edits.push({ loc: clip.loc, prop: 'volume', value: v === 1 ? null : v });
    }
  }
  return edits;
}

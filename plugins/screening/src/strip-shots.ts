/**
 * What each picture along the strip is made of: the clips seen at its moment, one over another as the film lays them.
 * A page alone is quick to draw (a few tenths of a second), and a video's or a photo's picture is there already; the
 * whole film drawn at a moment opens every page of it and copies its footage, 5 to 30 seconds a picture, so the strip
 * never asks for that.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import { filmClipKind, filmSrcIsStill, isTextClip, overridesToken, type Clip } from '@openfilm/film/page';

/** A clip of the film where it plays (s), and whether it is seen or heard. */
export interface Block { clip: Clip; track: number; at: number; end: number; kind: 'picture' | 'sound' }

/** One clip's part of a picture on the strip. */
export interface StripShot {
  /** the file it is drawn from, and as what */
  path: string; kind: 'video' | 'still' | 'page';
  /** the moment of the file, ms, and the stretch of it the clip shows */
  ms: number; fromMs: number; toMs: number;
  /** a page over another clip: drawn on nothing, to be laid over it */
  clear: boolean;
  /** the changes made inside the page (Studio's), and the clip that has them */
  token: string; clip: string;
  /** its place on the picture, %; null: all of it */
  box: { left: number; top: number; width: number; height: number } | null;
}

/** The most clips a picture on the strip is laid of: its ground, and what is over it from the top down. */
const MOST = 4;
const FRAME_MS = 1000 / 30;

const fileOf = (src: string) => src.split('#')[0]!;
const fills = ({ box }: Clip, stage: { w: number; h: number }) => !box
  || ((box.x ?? 0) <= stage.w * 0.05 && (box.y ?? 0) <= stage.h * 0.05 && (box.w ?? 0) >= stage.w * 0.9 && (box.h ?? 0) >= stage.h * 0.9);

/** The moment of a clip's file shown at `t` s of the film, to the tenth of a second (`unit` ms), kept inside the clip. */
export function momentOf(b: Block, t: number, unit = 100): { ms: number; fromMs: number; toMs: number } {
  const from = b.clip.time?.[0] ?? 0;
  const speed = b.clip.speed && b.clip.speed > 0 ? b.clip.speed : 1;
  const to = b.clip.time?.[1] ?? from + (b.end - b.at) * speed;
  const sec = b.clip.reverse ? to - (t - b.at) * speed : from + (t - b.at) * speed;
  const fromMs = Math.round(from * 1000), toMs = Math.max(fromMs, Math.round(to * 1000) - 1);
  return { ms: Math.max(fromMs, Math.min(toMs, Math.round(Math.round((sec * 1000) / unit) * unit))), fromMs, toMs };
}

/**
 * The clips a picture at `t` s is laid of, the lowest first; `step`: the seconds it stands for. `picture`: the film's
 * pictures, the lowest track first. Words by themselves are left out: they are nothing at a strip's size.
 */
export function stripShotsAt(picture: readonly Block[], t: number, step: number, stage: { w: number; h: number }): StripShot[] {
  const here = picture.filter((b) => t >= b.at && t < b.end && !isTextClip(b.clip.src));
  let ground = 0;
  for (let i = here.length - 1; i >= 0; i--) {
    /* footage or a photo over the whole picture: nothing under it is seen */
    if (filmClipKind(here[i]!.clip) === 'video' && fills(here[i]!.clip, stage)) { ground = i; break; }
  }
  const seen = here.slice(ground);
  const kept = seen.length > MOST ? [seen[0]!, ...seen.slice(1 - MOST)] : seen;
  return kept.map((b, i) => {
    const path = fileOf(b.clip.src);
    const kind = filmClipKind(b.clip) === 'video' ? (filmSrcIsStill(path) ? 'still' : 'video') : 'page';
    const at = kind === 'still' ? { ms: 0, fromMs: 0, toMs: 0 } : momentOf(b, t, step < 0.1 ? FRAME_MS : 100);
    const { box } = b.clip;
    return {
      path, kind, ...at, clear: kind === 'page' && i > 0,
      token: kind === 'page' ? overridesToken(b.clip.overrides) : '', clip: b.clip.id,
      box: !box || fills(b.clip, stage) ? null : {
        left: ((box.x ?? 0) / stage.w) * 100, top: ((box.y ?? 0) / stage.h) * 100,
        width: ((box.w ?? stage.w) / stage.w) * 100, height: ((box.h ?? stage.h) / stage.h) * 100,
      },
    };
  });
}

/**
 * Which pictures are one row of a file's (lib/thumb-frame's clip id): by the file, not the clip, so a film written again
 * with other clip ids keeps its pictures; a page with changes of its own, and one drawn on nothing, apart.
 */
export const rowOf = (shot: StripShot): string => `${encodeURIComponent(shot.path)}${shot.token ? `~${encodeURIComponent(shot.clip)}` : ''}${shot.clear ? '~clear' : ''}`;

/** The key a picture is kept by (lib/thumb-frame): the file's version, the row, the moment. */
export const keyOf = (shot: StripShot, version: number): string => `${version}${shot.token ? `.${shot.token}` : ''}:${rowOf(shot)}@${shot.ms}#v`;

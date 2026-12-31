/** Only already committed film data is compared. Times are film seconds throughout. */
import { clipFade, clipLevels, clipMix, declarations, kindOf, levelAt, pictureRect } from '../../lib/film-doc.mjs';
import { clipAudio } from '../../lib/clip-audio.mjs';
import { maskOf } from '../../lib/clip-mask.mjs';
import { filmAudioRoleOf } from './film.ts';
import type { Clip, Film } from './records.ts';
import type { ClipSpan, MediaFacts } from './film-shape.ts';
import type { Vtt } from './caption-edits.ts';
import type { Sound } from '../player/player.ts';
import { mark } from './keepsake-book.ts';

export type View = {
  fps: number;
  spans: readonly ClipSpan[];
  sounds: readonly Sound[];
  media: MediaFacts;
  cues: (src: string) => Vtt | null;
  outer?: { id: string; folder: string; kind?: string };
};
export const emptyView: View = { fps: 30, spans: [], sounds: [], media: new Map(), cues: () => null };
export const allClips = (film: Film) => new Map(film.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip] as const)));
export const mix = (clip: Clip) => mark([clip.volume ?? 1, clipFade(clip), clip.overrides?.find((o) => !(o as {at?: string}).at && !!(o as {volume?: unknown}).volume)]);
export const duck = (clip: Clip) => Number(clipAudio(clip)?.duck ?? 0);
export const gradeOf = (clip: Clip) => declarations(clip.style ?? '').find(([key, value]) => key === '--of-lut' || (key === 'filter' && /data-look/.test(value)))?.[1];

export function feather(clip: Clip) {
  if (!clip.style?.includes('mask-image')) return null;
  const style = Object.fromEntries(declarations(clip.style));
  const box = clip.box?.w && clip.box.h ? { w: clip.box.w, h: clip.box.h } : null;
  return maskOf(style['mask-image'], style['mask-composite'], box);
}

export function darkTint(clip: Clip) {
  const colors = declarations(clip.style ?? '').filter(([key]) => key.includes('color') || key === 'fill' || key === 'background').map(([, v]) => v);
  for (const override of clip.overrides ?? []) {
    const styles = (override as {style?: Record<string, unknown>}).style;
    if (styles) for (const [key, value] of Object.entries(styles)) {
      if (/color|fill|background/i.test(key) && typeof value === 'string') colors.push(value);
    }
  }
  for (const value of colors) {
    const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:ff)?$/i.exec(value.trim());
    if (!match) continue;
    const levels = match.slice(1).map((s) => parseInt(s, 16));
    const max = Math.max(...levels);
    if (max <= 28 && max - Math.min(...levels) >= 6) return value;
  }
  return null;
}

export type Item = {
  clip: Clip; id: string; row: number; src: string; start: number; end: number; from: number; to: number;
  video: boolean; picture: boolean; on: boolean; role: string | null; sound?: Sound;
  envelope: [number, number] | null; dip: number | undefined;
  rect: { x: number; y: number; w: number; h: number } | null;
};
export type CuePoint = { key: string; id: string; lang: string; start: number; end: number; word: string };
export type Boundary = { key: string; left: Item; right: Item; at: number };
export type Snapshot = { all: Map<string, Item>; cuts: Boundary[]; cues: CuePoint[]; stage: { w: number; h: number } };
export function describe(film: Film, view: View): Snapshot {
  const spans = new Map(view.spans.map((span) => [span.id, span]));
  const sounds = new Map(view.sounds.map((sound) => [sound.clip, sound]));
  const stage = film.stage ?? { w: 1920, h: 1080 };
  const all = new Map<string, Item>(), cues: CuePoint[] = [], cuts: Boundary[] = [];
  film.tracks.forEach((track, row) => {
    if (!track.hidden && track.captions) {
      const { src, srclang } = track.captions;
      for (const cue of view.cues(src)?.cues ?? []) {
        if (cue.text.trim() && cue.end > cue.start) {
          cues.push({ id: src, key: mark([src, cue.id, cue.start, cue.end]), lang: srclang ?? '', start: cue.start, end: cue.end, word: mark(cue.text) });
        }
      }
    }
    const line: Item[] = [];
    for (const clip of track.clips) {
      const { id, src } = clip;
      const span = spans.get(id), facts = view.media.get(src);
      const source = kindOf(clip);
      const video = source === 'video' && !facts?.soundOnly;
      const start = clip.at ?? 0, from = clip.time?.[0] ?? 0, speed = clip.speed ?? 1;
      const to = clip.time?.[1] ?? facts?.duration ?? span?.native ?? (span ? from + (span.end - span.at) * speed : from);
      const end = start + (to - from) / speed;
      const on = !track.hidden && !clip.disabled && end > start;
      const picture = source !== 'sound' && !facts?.soundOnly && !/(?:^|;)\s*(?:opacity:\s*0(?:\.0*)?|display:\s*none|visibility:\s*hidden)\s*(?:;|$)/i.test(clip.style ?? '');
      const sound = sounds.get(id);
      const role = on && !track.muted && (clip.volume ?? 1) > 0 && (source === 'sound' || facts?.audio || sound)
        ? clipMix(clip).role ?? (source === 'sound' && !clip.sound ? filmAudioRoleOf(src, clip.attrs) : 'footage') : null;
      const levels = role ? clipLevels(clip, { from, to, speed }) : null;
      const point = levels?.findIndex((v, i) => i > 0 && v[1] !== levels[i - 1]![1] && v[0] > levels[i - 1]![0]) ?? -1;
      const envelope: Item['envelope'] = point > 0 && levels ? [start + levels[point - 1]![0], start + levels[point]![0]] : null;
      const dip = duck(clip) ? sound?.levels?.find(([second, value]) => value + 0.001 < levelAt(levels, second))?.[0] : undefined;
      const own = span?.w && span.h ? { w: span.w, h: span.h } : clip.size;
      const rect = on && picture && !clip.box?.r && !/mask-image|clip-path|animation|transform/.test(clip.style ?? '')
        ? pictureRect(source, own, stage, clip.box) : null;
      const item = { id, clip, row, start, end, from, to, src, video, picture, on, role, envelope, sound, dip, rect };
      all.set(id, item);
      if (on && picture) line.push(item);
    }
    line.sort((a, b) => a.start - b.start);
    for (let i = 1; i < line.length; i++) {
      const left = line[i - 1]!, right = line[i]!;
      if (Math.abs(left.end - right.start) <= 0.002) {
        cuts.push({ left, right, at: right.start, key: mark([left.id, left.src, right.id, right.src, right.start, left.to, right.from]) });
      }
    }
  });
  return { all, cuts, cues, stage };
}

/** Conservative static rectangles. A foreground rectangle covering a test point takes that point from the next one. */
export function visibleAt(scene: Snapshot, time: number) {
  const keep: Item[] = [];
  for (const item of scene.all.values()) {
    const rect = item.rect;
    if (!rect || time < item.start || time >= item.end || rect.w <= 0 || rect.h <= 0) continue;
    const visible = [0.01, 0.5, 0.99].some((x) => [0.01, 0.5, 0.99].some((y) => {
      const px = rect.x + rect.w * x, py = rect.y + rect.h * y;
      return px >= 0 && px < scene.stage.w && py >= 0 && py < scene.stage.h && !keep.some(({ rect: top }) =>
        top && top.x <= px && top.x + top.w > px && top.y <= py && top.y + top.h > py);
    }));
    if (visible) keep.push(item);
  }
  return keep;
}

export function aligned(cues: CuePoint[]) {
  const newly = new Map<number, CuePoint>();
  for (const cue of cues) {
    const prior = newly.get(cue.start);
    if (prior && prior.id !== cue.id && cue.lang !== prior.lang && cue.end === prior.end && cue.word !== prior.word) return true;
    newly.set(cue.start, cue);
  }
  return false;
}

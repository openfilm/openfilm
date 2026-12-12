import type { TimelineBlock, TimelineTrack } from '@openfilm/film/page';
import { stripCell, type ThumbStrip } from './thumb-strips.ts';

type Block = Pick<TimelineBlock, 'src' | 'kind' | 'off' | 'disabled' | 'noLength' | 'generation'
  | 'startMs' | 'endMs' | 'inMs' | 'speed' | 'reverse' | 'sourceDurMs'>;
type Track = Pick<TimelineTrack, 'main' | 'hidden'> & { blocks: readonly Block[] };
export type StripPreview = (ms: number, from: number, to: number) => string | undefined;

/** Temporary main-track shots for the overview only. The editor can hold an earlier file's
 * thumbnails during a reload. Only borrow already loaded pictures of this project and version. */
export function stripPreview(project: string, tracks: readonly Track[], versions: ReadonlyMap<string, number>,
  strips: ReadonlyMap<string, ThumbStrip>, loaded: ReadonlyMap<string, string>, unavailable: ReadonlyMap<string, unknown>,
): StripPreview | undefined {
  const main = tracks.filter(t => t.main && !t.hidden).flatMap(t => t.blocks)
    .filter(b => !b.off && !b.disabled && !b.noLength && !b.generation);
  const files = new Set(main.flatMap(b => b.kind === 'video' && b.src && versions.has(b.src)
    && !unavailable.has(b.src) ? [b.src] : []));
  if (!files.size) return;
  const prefix = `/api/projects/${encodeURIComponent(project)}/media?`;
  const frames = new Map<string, Map<number, string>>();
  for (const url of new Set(loaded.values())) {
    if (!url.startsWith(prefix + 'what=frame&')) continue;
    const params = new URLSearchParams(url.slice(prefix.length));
    const file = params.get('path');
    if (!file || !files.has(file) || params.get('v') !== String(versions.get(file)) || !params.has('ms')) continue;
    if (!frames.has(file)) frames.set(file, new Map());
    frames.get(file)!.set(Number(params.get('ms')), url);
  }
  return (ms, from, to) => {
    const at = main.filter(b => b.startMs <= ms && ms < b.endMs);
    const b = at[0];
    if (at.length !== 1 || b?.kind !== 'video' || !b.src || !files.has(b.src) || !(from <= ms && ms < to)) return;
    const speed = b.speed ?? 1, start = b.inMs ?? 0;
    if (!(speed > 0)) return;
    const end = Math.min(b.sourceDurMs ?? Infinity, start + (b.endMs - b.startMs) * speed);
    let distance = Infinity, shot: string | undefined;
    // Stay inside both the cut and this cell, including on retimed and reversed clips.
    const nearer = (source: number) => {
      if (!(source >= start && source < end)) return false;
      const offset = (source - start) / speed;
      const t = b.reverse ? b.endMs - offset : b.startMs + offset;
      const d = Math.abs(t - ms);
      if (t < from || t >= to || d > 300 || d >= distance) return false;
      distance = d;
      return true;
    };
    const strip = strips.get(b.src);
    if (strip?.url.startsWith(`${prefix}what=strip-picture&path=${encodeURIComponent(b.src)}&v=${versions.get(b.src)}&`)) {
      strip.times.forEach((t, i) => { if (nearer(t)) shot = stripCell(strip, i); });
    }
    for (const [t, url] of frames.get(b.src) ?? []) if (nearer(t)) shot = url;
    return shot;
  };
}

/** Fill holes before refining the temporary pictures. Every cell still gets its exact frame. */
export function stripOrder(times: number[], playhead: number, previews: ReadonlyMap<number, string>) {
  return times.sort((a, b) => Number(previews.has(a)) - Number(previews.has(b))
    || Math.abs(a - playhead) - Math.abs(b - playhead));
}

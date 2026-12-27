/**
 * The pictures along the strip, as they load: each clip's own (strip-shots), had as the edit's timeline has them (the film
 * library's thumbnails): a video's from its strip, a photo's from its small copy, a page's frame drawn by itself; one
 * that did not load is asked for again, one of a file written again stays until the new one is in, and until a moment's
 * own has come the nearest of the same file stands for it. So the strip is never empty for long, and never goes blank.
 */
import * as React from 'react';
import {
  indexClipThumbs, parseStripCell, pickShot, stillHasSmallCopy, stripCell, stripHas, useLoadedThumbs, useStillThumbs, useThumbStrips,
} from '@openfilm/film/page';
import { keyOf, rowOf, stripShotsAt, type Block, type StripShot } from './strip-shots';

/** What the strip's pictures are drawn from. */
export interface StripSource {
  projectId: string;
  stage: { w: number; h: number };
  /** the film's pictures where they play, the lowest track first */
  picture: readonly Block[];
  /** when a file of the project was written last, and how often any of them was since the page was opened */
  version: (path: string) => number;
  pages: number;
  /** a page that cannot be drawn: not asked for */
  failed: (path: string) => boolean;
  fileUrl: (path: string) => string;
  /** a picture the project has none of (a file lent by the Library for a try): its address; null: it has none either */
  lent: (path: string, ms: number, width: number) => string | null | undefined;
}

/** A clip's part of a picture, had: its address (a cell of a video's strip, or a picture of its own). */
export interface StripLayer { url: string; cell: ReturnType<typeof parseStripCell>; box: StripShot['box'] }

const WIDTH = 160;
const NONE: ReadonlyMap<string, string> = new Map();

/** The pictures at `times` (s), each standing for `step` s: what each is laid of now, the lowest first. */
export function useStripPictures(source: StripSource, times: readonly number[], step: number): (t: number) => readonly StripLayer[] {
  const { projectId, stage, picture, version, pages, failed, fileUrl, lent } = source;
  const shots = React.useMemo(() => new Map(times.map((t) => [t, stripShotsAt(picture, t, step, stage)])), [times, picture, step, stage]);
  const all = React.useMemo(() => [...shots.values()].flat(), [shots]);
  const videos = React.useMemo(() => new Map(all.filter((s) => s.kind === 'video' && lent(s.path, 0, WIDTH) === undefined).map((s) => [s.path, version(s.path)])), [all, version, lent]);
  const photos = React.useMemo(() => new Map(all.filter((s) => s.kind === 'still' && stillHasSmallCopy(s.path) && lent(s.path, 0, WIDTH) === undefined).map((s) => [s.path, version(s.path)])), [all, version, lent]);
  const strips = useThumbStrips(projectId, videos);
  const stills = useStillThumbs(projectId, photos, fileUrl);
  const wanted = React.useMemo(() => {
    if (!all.length) return NONE;
    const out = new Map<string, string>();
    for (const shot of all) {
      const key = keyOf(shot, version(shot.path));
      if (out.has(key) || (shot.kind === 'page' && failed(shot.path))) continue;
      const own = lent(shot.path, shot.ms, WIDTH);
      if (own !== undefined) { if (own) out.set(key, own); continue; }
      if (shot.kind === 'still') {
        const from = stillHasSmallCopy(shot.path) ? stills.get(shot.path) : fileUrl(shot.path);
        if (from) out.set(key, from);
        continue;
      }
      if (shot.kind === 'video') {
        /* the strip has a picture as near as this one needs: that one is drawn */
        const strip = strips.get(shot.path);
        if (!strip || stripHas(strip.times, shot.ms, (step * 1000) / 2)) continue;
      }
      out.set(key, `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(shot.path)}&ms=${shot.ms}&w=${WIDTH}${shot.clear ? '&clear=1' : ''}&v=${version(shot.path)}${shot.kind === 'page' ? `.${pages}` : ''}${shot.token ? `.${shot.token}&clip=${encodeURIComponent(shot.clip)}` : ''}`);
    }
    return out;
  }, [all, version, failed, lent, stills, strips, fileUrl, projectId, pages, step]);
  const loaded = useLoadedThumbs(wanted);
  const rows = React.useMemo(() => {
    const out = new Map<string, { at: ReadonlyMap<number, string>; times: number[] }>();
    for (const [row, at] of indexClipThumbs(loaded)) out.set(row, { at, times: [...at.keys()].sort((a, b) => a - b) });
    return out;
  }, [loaded]);
  return React.useCallback((t) => (shots.get(t) ?? []).flatMap((shot): StripLayer[] => {
    const row = rows.get(rowOf(shot));
    const strip = shot.kind === 'video' ? strips.get(shot.path) : undefined;
    const own = row?.at.get(shot.ms);
    if (own) return [{ url: own, cell: null, box: shot.box }];
    if (strip) {
      const at = pickShot(strip.times, shot.ms, shot.fromMs, shot.toMs);
      const url = at === undefined ? null : stripCell(strip, strip.times.indexOf(at));
      if (url) return [{ url, cell: parseStripCell(url), box: shot.box }];
    }
    const near = row && pickShot(row.times, shot.ms, shot.fromMs, shot.toMs);
    const url = near === undefined ? undefined : row!.at.get(near);
    return url ? [{ url, cell: null, box: shot.box }] : [];
  }), [shots, rows, strips]);
}

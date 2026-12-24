/**
 * The edit held out to the Library beside it (the film library's use-film-hand): a thing is tried on the film in the
 * viewer, the timeline shows where it would lie, and it goes in as one step of the edit's history. What only the edit has
 * is here: a file is looked at in the source viewer and the part marked there goes in; what went in is lit, then picked.
 */
import * as React from 'react';
import { frameUrl, type HandKind, type HandThing, type ProjectFile } from 'openfilm/studio';
import {
  filmSrcIsStill, filmThumb, sourceMsAt, useFilmHand, withTried, writeCaptionTracksWith,
  type ClipSpan, type Film, type FilmHandHere, type MediaFacts, type Op, type OutsideStep, type Player, type PreviewHandle, type TimelineBlock, type TimelineTrack, type Vtt,
} from '@openfilm/film/page';
import type { PlaybackClock } from '../components/LiveTime';
import { partMarked } from '../components/SourcePreview';

/** The edit, as a try needs it. */
export interface CutBench {
  projectId: string;
  film: Film | null;
  spans: readonly ClipSpan[];
  media: MediaFacts;
  vttOf: (src: string) => Vtt | null;
  preview: React.RefObject<PreviewHandle | null>;
  /** the timeline's rows, as the film is written */
  tracks: readonly TimelineTrack[];
  clock: PlaybackClock;
  player: React.RefObject<Player>;
  /** what waits to play */
  pending: React.RefObject<object | null>;
  playing: boolean;
  play: () => void;
  pause: () => void;
  seek: (ms: number) => void;
  /** where to go once the film is long enough */
  seekWhenLonger: React.RefObject<number | null>;
  edit: (ops: Op[], label: string) => Promise<string | null>;
  record: (label: string, step: OutsideStep) => void;
  undo: () => void;
  last: () => unknown;
  /** the source viewer: what is in it, and it opened or closed */
  viewed: { path: string; saved: boolean } | null;
  view: (file: ProjectFile | null, saved: boolean) => void;
  /** pick the clip that is not among these, once it is drawn */
  pickNew: (before: ReadonlySet<string>) => void;
  /** the edit is not what is looked at (another page, the canvas over it) */
  away: boolean;
}

export interface CutHand {
  here: FilmHandHere;
  /** something is tried in the film the picture shows, not the film as it is written */
  shown: boolean;
  /** the timeline's rows with what is tried laid on them */
  laid: (rows: TimelineTrack[]) => TimelineTrack[];
  letGo: () => void;
}

const STEP: Partial<Record<HandKind | 'out', string>> = { transition: 'stepTransition', captions: 'stepStyle', out: 'stepRemove' };
const PLACED_MS = 1000;
const NONE: ReadonlySet<string> = new Set();

/** A picture of the film at a moment, the quickest to be had: the shot's own frame then; of a page, the film's. */
function frameAt(projectId: string, rows: readonly TimelineTrack[], ms: number, width: number): string | null {
  const seen = (row: TimelineTrack) => (row.hidden ? undefined : row.blocks.find((b) => (b.kind === 'video' || b.kind === 'mg') && b.src && !b.off && b.startMs <= ms && ms < b.endMs));
  const shot = (rows.find((row) => row.main && seen(row)) ?? rows.findLast((row) => row.kind === 'visual' && !row.overlay && !row.text && seen(row)));
  const block = shot && seen(shot);
  if (!block?.src) return null;
  if (block.kind === 'mg') return filmThumb(projectId, ms, width);
  const at = filmSrcIsStill(block.src) ? 0 : sourceMsAt(block, ms - block.startMs);
  return frameUrl(projectId, block.src.replace(/#.*$/, ''), Math.round(at / 100) * 100, width);
}

/** A file in hand as the source viewer takes it. */
const viewOf = (thing: HandThing & { of: 'file' }): ProjectFile => thing.file ?? {
  path: thing.path, name: thing.path.split('/').pop() ?? thing.name, dir: thing.path.split('/').slice(0, -1).join('/'), size: 0, mtimeMs: 0,
  kind: thing.kind === 'page' ? 'mg' : thing.kind, ...(thing.durationMs ? { durationMs: thing.durationMs } : {}),
};

export function useCutHand(bench: CutBench): CutHand {
  const at = React.useRef(bench);
  at.current = bench;
  const { projectId, film, viewed, away } = bench;
  /* what has just gone in, lit on the timeline for a moment */
  const [placed, setPlaced] = React.useState(NONE);
  React.useEffect(() => {
    if (!placed.size) return undefined;
    const timer = window.setTimeout(() => setPlaced(NONE), PLACED_MS);
    return () => window.clearTimeout(timer);
  }, [placed]);

  /* the file the source viewer shows for a try */
  const showing = React.useRef<string | null>(null);
  const here = useFilmHand({
    projectId, film, spans: bench.spans, media: bench.media, vttOf: bench.vttOf, preview: bench.preview,
    head: () => at.current.player.current.time() * 1000,
    onHead: (told) => at.current.clock.subscribe(told),
    plays: bench.playing,
    playing: () => at.current.player.current.playing || at.current.pending.current !== null,
    play: () => at.current.play(),
    pause: () => at.current.pause(),
    seek: (ms) => {
      /* what has just gone in may make the film longer than the picture knows yet */
      if (ms > at.current.player.current.duration * 1000 + 1) at.current.seekWhenLonger.current = ms;
      at.current.seek(ms);
    },
    edit: async (ops, captions, what) => {
      const label = `plugin.cut.history.${STEP[what] ?? 'stepDrop'}`;
      if (!captions.length) return at.current.edit(ops, label);
      const step = await writeCaptionTracksWith(projectId, captions);
      if (step && typeof step === 'object') at.current.record(label, step);
      return typeof step === 'string' ? step : null;
    },
    undo: () => at.current.undo(),
    last: () => at.current.last(),
    frame: (ms, width) => frameAt(projectId, at.current.tracks, ms, width),
    /* a file put after a shot, or into an empty film: its own viewer has all of it, and marks a part of it */
    view: {
      of: (where) => where.on === 'after' || where.on === 'start',
      show: (thing) => {
        if (thing?.of === 'file') at.current.view(viewOf(thing), thing.saved);
        else if (at.current.viewed && at.current.viewed.path === showing.current) at.current.view(null, false);
        showing.current = thing?.of === 'file' ? thing.path : null;
      },
      part: (thing) => (thing.of === 'file' ? partMarked(thing.path, thing.durationMs) : null),
    },
    went: (ids, where) => {
      if (!ids.length) return;
      setPlaced(new Set(ids));
      /* two shots that cross are cut anew: no one clip went in */
      if (where.on === 'joint') return;
      const there = at.current.tracks.flatMap((row) => row.blocks.flatMap((b) => (b.clipId ? [b.clipId] : [])));
      const before = new Set([...there, ...(at.current.film?.tracks ?? []).flatMap((track) => track.clips.map((c) => c.id))]);
      for (const id of ids) before.delete(id);
      at.current.pickNew(before);
    },
  });

  const { trying } = here;
  const letGo = React.useCallback(() => trying.letGo(), [trying]);
  /* the viewer closed, or another file in it: what was looked at there is not in hand any more */
  const path = viewed?.path ?? null;
  React.useEffect(() => { if (trying.bare && showing.current !== null && path !== showing.current) letGo(); }, [trying, path, letGo]);
  React.useEffect(() => { if (away) letGo(); }, [away, letGo]);

  const place = React.useMemo(() => here.place(), [here]);
  const laid = React.useCallback((rows: TimelineTrack[]): TimelineTrack[] => {
    const lit = placed.size ? rows.map((row) => (row.blocks.some((b) => b.clipId && placed.has(b.clipId))
      ? { ...row, blocks: row.blocks.map((b): TimelineBlock => (b.clipId && placed.has(b.clipId) ? { ...b, tried: 'placed' } : b)) } : row)) : rows;
    return place && film ? withTried(lit, film, place) : lit;
  }, [film, place, placed]);
  const shown = trying.shown !== null;
  return React.useMemo(() => ({ here, shown, laid, letGo }), [here, shown, laid, letGo]);
}

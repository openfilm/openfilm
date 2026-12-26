/**
 * The film held out to the Library beside it (`openfilm/studio` FilmHand): a workbench that shows the film gives this what
 * it plays and edits it with, and has back what the Library asks for (published as `Wiring.hand`), and what of a try its
 * picture and its player have to be told. Cut and Chat's player use the same one: what is tried and how it goes in are
 * told once, in lib/film-trying and lib/film-hand.
 */
import * as React from 'react';
import type { FilmHand, HandCarried, HandKind, HandThing, HandWhere, LibraryIndex } from 'openfilm/studio';
import { useLibraryIndex } from 'openfilm/studio/react';
import { writeVtt } from '../../lib/captions.mjs';
import { DEFAULT_STAGE } from '../../lib/film-doc.mjs';
import { canvasOfFilm } from '../lib/canvas-shape.ts';
import type { Vtt } from '../lib/caption-edits.ts';
import { takeOut, usesOf, type TurnOf } from '../lib/film-hand.ts';
import { filmNow, type FilmNow } from '../lib/film-now.ts';
import type { ClipSpan, MediaFacts } from '../lib/film-shape.ts';
import { ofTrial, Trying, type FileInHand, type TryingHost } from '../lib/film-trying.ts';
import { triedPlace, type TriedPlace } from '../lib/tried-place.ts';
import { libraryItemOfFile } from '../lib/library-clip.ts';
import type { Film, Op } from '../lib/records.ts';
import type { FilmInfo, PreviewHandle } from '../player/Preview.tsx';
import { bring, measure } from './hand-bring.ts';

export interface HandBench {
  projectId: string;
  /** the film as it is written, and where its clips play as the picture has it */
  film: Film | null;
  spans: readonly ClipSpan[];
  media?: MediaFacts | undefined;
  vttOf: (src: string) => Vtt | null;
  preview: React.RefObject<PreviewHandle | null>;
  /** the playhead, ms, and those told as it moves: by playing, by the person, by this */
  head: () => number;
  onHead: (told: () => void) => () => void;
  /** whether the film plays, as drawn and right now */
  plays: boolean;
  playing: () => boolean;
  play: () => void;
  pause: () => void;
  /** as playing, on from there */
  seek: (ms: number) => void;
  /** One step of the person's history: the film's clips, the cues of its caption tracks. Null, or why it could not be. */
  edit: (ops: Op[], captions: { src: string; next: Vtt }[], what: HandKind | 'out') => Promise<string | null>;
  undo: () => void;
  /** the step `undo` takes back: the same thing for as long as it is that one */
  last: () => unknown;
  frame: (ms: number, width: number) => string | null;
  /** a file looked at by itself: by whom it is shown (`bare` says it, when nobody does), the part of it marked there */
  view?: {
    show?: ((thing: HandThing | null) => void) | undefined;
    part?: ((thing: HandThing) => { inMs: number; outMs: number } | null) | undefined;
  } | undefined;
  went?: ((ids: string[], where: HandWhere) => void) | undefined;
}

export interface FilmHandHere {
  hand: FilmHand;
  trying: Trying;
  /** A file looked at by itself that nobody shows: for the workbench to draw in the film's place (`SourcePreview`). */
  bare: FileInHand | null;
  /** What the person carries over from the Library, for the picture to take (`Tried`). */
  carried: HandCarried | null;
  /** Where what is tried would lie on the timeline (lib/tried-place), for a workbench that has one. */
  place: () => TriedPlace | null;
  /** What the picture says it shows, once the player has its sounds: whether that is a film with something tried in it. */
  told: (info: FilmInfo) => boolean;
  /** The caption tracks' files changed: read again, those a look is tried on as tried. */
  captionsRead: () => void;
}

/** The names of the moves the Library's transitions put on shots. */
const cutMoves = new WeakMap<LibraryIndex, ReadonlySet<string>>();
function cutMovesOf(index: LibraryIndex | null): ReadonlySet<string> {
  if (!index) return new Set();
  let names = cutMoves.get(index);
  if (!names) {
    names = new Set(index.items.flatMap((item) => (item.kind === 'motion' && item.place === 'cut' ? Object.values(item.motion ?? {}).map((move) => move.name) : [])));
    cutMoves.set(index, names);
  }
  return names;
}

/** The transition of the Library that is these two motions, one after the other. */
const turnIn = (index: LibraryIndex | null): TurnOf => (out, into) => (
  index?.items.find((item) => item.kind === 'motion' && item.place === 'cut' && !item.lap && item.motion?.out?.name === out && item.motion?.in?.name === into) ?? null
);

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function useFilmHand(bench: HandBench): FilmHandHere {
  const { projectId, film, spans, media, vttOf, plays } = bench;
  const at = React.useRef(bench);
  at.current = bench;
  const index = useLibraryIndex();
  const indexRef = React.useRef(index);
  indexRef.current = index;
  const [said, say] = React.useReducer((n: number) => n + 1, 0);

  /* the film as it stands for an edit, worked out when it is asked for (a long film's takes a moment, and most of the
     time nobody asks); `heard`: the places the picture told last, before they are drawn here */
  const heard = React.useRef<{ film: unknown; spans: readonly ClipSpan[] } | null>(null);
  const kept = React.useRef<{ key: readonly unknown[]; now: FilmNow } | null>(null);
  const now = React.useCallback((): FilmNow | null => {
    const { film: written, spans: drawn, media: facts, vttOf: cues } = at.current;
    if (!written) return null;
    const places = heard.current && heard.current.film === written ? heard.current.spans : drawn;
    const key = [written, places, facts, cues];
    if (kept.current && kept.current.key.every((v, i) => v === key[i])) return kept.current.now;
    const made = filmNow({ film: written, spans: places, media: facts, vttOf: cues });
    kept.current = { key, now: made };
    return made;
  }, []);

  /* its shots and what of the Library it uses: the same lists until the film, or what the Library knows, is another */
  const lists = React.useRef<{ now: FilmNow | null; index: LibraryIndex | null; shots: FilmHand['shots']; uses: FilmHand['uses']; srcs: FilmHand['srcs'] } | null>(null);
  const listed = React.useCallback(() => {
    const value = now();
    const had = lists.current;
    if (had && had.now === value && had.index === indexRef.current) return had;
    const made = {
      now: value, index: indexRef.current,
      shots: (value?.shots ?? []).map(({ id, n, startMs, endMs }) => ({ id, n, from: startMs, to: endMs })),
      uses: value ? usesOf(value, libraryItemOfFile, turnIn(indexRef.current)) : [],
      srcs: [...new Set((value?.film.tracks ?? []).flatMap((track) => track.clips.flatMap((clip) => (clip.src ? [clip.src] : []))))],
    };
    lists.current = made;
    return made;
  }, [now]);

  /* captions a look is tried on: told again whenever the picture reads the files anew */
  const texts = React.useRef<Record<string, string> | undefined>(undefined);
  const captionsRead = React.useCallback(() => at.current.preview.current?.captions?.(texts.current), []);

  const trying = React.useMemo(() => {
    const ownMotion = (name: string) => cutMovesOf(indexRef.current).has(name);
    const host: TryingHost = {
      now,
      head: () => at.current.head(),
      playing: () => at.current.playing(),
      play: () => at.current.play(),
      pause: () => at.current.pause(),
      seek: (ms) => at.current.seek(ms),
      give: (shown) => { const value = shown ?? at.current.film; if (value) at.current.preview.current?.update(value); },
      captions: (cues) => {
        texts.current = cues ? Object.fromEntries(cues.map(({ src, next }) => [src, writeVtt(next)])) : undefined;
        captionsRead();
      },
      alone: (clip) => at.current.preview.current?.alone?.(clip && !still() ? clip : null),
      calm: still,
      bring: (thing, trial) => bring(thing, {
        projectId, stage: at.current.film?.stage ?? DEFAULT_STAGE, captions: Boolean(at.current.film?.tracks.some((track) => track.captions)), trial,
        canvasOf: (own) => canvasOfFilm(projectId, at.current.film, own),
      }),
      measure: (file) => measure(file, projectId),
      edit: (ops, captions, kind) => at.current.edit(ops, captions, kind),
      view: {
        show: (thing) => at.current.view?.show?.(thing),
        part: (thing) => at.current.view?.part?.(thing) ?? null,
      },
      went: (ids, where) => at.current.went?.(ids, where),
      ownMotion,
      changed: say,
    };
    return new Trying(host);
  }, [projectId, now, captionsRead]);
  React.useEffect(() => () => trying.close(), [trying]);

  React.useEffect(() => at.current.onHead(() => trying.headMoved()), [trying]);
  React.useEffect(() => { trying.playChanged(); }, [trying, plays]);
  /* the film changed: before the picture is told (an effect of the workbench's), or after (Cut tells it as it edits) */
  const was = React.useRef(film);
  React.useLayoutEffect(() => {
    if (was.current === film) return;
    was.current = film;
    trying.filmChanged(heard.current?.film === film);
  }, [trying, film]);
  React.useEffect(() => { if (texts.current) trying.filmChanged(true); }, [trying, vttOf]);

  const told = React.useCallback((info: FilmInfo) => {
    if (!ofTrial(info)) heard.current = { film: info.of ?? at.current.film, spans: info.spans };
    return trying.told(info);
  }, [trying]);

  const [carried, carry] = React.useState<HandCarried | null>(null);
  const { thing, where, getting, putting, placed } = trying;
  const busy = getting || putting;
  const hand = React.useMemo((): FilmHand => ({
    projectId,
    ready: Boolean(film),
    stage: film?.stage ?? DEFAULT_STAGE,
    /* asked for by the Library beside the film alone: worked out then */
    get lengthMs() { return now()?.lengthMs ?? 0; },
    get shots() { return listed().shots; },
    get uses() { return listed().uses; },
    get srcs() { return listed().srcs; },
    get captions() { return (film?.tracks ?? []).reduce((n, track) => n + (track.captions ? vttOf(track.captions.src)?.cues.length ?? 0 : 0), 0); },
    tried: thing, where, busy, placed, playing: plays,
    tryOut: (next) => trying.tryOut(next),
    carry,
    whereOf: (next) => trying.whereOf(next),
    put: (next) => trying.put(next),
    takeOut: async (use) => {
      const value = now();
      if (!value) return 'not-here';
      const edit = takeOut(value, use, (name) => cutMovesOf(indexRef.current).has(name));
      return 'error' in edit ? edit.error : at.current.edit(edit.ops, [], 'out');
    },
    show: (ms) => { at.current.pause(); at.current.seek(ms); },
    /* a still is looked at: the film is played, and that is what is seen again */
    toggle: () => { if (trying.bare) trying.letGo(); if (at.current.playing()) at.current.pause(); else at.current.play(); },
    frame: (ms, width) => at.current.frame(ms, width),
    undo: () => at.current.undo(),
    last: () => at.current.last(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [projectId, film, spans, media, vttOf, index, plays, thing, where, busy, placed, trying, now, listed, said]);

  const bare = trying.bare && !bench.view?.show && thing?.of === 'file' ? thing : null;
  const place = React.useCallback(() => triedPlace(now(), trying), [now, trying]);
  return React.useMemo(() => ({ hand, trying, bare, carried, place, told, captionsRead }), [hand, trying, bare, carried, place, told, captionsRead]);
}

/**
 * The Library's desk beside a film: the same pages and the same presses, and what they do is done to the film. One press
 * picks a thing, and what is picked is tried on the picture at once (`useTrying`); put in, it is a step of the film's
 * own history, which only that step is taken back from.
 */
import * as React from 'react';
import { lookup, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { handKey, type FilmHand, type HandWhere } from '@/lib/film-hand';
import { BUILT_IN } from '@/lib/library';
import type { Brand } from '@/lib/library-brands';
import { clearPicked, pickedNow, pressed, setPicked, usePicked } from '@/lib/library-picked';
import { say, sayError } from '@/lib/library-undo';
import { useLibraryVoices, useServices, voiceAccess } from '@/lib/library-voices';
import { filmNow } from '@/lib/library-put';
import { libraryWall, onLibraryWall, type OwnFile } from '@/lib/library-wall';
import type { Reference } from '@/lib/references';
import { cell } from '../library-page/cell';
import type { DeskOver } from '../library-page/desk';
import { heldCell } from '../library-page/drag';
import { hear, heardInFilm, hearOn, hush, usePlaying } from '../library-page/listen';
import { keepStock, stockPath } from '../library-page/stock-take';
import { stretchOf, useStretch } from '../library-page/stretch';
import { fileThing, isHeard, type Thing } from '../library-page/things';
import { wordsCell } from '../library-page/tried';
import { fillIn, seconds } from '../library-page/words';
import { inHand, ofStock, verbOf } from './in-hand';
import { missed, sayWhere, sayWhy } from './say-where';
import { paneCell, type Side } from './side';
import { canTell, saidOfAll, tellAi, type Voices } from './tell';

/** Something is on its way into the film. */
export const puttingCell = cell(false);

/* the way back from what was done to the film from here last, offered for as long as that is the film's last step: gone on
   from, the film's own way back is the one there is */
let offered: { mark: unknown; gone: () => void } | null = null;
/** What was just done to the film, in `steps` of it, said with the way back. `film`: as it is when that is asked for. */
export function sayStep(text: string, film: () => FilmHand | null, steps = 1): void {
  const mark = film()?.last();
  const undo = () => {
    const now = film();
    if (!now || now.last() !== mark) throw new Error('the film went on');
    offered = null;
    for (let i = 0; i < steps; i += 1) now.undo();
  };
  offered = { mark, gone: say(text, { undo }) };
}
function useStepsSaid(hand: FilmHand | null): void {
  React.useEffect(() => {
    if (!offered || !hand || hand.last() === offered.mark) return;
    offered.gone();
    offered = null;
  }, [hand]);
}

/** A thing as it is held over the film now: with the words typed for it, only the part of it that is meant. */
const heldNow = (thing: Thing) => inHand(thing, wordsCell.get().text, thing.kind === 'file' ? stretchOf(thing.file.path) : null);
/** Whether the film itself is what a song is heard with. */
function withFilm(thing: Thing, hand: FilmHand | null): boolean {
  if (!hand?.ready || !isHeard(thing)) return false;
  const held = heldNow(thing);
  return Boolean(held) && hand.whereOf(held!).on === 'film';
}
/** Where one is put while another workbench is shown that takes files; null: it takes none of these. */
const placeOf = async (thing: Thing): Promise<string | null> => (thing.kind === 'file' ? thing.file.path : thing.kind === 'stock' ? keepStock(thing.stock).catch(() => null)
  : thing.kind === 'item' && ['page', 'sound', 'group', 'file'].includes(thing.item.kind) ? `${BUILT_IN}/${thing.item.id}` : null);
const givable = (thing: Thing): boolean => (thing.kind === 'file' ? thing.file.kind !== 'other' : thing.kind === 'stock' || (thing.kind === 'item' && ['page', 'sound', 'group', 'file'].includes(thing.item.kind)));

/** Files just brought in, once the library has read them. */
function readOf(paths: readonly string[], patience = 5000): Promise<readonly OwnFile[]> {
  const here = () => { const { byPath } = libraryWall(); return paths.flatMap((path) => byPath.get(path) ?? []); };
  if (here().length === paths.length) return Promise.resolve(here());
  return new Promise((done) => {
    const end = () => { clearTimeout(timer); stop(); done(here()); };
    const timer = setTimeout(end, patience);
    const stop = onLibraryWall(() => { if (here().length === paths.length) end(); });
  });
}

/** What of the desk is done in the film's way. The same function from one drawing to the next (DeskProvider makes its desk by it). */
export function useFilmDesk(side: Side): { over: DeskOver; voices: Voices } {
  const t = useT();
  const library = useLibraryVoices();
  const connected = useServices();
  const voices = React.useMemo<Voices>(() => ({ services: library?.providers ?? [], access: voiceAccess(library?.providers ?? [], connected) }), [library, connected]);
  const at = React.useRef({ side, t, voices });
  at.current = { side, t, voices };
  useStepsSaid(side.hand);

  const over = React.useCallback<DeskOver>((desk) => {
    const put = async (things: readonly Thing[]) => {
      const done: HandWhere[] = [];
      let why = '';
      for (const thing of things) {
        const free = thing.kind === 'stock' && !stockPath(thing.stock) ? thing.stock : null;
        const held = free ? await keepStock(free).then((path) => ofStock(free, path), () => null) : heldNow(thing);
        /* the film as it is now: what went in before this one is in it */
        const film = at.current.side.hand;
        const answer = held && film ? await film.put(held) : { error: held ? 'not-now' : 'not-here' };
        if ('error' in answer) why ||= answer.error; else done.push(answer.where);
      }
      const { t: words, side: { hand: film } } = at.current;
      const [first] = done;
      const [one] = things;
      const name = one!.name;
      if (!first || !film) {
        sayError(things.length > 1 ? sayWhy(why, words) : fillIn(words('filmLibrary.failed'), { name, why: sayWhy(why, words) }));
        return;
      }
      clearPicked();
      const failed = things.length - done.length;
      sayStep(failed ? fillIn(words('filmLibrary.doneSome'), { n: done.length, failed })
        : fillIn(words(things.length > 1 ? 'filmLibrary.doneMany' : 'filmLibrary.done'), { n: done.length, name, where: sayWhere(first, words) }), () => at.current.side.hand, done.length);
    };
    return {
      go: (spot) => { paneCell.set(null); desk.go(spot); },
      press: (thing, how = {}) => {
        const film = at.current.side.hand;
        /* a line said in a clip: heard from there, as on the page */
        if (how.from !== undefined && !how.to) { desk.press(thing, how); return; }
        const picked = pickedNow<Thing>();
        /* several at once: one's own files, to go in one after another */
        if ((how.more || how.to) && thing.kind === 'file') {
          hush();
          const files = picked.list.filter((one) => one.kind === 'file');
          setPicked(pressed<Thing>({ list: files, anchor: files.some((one) => one.key === picked.anchor) ? picked.anchor : null }, thing, how.to ? 'to' : 'more', desk.order.current.filter((one) => one.kind === 'file')));
          return;
        }
        /* the one in hand, pressed again: what could not be got is asked for again, what is heard stops and goes on, anything else is let go of */
        if (picked.list.length === 1 && picked.list[0]!.key === thing.key) {
          if (film?.tried && film.where && missed(film.where)) { film.tryOut(film.tried); return; }
          if (withFilm(thing, film)) film!.toggle(); else if (isHeard(thing)) { if (film?.playing) film.toggle(); hear(thing); } else clearPicked();
          return;
        }
        setPicked<Thing>({ list: [thing], anchor: thing.key });
        /* one thing is heard at a time: a song with the film, which plays it, anything else by itself, with the film still */
        if (!isHeard(thing) || withFilm(thing, film)) { hush(); return; }
        if (film?.playing) film.toggle();
        hearOn(thing);
      },
      /* seen large it is by itself: the film under it is as it was */
      enlarge: (thing, from) => { clearPicked(); desk.enlarge(thing, from); },
      put: async (things, other) => {
        const { projectId } = at.current.side;
        if (!things.length || puttingCell.get()) return;
        if (other && other.id !== projectId) { await desk.put(things, other); return; }
        hush();
        puttingCell.set(true);
        try {
          /* pressed before the film is there: it goes in as soon as it is (PATIENCE_MS in shell/film-library, and a moment) */
          for (let asked = 0; at.current.side.coming && asked < 200; asked += 1) await new Promise((done) => { setTimeout(done, 50); });
          const { hand: film, give, showFilm } = at.current.side;
          if (film) await put(things);
          else if (give && things.every(givable)) {
            for (const thing of things) { const path = await placeOf(thing); if (path) await give(path); }
            clearPicked();
          } else if (showFilm) showFilm();
          /* no film is shown here at all: among this one's files, as from the Library's page */
          else await desk.put(things, filmNow(projectId));
        } finally { puttingCell.set(false); }
      },
      beside: {
        putWords: (things) => {
          const { side: { hand: film, give }, t: words } = at.current;
          const [first] = things;
          /* of several, those a film takes: the rest is said not to have gone in */
          if (!first || !things.some(verbOf)) return null;
          if (!film && give) return things.every(givable) ? words('filmLibrary.give') : null;
          const part = things.length === 1 && first.kind === 'file' ? stretchOf(first.file.path) : null;
          if (part) return fillIn(words('filmLibrary.putPart'), { n: seconds((part.to - part.from) * 1000, words) });
          return words(things.length === 1 && verbOf(first) === 'use' ? 'filmLibrary.use' : 'filmLibrary.put');
        },
        tell: !canTell() ? undefined : (what: readonly Thing[] | Brand | Reference) => {
          const { side: here, voices: known, t: words } = at.current;
          hush();
          puttingCell.set(true);
          void tellAi(here, what, known, words).finally(() => { puttingCell.set(false); clearPicked(); });
        },
        said: !canTell() ? undefined : async (things) => {
          const [first] = things;
          /* a skill asks for what it needs in a window of its own */
          if (first?.kind === 'skill') { desk.enlarge(first); return null; }
          return saidOfAll(at.current.side, things, at.current.voices, at.current.t).finally(clearPicked);
        },
        onto: (things) => Boolean(at.current.side.hand?.ready) && things.some(verbOf),
        caption: at.current.side.captions ? (from) => paneCell.set({ as: 'captions', from })
          /* in Chat the AI makes them: said for the person, who sends it */
          : studioHost?.ask ? () => studioHost!.ask!({ text: lookup('filmLibrary.saidCaption'), refs: [] }) : undefined,
        took: async (paths) => {
          const things = (await readOf(paths)).map(fileThing);
          const { side: { hand: film, projectId } } = at.current;
          const into = film?.ready ? things.filter((thing) => verbOf(thing)) : [];
          const rest = things.filter((thing) => !into.includes(thing));
          /* what a film has no place for lies among its files */
          if (rest.length) await desk.put(rest, filmNow(projectId));
          if (into.length) await put(into);
        },
      },
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(side.captions)]);
  return { over, voices };
}

/** What is dragged out of here can be let go of on the film: seen there as it would be, and put in. */
export function useCarried(hand: FilmHand | null): void {
  const t = useT();
  const held = heldCell.use();
  const film = React.useRef(hand);
  film.current = hand;
  const ready = Boolean(hand?.ready);
  React.useEffect(() => {
    const things = held?.desk.place === 'film' ? held.things : [];
    const [first] = things;
    if (!ready || !first || !things.some(verbOf)) return undefined;
    film.current?.carry({
      thing: things.length === 1 ? heldNow(first) : null,
      say: (where) => (where?.on === 'none' ? sayWhere(where, t) : where ? fillIn(t('filmLibrary.letGo'), { where: sayWhere(where, t) })
        : things.length > 1 ? fillIn(t('filmLibrary.letGoMany'), { n: things.filter(verbOf).length }) : t('filmLibrary.letGoIn')),
      put: () => void held!.desk.put(things),
      taken: clearPicked,
    });
    return () => film.current?.carry(null);
  }, [held, ready, t]);
}

/**
 * What is picked is tried on the film, for as long as it is picked and the Library is in front (`live`). Let go of on
 * the film's side (pressed beside it, put in from there), it is let go of here too.
 */
export function useTrying(hand: FilmHand | null, live: boolean): void {
  const { list } = usePicked<Thing>();
  const words = wordsCell.use().text;
  const only = live && list.length === 1 ? list[0]! : null;
  const part = useStretch(only?.kind === 'file' ? only.file.path : null);
  /* a sound that could not be got is not on the film either, until it is asked for again */
  const missing = usePlaying(only?.key ?? '') === 'error';
  const thing = React.useMemo(() => (only && !missing ? inHand(only, words, part) : null), [only, missing, words, part]);
  const film = React.useRef(hand);
  film.current = hand;
  const ready = Boolean(hand?.ready);
  /* what the film has had on it since it was last told what to try */
  const had = React.useRef<string | null>(null);
  React.useEffect(() => { had.current = null; if (ready) film.current?.tryOut(thing); }, [thing, ready]);
  /* the film that is no longer beside it has nothing tried on it */
  React.useEffect(() => () => film.current?.tryOut(null), []);

  const key = thing && handKey(thing);
  const tried = hand?.tried ? handKey(hand.tried) : null;
  /* only what the film let go of by itself: taken off it from here, as the Library is out of sight for a moment, it stays
     picked, and is tried again as soon as it is back */
  React.useEffect(() => {
    const was = had.current;
    had.current = tried;
    if (was && !tried && key === was) clearPicked();
  }, [tried, key]);

  /* a song tried is heard from the film: its row shows that */
  const song = only && key && key === tried && isHeard(only) && hand?.where?.on === 'film' ? only.key : null;
  const status = hand?.busy ? 'loading' as const : hand?.playing ? 'playing' as const : 'paused' as const;
  React.useEffect(() => { if (song) heardInFilm({ key: song, status }); }, [song, status]);
  React.useEffect(() => { if (!song) return undefined; return () => heardInFilm(null); }, [song]);
  /* the film played by the person: what was heard by itself gives way */
  const playing = Boolean(hand?.playing);
  React.useEffect(() => { if (live && playing) hush(); }, [playing, live]);
}

/**
 * The Library's desk: what every page of it shares. Who is at it (Chat or Studio), the film things go into, what the
 * page in front shows and in what order, and the few things that can be done to anything on it, by a press, a key, a
 * menu, a drag or the ＋ at its corner alike: pick it, hear it, enlarge it, star it, put it into the film.
 */
import * as React from 'react';
import type { Project } from '@/api';
import { lookup, useLanguage, useT, type Language } from '@/i18n';
import { BUILT_IN, byOpenFilm, setAdded, starFavorites, useLibraryFavorites } from '@/lib/library';
import type { Brand } from '@/lib/library-brands';
import { putBrand } from './brand-acts';
import { ownBrand, ownRole } from './subject-ready';
import { packKey, shelfActions } from '@/lib/library-places';
import { boardOf, BOARDS, librarySpot, sameSpot, showLibrarySpot, type LibraryKind, type LibrarySpot } from '@/lib/library-kinds';
import { clearPicked, isPicked, pickedNow, pressed, setPicked } from '@/lib/library-picked';
import { useLibraryPlace, type Place } from '@/lib/library-place';
import { putInto, takeOut, useFilms, type Films, type Put, type PutIn } from '@/lib/library-put';
import { openInAssets, revealInProject } from '@/lib/library-reveal';
import { roleActions } from '@/lib/library-roles';
import { ontoTimeline } from '@/lib/library-timeline';
import { say, sayError } from '@/lib/library-undo';
import { openProject } from '@/lib/navigate';
import type { Reference } from '@/lib/references';
import { sideHistory } from '@/lib/side-history';
import { starSaved, useStarredSaved } from '@/lib/saved';
import { wiringStore } from '@/shell/frame';
import { cell } from './cell';
import { isKeptLook } from './kept-look';
import { hear, hearFrom, hearOn, hush, isPlaying } from './listen';
import { openSkill } from './skill-dialog';
import { dropStock, forgetInFilm, inFilm, keepStock, putStock, stockPath, useStockPath } from './stock-take';
import { stretchOf } from './stretch';
import { isHeard, isMaterial, opens, type Thing, type ThingOf } from './things';
import { seconds } from './words';

export interface Desk {
  /** on the Library's own page, or beside the film (components/film-library, whose desk is this one with its own ways of pressing and putting in) */
  place: Place;
  /** the pages have what narrows and lays out, and what is known of a thing: the Library's own page */
  tools: boolean;
  lang: Language;
  /** this window's project */
  projectId: string | null;
  /** what the page in front shows, in the order it is seen */
  order: React.RefObject<readonly Thing[]>;
  /** a thing shown there, by its key */
  find: (key: string) => Thing | undefined;
  go: (spot: LibrarySpot) => void;
  /** a person of one's films, a thing saved to look at: its own page; and from there, back to where it was opened */
  open: (thing: Thing) => void;
  back: () => void;
  /** pressed: picked (and heard, when that is what one does with it); `from`: a line said in it, heard from that moment (s) */
  press: (thing: Thing, how?: { more?: boolean; to?: boolean; from?: number }) => void;
  /** all of these at once, or none of them when they all are already */
  pressAll: (things: readonly Thing[]) => void;
  /** `from`: at that moment of it (s) */
  enlarge: (thing: Thing, from?: number) => void;
  /** starred, or no longer when they all are; `give`: starred, whatever they were (let go of on 收藏) */
  star: (things: readonly Thing[], give?: true) => void;
  put: (things: readonly Thing[], film?: Project | null) => Promise<void>;
  /** beside a film, what there is to do with things there and nowhere else */
  beside?: {
    /** what the button says that puts these into the film; null: a film takes none of them */
    putWords: (things: readonly Thing[]) => string | null;
    /** what ＋ on a thing does, as Enter does with what is picked: into the film; of what a film does not take, said to the AI, a voice read with, a skill begun */
    plus: (thing: Thing) => { words: string; run: () => void; /** it is said to the AI, and marked so */ says?: boolean } | null;
    /** what takes it out of the film again; null: it is not in it */
    takeOut: (thing: Thing) => (() => void) | null;
    /** said to the AI: a tag in what one writes to it; undefined: there is none to write to */
    tell?: ((what: readonly Thing[] | Brand | Reference) => void) | undefined;
    /** what they are said to the AI by, let go of on what one writes to it; null: they are used some other way, which has begun */
    said?: ((things: readonly Thing[]) => Promise<Reference[] | null>) | undefined;
    /** whether the film takes any of these where they are let go of on its picture */
    onto: (things: readonly Thing[]) => boolean;
    /** the film's captions made: from what is said in it, from a file; undefined: nothing here makes them */
    caption?: ((from: 'speech' | 'file') => void) | undefined;
    /** files brought in from outside onto the film, by where they lie now: they go into it too */
    took: (paths: readonly string[]) => Promise<void>;
  };
}
/** What a desk of another place does in its own way: laid over the page's, which it is given to go on with. */
export type DeskOver = (desk: Desk) => Partial<Desk>;

/** What is seen large over the page, among what; `from`: a clip, at that moment (s). */
export const largeCell = cell<{ list: readonly Thing[]; at: number; from?: number } | null>(null);
/** What is looked for, in every kind. */
export const queryCell = cell('');
/* where a thing was opened from, and what had been looked for: back from its page is back to that */
let cameFrom: { from: LibrarySpot; words: string; to: string } | null = null;
/** The list a thing's own page belongs to: of a mood board, all of those; of one's people and brands, all of them. */
const listOf = ({ kind, at }: LibrarySpot): LibrarySpot => ({ kind, at: kind !== 'files' ? '' : boardOf(at) === null ? at : BOARDS });
/* words on their way to another place, where they are looked for next: going anywhere is done with what was looked for */
let carried = '';
export function searchIn(kind: LibraryKind, words: string, at = '', place?: Place): void {
  const now = librarySpot(place);
  if (now.kind === kind && now.at === at) { queryCell.set(words, place); return; }
  carried = words;
  showLibrarySpot({ kind, at }, place);
}
export const takeCarried = (): string => { const words = carried; carried = ''; return words; };

export const DeskContext = React.createContext<Desk | null>(null);
/** The film things go into, and the others there are. Beside a film it is that one, whichever the page has things go into. */
export function useTarget(): Films {
  const desk = React.useContext(DeskContext);
  const projectId = desk?.projectId ?? null, beside = desk?.place === 'film', away = !desk;
  const films = useFilms(projectId);
  /* a thing drawn outside the Library (the home's card of assets) goes into no film yet */
  return React.useMemo(() => (away ? { ...films, target: null } : beside ? { ...films, target: films.list?.find((one) => one.id === projectId) ?? null } : films), [films, away, beside, projectId]);
}
export function useDesk(): Desk {
  const desk = React.useContext(DeskContext);
  if (!desk) throw new Error('outside the Library');
  return desk;
}

/** What a star is kept under: a thing of the library's by its id, one's own file by its place. */
export const starId = (thing: Thing): string | null => (thing.kind === 'item' ? isKeptLook(thing) ? null : thing.item.id : thing.kind === 'voice' ? thing.key : thing.kind === 'own-voice' ? `own-voice:${thing.voice.uid}` : thing.kind === 'skill' ? `skill:${thing.skill.id}` : null);
/** Whether it can be seen as large as the window (Large). */
const isSeen = (thing: Thing): boolean => ['file', 'item', 'stock'].includes(thing.kind);
/** Whether a thing is starred, for a tile. */
export function useStarred(thing: Thing): boolean {
  const favorites = useLibraryFavorites();
  const files = useStarredSaved();
  /* a free photo is starred by being in one's library, starred there */
  const got = useStockPath(thing.kind === 'stock' ? thing.stock : null);
  if (thing.kind === 'stock') return Boolean(got) && files.has(got);
  if (thing.kind === 'file') return files.has(thing.file.path);
  const id = starId(thing);
  return id !== null && favorites.includes(id);
}

const fill = (text: string, values: Record<string, string | number>) => Object.entries(values).reduce((said, [key, value]) => said.replaceAll(`{${key}}`, String(value)), text);

export function DeskProvider({ projectId, over, children }: { projectId: string | null; over?: DeskOver | undefined; children: React.ReactNode }) {
  const t = useT();
  const lang = useLanguage();
  const place = useLibraryPlace();
  const films = useFilms(projectId);
  const favorites = useLibraryFavorites();
  const starredFiles = useStarredSaved();
  const order = React.useRef<readonly Thing[]>([]);
  const now = React.useRef({ films, favorites, starredFiles, t });
  now.current = { films, favorites, starredFiles, t };

  const desk = React.useMemo<Desk>(() => {
    const isStarred = (thing: Thing) => (thing.kind === 'file' ? now.current.starredFiles.has(thing.file.path) : now.current.favorites.includes(starId(thing) ?? ''));
    /* free photos and clips: into one's library, where they are starred */
    const starStock = async (things: readonly ThingOf<'stock'>[], give?: true) => {
      const { t: words, starredFiles: had } = now.current;
      if (!give && things.every(({ stock }) => had.has(stockPath(stock)))) { for (const { stock } of things) await starSaved(stockPath(stock), false); say(words('libraryPage.unstarred'), { undo: async () => { for (const { stock } of things) await starSaved(stockPath(stock), true); } }); return; }
      const came: { thing: ThingOf<'stock'>; path: string; fresh: boolean }[] = [];
      await Promise.all(things.map(async (thing) => {
        const fresh = !stockPath(thing.stock);
        try { const path = await keepStock(thing.stock); await starSaved(path, true); came.push({ thing, path, fresh }); } catch { /* said below */ }
      }));
      if (!came.length) { sayError(words('libraryPage.stockFailed')); return; }
      say(fill(words(came.length > 1 ? 'libraryPage.stockKeptMany' : 'libraryPage.stockKept'), { n: came.length }), {
        undo: async () => { for (const { thing, path, fresh } of came) { await starSaved(path, false); if (fresh) await dropStock(thing.stock, path); } },
      });
    };
    const star = async (given: readonly Thing[], give?: true) => {
      const { t: words } = now.current;
      const free = given.filter((thing): thing is ThingOf<'stock'> => thing.kind === 'stock');
      if (free.length) await starStock(free, give);
      const things = free.length ? given.filter((thing) => thing.kind !== 'stock') : given;
      const all = things.filter((thing) => thing.kind === 'file' || starId(thing));
      if (!all.length) return;
      /* all of them already: none; else those that are not yet */
      const on = give ?? !all.every(isStarred);
      const change = all.filter((thing) => isStarred(thing) !== on);
      if (!change.length) { say(words('libraryPage.starredThere')); return; }
      const set = async (starred: boolean) => {
        starFavorites(change.flatMap((thing) => starId(thing) ?? []), starred);
        for (const thing of change) if (thing.kind === 'file') await starSaved(thing.file.path, starred);
      };
      await set(on);
      /* one star is seen where it is given; several, or one taken away on the page that lists them, is said */
      /* what is ready-made is put among one's own; one's files are liked */
      const own = change.every((thing) => thing.kind !== 'file');
      const said = (one: string, many: string) => fill(words(change.length > 1 ? many : one), { n: change.length });
      if (change.length > 1 || !on || give) say(own ? said(on ? 'libraryPage.mineOne' : 'libraryPage.unmineOne', on ? 'libraryPage.mineMany' : 'libraryPage.unmineMany') : on ? said('libraryPage.starredOne', 'libraryPage.starredMany') : said('libraryPage.unstarred', 'libraryPage.unstarredMany'), { undo: () => set(!on) });
    };
    const desk: Desk = {
      place, tools: place === 'page', lang, projectId, order, star,
      find: (key) => order.current.find((thing) => thing.key === key) ?? pickedNow<Thing>().list.find((thing) => thing.key === key),
      go: (spot) => showLibrarySpot(spot),
      open: (thing) => {
        const spot: LibrarySpot | null = thing.kind === 'role' ? { kind: 'role', at: thing.role.id } : thing.kind === 'brand' ? { kind: 'brand', at: thing.brand.id } : null;
        if (!spot) return;
        const words = queryCell.get();
        const from = listOf(librarySpot());
        cameFrom = words || !sameSpot(from, listOf(spot)) ? { from, words, to: spot.at } : null;
        clearPicked();
        queryCell.set('');
        showLibrarySpot(spot);
      },
      back: () => {
        const now = librarySpot();
        /* gone on from what was opened there since: that way back is over */
        const to = cameFrom?.to === now.at ? cameFrom : null;
        cameFrom = null;
        if (!to) { showLibrarySpot(listOf(now)); return; }
        searchIn(to.from.kind, to.words, to.from.at);
      },
      press: (thing, how = {}) => {
        const more = how.more === true;
        const was = isPicked(thing.key);
        const picked = pickedNow<Thing>();
        /* a line of it: the file is picked, and stays so as another of its lines is pressed */
        if (how.from !== undefined && thing.kind === 'file' && !how.to) {
          if (!was || (!more && picked.list.length > 1)) setPicked(pressed<Thing>(picked, thing, more ? 'more' : 'one', order.current));
          hearFrom(thing, how.from);
          return;
        }
        /* the one picked already, pressed again: a song pauses and goes on */
        if (!more && !how.to && was && picked.list.length === 1) { if (isHeard(thing)) hear(thing); return; }
        setPicked(pressed<Thing>(picked, thing, how.to ? 'to' : more ? 'more' : 'one', order.current));
        if (!isHeard(thing)) return;
        if (isPicked(thing.key)) hearOn(thing); else if (isPlaying(thing.key)) hush();
      },
      pressAll: (things) => {
        const picked = pickedNow<Thing>();
        const keys = new Set(things.map((thing) => thing.key));
        const had = things.every((thing) => isPicked(thing.key));
        setPicked({ anchor: things[0]?.key ?? null, list: had ? picked.list.filter((thing) => !keys.has(thing.key)) : [...picked.list.filter((thing) => !keys.has(thing.key)), ...things] });
      },
      enlarge: (thing, from) => {
        if (opens(thing)) { desk.open(thing); return; }
        /* a skill seen large is its own window: what it makes, playing, and the little there is to give it */
        if (thing.kind === 'skill') { void openSkill(thing.skill, pickedNow<Thing>().list); return; }
        const list = order.current.filter(isSeen);
        const at = list.findIndex((one) => one.key === thing.key);
        if (at < 0 && !isSeen(thing)) return;
        hush();
        largeCell.set({ ...(at < 0 ? { list: [thing], at: 0 } : { list, at }), ...(from === undefined ? {} : { from }) });
      },
      put: async (things, film = now.current.films.target) => {
        const { t: words } = now.current;
        if (!film) return;
        const material = things.filter(isMaterial);
        /* someone of one's films: their pictures go in, where the agent and the canvas look for them */
        const roles = things.filter((thing): thing is ThingOf<'role'> => thing.kind === 'role');
        for (const thing of things) if (thing.kind === 'brand') { const brand = await ownBrand(thing.brand).catch(() => null); if (brand) await putBrand(desk, brand, film); else sayError(words('libraryPage.failed')); }
        const looks = things.filter((thing) => !isMaterial(thing) && thing.kind !== 'role' && thing.kind !== 'brand');
        const all = material.length + roles.length;
        if (all) {
          /* a free photo that is in the library already goes from there; another is downloaded into the film */
          const free = material.filter((thing): thing is ThingOf<'stock'> => thing.kind === 'stock' && !stockPath(thing.stock));
          const near = material.flatMap((thing): PutIn[] => (thing.kind === 'file' ? [{ path: thing.file.path, linked: Boolean(thing.file.link) }]
            : thing.kind === 'item' ? [{ path: `${BUILT_IN}/${thing.item.id}`, item: thing.item.id }] : thing.kind === 'stock' && stockPath(thing.stock) ? [{ path: stockPath(thing.stock) }] : []));
          const put: Put | null = near.length ? await putInto(film.id, near).catch(() => null) : { landed: [], had: 0, failed: 0, at: new Map() };
          const cast: string[][] = [];
          if (put) {
            for (const { role } of roles) {
              const fresh = await ownRole(role).then((own) => roleActions.into(own.id, film.id)).catch(() => null);
              if (!fresh) put.failed += 1; else if (fresh.length) cast.push(fresh); else put.had += 1;
            }
            const got = await Promise.all(free.map(async ({ stock }) => (inFilm(stock, film.id) ? 'had' as const : putStock(stock, film.id).then((to) => ({ from: stock.uid, to }), () => 'failed' as const))));
            for (const one of got) if (one === 'had') put.had += 1; else if (one === 'failed') put.failed += 1; else put.landed.push(one);
            if (free.length === all && put.failed === free.length) { sayError(words('libraryPage.stockFailed')); return; }
          }
          const came = (put?.landed.length ?? 0) + cast.length;
          if (!put || (put.failed && !came && !put.had)) { sayError(fill(words('libraryPage.putFailed'), { film: film.name })); return; }
          const open = film.id === projectId ? { label: words('libraryPage.backToFilm'), run: () => sideHistory.leave() } : { label: words('libraryPage.openFilm'), run: () => openProject(film.id) };
          /* only a part of a clip is meant: that goes on the timeline too, and not only among the film's files */
          const parts = material.flatMap((thing) => {
            const [part, to] = thing.kind === 'file' ? [stretchOf(thing.file.path), put.at.get(thing.file.path)] : [];
            return part && to && thing.kind === 'file' ? [{ file: { ...thing.file, path: to }, part }] : [];
          });
          const line = parts.length ? await ontoTimeline(film.id, parts, film.id === projectId ? wiringStore.get()?.library?.placePart : undefined) : null;
          if (!looks.length) {
            const undo = async () => { await line?.back(); await takeOut(film.id, put.landed); forgetInFilm(film.id, new Set(put.landed.map((one) => one.to))); for (const fresh of cast) await roleActions.outOf(film.id, fresh); };
            const [first] = parts;
            if (line && first && line.placed < parts.length) say(fill(words('libraryPage.putNotPlaced'), { film: film.name }), { ...(came || line.placed ? { undo } : {}), also: open });
            else if (line && first && all === 1) say(fill(words('libraryPage.putPart'), { name: material[0]!.name, n: seconds((first.part.to - first.part.from) * 1000, words), film: film.name }), { undo, also: open });
            else if (line && !put.failed) say(fill(words('libraryPage.putParts'), { film: film.name, n: all }), { undo, also: open });
            else if (!came && !line) say(fill(words(all > 1 ? 'libraryPage.allThere' : 'libraryPage.there'), { film: film.name }), { also: open });
            else say(fill(words(put.failed ? 'libraryPage.putSome' : all > 1 ? 'libraryPage.putMany' : 'libraryPage.put'), { film: film.name, n: Math.max(came, line?.placed ?? 0), failed: put.failed }), { undo, also: open });
            return;
          }
        }
        /* a look, a voice, a title: put on the film's own picture, in its editor, opened on it */
        const [look] = looks;
        const where = look?.kind === 'item' ? { cat: look.item.cat, group: look.item.group, kind: look.item.kind, one: look.item.id }
          : look?.kind === 'voice' || look?.kind === 'own-voice' ? { cat: 'voice', one: look.key, voiceModel: look.voiceModel } : null;
        if (!where) return;
        clearPicked();
        hush();
        if (film.id === projectId) { openInAssets(where.cat, where.group, where.kind, where.one, where.voiceModel); return; }
        const at = !where.group ? undefined : where.cat === 'text' ? `${where.kind === 'page' ? 'tpl' : 'art'}:${where.group}` : where.group;
        revealInProject(film.id, { category: where.cat, ...(at ? { group: at } : {}), one: where.one, ...(where.voiceModel ? { voiceModel: where.voiceModel } : {}) });
        openProject(film.id);
      },
    };
    return over ? Object.assign(desk, over({ ...desk })) : desk;
  }, [place, lang, projectId, over]);
  return <DeskContext.Provider value={desk}>{children}</DeskContext.Provider>;
}

/** Take a pack out of the library, with a way back: OpenFilm's own is hidden, one of the Community's is no longer added. */
export async function putAway(group: string, name: string): Promise<void> {
  const own = byOpenFilm(group.split('/')[0]!);
  const set = async (there: boolean) => { if (own) await shelfActions.hide(packKey(group), !there); else setAdded(group, there); };
  try { await set(false); } catch { sayError(lookup('libraryPage.failed')); return; }
  say(fill(lookup('libraryPage.packAway'), { name }), { undo: () => set(true) });
}
export { fill };

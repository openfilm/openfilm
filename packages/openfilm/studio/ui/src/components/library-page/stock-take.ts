/**
 * A free photo or clip taken: downloaded into one's own library (a star, a film begun with it) or straight into a film.
 * What is on its way is known by its key, so its tile says so wherever it is seen; one that is in the library already
 * is not downloaded again.
 */
import { lookup } from '@/i18n';
import { say, sayError } from '@/lib/library-undo';
import { getStock, type Stock } from '@/lib/library-stock';
import { gotPath, useGotPath } from '@/lib/library-wall';
import { refreshSaved, SAVED, savedActions } from '@/lib/saved';
import { cell } from './cell';
import type { ThingOf } from './things';
import { fillIn } from './words';

/** Those being downloaded, by their `uid`. */
export const comingCell = cell<ReadonlySet<string>>(new Set(), true);
const coming = (uid: string, on: boolean) => { const next = new Set(comingCell.get()); if (on) next.add(uid); else next.delete(uid); comingCell.set(next); };

/* got a moment ago, before the wall has read its files again; by their pages at the sites */
const freshCell = cell<ReadonlyMap<string, string>>(new Map(), true);
const freshen = (page: string, path: string | null) => { const next = new Map(freshCell.get()); if (path) next.set(page, path); else next.delete(page); freshCell.set(next); };
/** Where it is in one's library; '' when it is not. */
export const stockPath = (one: Stock): string => gotPath(one.page) || freshCell.get().get(one.page) || '';
export function useStockPath(one: Stock | null): string {
  const page = one?.page ?? '';
  const got = useGotPath(page);
  const fresh = freshCell.use().get(page) ?? '';
  return got || fresh;
}

const underway = new Map<string, Promise<string>>();
/** Into the library, in a folder of its own; what is there already stays where it is. */
export function keepStock(one: Stock): Promise<string> {
  const had = stockPath(one);
  if (had) return Promise.resolve(had);
  let going = underway.get(one.uid);
  if (!going) {
    coming(one.uid, true);
    going = getStock(one, { folder: `${SAVED}/${lookup('libraryKinds.stock')}` }).then((path) => { freshen(one.page, path); refreshSaved(); return path; })
      .finally(() => { underway.delete(one.uid); coming(one.uid, false); });
    underway.set(one.uid, going);
  }
  return going;
}
/** Out of the library again (Undo). */
export async function dropStock(one: Stock, path: string): Promise<void> {
  freshen(one.page, null);
  if (await savedActions.unmake(path) !== 'ok') throw new Error('remove');
}
/** Several kept in one's library at once, with a way back. */
export async function keepAll(things: readonly ThingOf<'stock'>[]): Promise<void> {
  const came = (await Promise.all(things.map(({ stock }) => keepStock(stock).then((path) => ({ stock, path }), () => null)))).flatMap((one) => (one ? [one] : []));
  if (!came.length) { sayError(lookup('libraryPage.stockFailed')); return; }
  say(fillIn(lookup(came.length > 1 ? 'libraryPage.stockKeptMany' : 'libraryPage.stockKept'), { n: came.length }), { undo: async () => { for (const { stock, path } of came) await dropStock(stock, path); } });
}

/* which film has which, for as long as the window is open: pressed twice, it is not put in twice */
const inFilms = new Map<string, string>();
export const inFilm = (one: Stock, film: string): string => inFilms.get(`${film} ${one.uid}`) ?? '';
export const forgetInFilm = (film: string, paths: ReadonlySet<string>): void => { for (const [key, path] of inFilms) if (key.startsWith(`${film} `) && paths.has(path)) inFilms.delete(key); };
/** Into a film's own files. */
export async function putStock(one: Stock, film: string): Promise<string> {
  coming(one.uid, true);
  try {
    const path = await getStock(one, { project: film });
    inFilms.set(`${film} ${one.uid}`, path);
    return path;
  } finally { coming(one.uid, false); }
}

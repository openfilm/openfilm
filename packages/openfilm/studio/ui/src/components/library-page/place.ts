/**
 * A place among one's files, by its name in the address: a folder, what was not put anywhere yet, what a model made, what
 * a film uses, a folder that fills itself; all of them. What it is called, what is said of it, and the files in it.
 */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { filmOf, folderOf, LOOSE, MADE, smartOf } from '@/lib/library-kinds';
import { relOf, useLibraryPlaces, type SmartFolder } from '@/lib/library-places';
import { findFiles, isCondition, narrowed, type Condition, type Known } from '@/lib/library-search';
import type { SeenThings, Shown } from '@/lib/library-seen';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { useTarget } from './desk';
import { useFolders } from './folders';
import { labelOf, type KnownNow } from './narrow';
import { useSays } from './says';
import { fillIn } from './words';

export interface Place {
  title: string;
  say?: string | undefined;
  files: readonly OwnFile[];
  /** the folder it is, by its path among them */
  dir: string;
  /** a film's id */
  film: string;
  /** a folder that fills itself, with the moments of the clips its words find */
  smart?: SmartFolder | undefined;
  shown: readonly Shown[];
  /** it is there no longer */
  gone: boolean;
}
const NONE: readonly Shown[] = [];

export const conditionsOf = (one: SmartFolder): readonly Condition[] => one.conditions.filter(isCondition);
/** What it keeps, in a few words: what fits comes in by itself, so it is said what fits. */
const told = (one: SmartFolder, lang: string, seen: SeenThings | null) => [...(one.within ? [one.within.split('/').at(-1)!] : []), ...conditionsOf(one).map((id) => labelOf(id, lang, seen)), ...(one.words ? [one.words] : [])].join(' · ');
const beneath = (dir: string, top: string) => dir === top || dir.startsWith(`${top}/`);
/** The files a folder that fills itself has now. `found`: what else its words find, by what is seen and said in it. */
export function filesOfSmart(one: SmartFolder, files: readonly OwnFile[], known: Known, found: ReadonlySet<string>): readonly OwnFile[] {
  const words = one.words.split(' ').filter(Boolean);
  const top = one.within ? relOf(one.within) : '';
  const fit = narrowed(top ? files.filter((file) => beneath(file.dir, top)) : files, conditionsOf(one), known);
  if (!words.length) return fit;
  const named = new Set(findFiles(fit, { conditions: [], words }, known));
  return fit.filter((file) => named.has(file) || found.has(file.path));
}

/** `at`: ''  and any that is there no longer: all of them. */
export function usePlace(at: string, known: KnownNow): Place {
  const t = useT();
  const lang = useLanguage();
  const wall = useLibraryWall();
  const { inbox, loose } = useFolders();
  const { ready, smart } = useLibraryPlaces();
  const { list: films } = useTarget();
  const named = folderOf(at) ?? '';
  const isLoose = at === LOOSE || Boolean(named && inbox && named === relOf(inbox));
  const dir = isLoose ? '' : named;
  const film = filmOf(at) ?? '';
  const own = smartOf(at);
  const itself = own === null ? undefined : smart.find((one) => one.id === own);
  const { shown, said } = useSays(itself?.words ?? '');
  return React.useMemo(() => {
    const { files } = wall;
    const base = { dir, film, shown: NONE, gone: false };
    const count = (n: number) => (n ? fillIn(t(n === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many'), { n: n.toLocaleString() }) : undefined);
    if (dir) { const its = files.filter((file) => beneath(file.dir, dir)); return { ...base, title: dir.split('/').at(-1)!, say: count(its.length), files: its }; }
    if (isLoose) return { ...base, title: t('libraryKinds.loose'), say: t('libraryPage.looseSay'), files: files.filter(loose) };
    if (at === MADE) return { ...base, title: t('libraryPage.kind_made'), say: t('libraryPage.madeSay'), files: files.filter((file) => file.made) };
    if (film) { const its = files.filter((file) => file.used?.includes(film)); return { ...base, title: films?.find((one) => one.id === film)?.name ?? '', say: its.length ? fillIn(t(its.length === 1 ? 'libraryPage.filmSay_one' : 'libraryPage.filmSay_many'), { n: its.length.toLocaleString() }) : undefined, files: its, gone: Boolean(films && !films.some((one) => one.id === film)) }; }
    if (itself) return { ...base, title: itself.name, say: fillIn(t('libraryPage.smartSay'), { what: told(itself, lang, known.seen) }), smart: itself, shown, files: filesOfSmart(itself, files, known, new Set([...shown, ...said].map((one) => one.path))) };
    return { ...base, title: t('libraryKinds.files'), say: t('libraryKinds.filesSay'), files, gone: own !== null && ready };
  }, [wall, at, dir, isLoose, film, films, itself, own, ready, loose, known, shown, said, lang, t]);
}

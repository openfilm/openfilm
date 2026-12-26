/**
 * A place among one's files, by its name in the address: a folder, a disk, a tag, what was used last, what a model made, what
 * a film uses; all of them. What it is called, what is said of it, and the files in it.
 */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { useFileSpaces } from '@/lib/file-spaces';
import { spaceWord } from '@/i18n/library-files';
import { diskOf } from '@/lib/library-away';
import { diskAt, filmOf, folderOf, MADE, RECENT, STARRED, tagOf } from '@/lib/library-kinds';
import { relOf } from '@/lib/library-places';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { useTarget } from './desk';
import { nameOfDir, useFolders } from './folders';
import type { KnownNow } from './narrow';
import { fillIn } from './words';

export interface Place {
  title: string;
  say?: string | undefined;
  files: readonly OwnFile[];
  /** the folder it is, by its path among them */
  dir: string;
  /** a film's id */
  film: string;
  /** a disk or a card, by its name */
  disk?: string;
  /** they come in an order of their own: the last used first */
  given?: boolean;
  /** it is there no longer */
  gone: boolean;
}
/** How many of those used last are shown. */
const RECENTLY = 200;

export const beneath = (dir: string, top: string) => dir === top || dir.startsWith(`${top}/`);

/** `at`: ''  and any that is there no longer: all of them. `deep`: a folder with what is in the folders in it. */
export function usePlace(at: string, known: KnownNow, deep = true): Place {
  const t = useT();
  const lang = useLanguage();
  const wall = useLibraryWall();
  const { inbox } = useFolders();
  const { list: films } = useTarget();
  const { scope, ready: loaded } = useFileSpaces();
  const raw = folderOf(at) ?? '';
  const named = loaded && scope.contains(raw) && raw !== scope.active.dir ? raw : '';
  /* the folder things land in is not one of one's own: what is in it is among all of them */
  const dir = inbox && named === relOf(inbox) ? '' : named;
  const film = filmOf(at) ?? '';
  /* when the film a file is in was worked on last */
  const worked = React.useMemo(() => (at === RECENT ? new Map((films ?? []).map((one) => [one.id, one.openedAt])) : null), [at, films]);
  const { starred } = known;
  return React.useMemo(() => {
    const { files } = wall;
    const base = { dir, film, gone: false };
    const count = (n: number) => (n ? fillIn(t(n === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many'), { n: n.toLocaleString() }) : undefined);
    if (dir) { const its = files.filter((file) => (deep ? beneath(file.dir, dir) : file.dir === dir)); return { ...base, title: nameOfDir(dir, t), say: count(its.length), files: its }; }
    if (at === RECENT) {
      const last = (file: OwnFile) => Math.max(0, ...(file.used ?? []).map((id) => worked?.get(id) ?? 0));
      return { ...base, title: spaceWord(lang, 'recent'), say: spaceWord(lang, 'recentSay'), given: true, files: files.map((file) => ({ file, at: last(file) })).filter((one) => one.at).sort((a, b) => b.at - a.at || b.file.takenMs - a.file.takenMs).slice(0, RECENTLY).map((one) => one.file) };
    }
    if (at === STARRED) return { ...base, title: spaceWord(lang, 'starred'), files: files.filter((file) => starred.has(file.path)) };
    const disk = diskAt(at);
    if (disk !== null) {
      const on = Object.entries(wall.links).filter(([, link]) => diskOf(link.to) === disk);
      const dirs = on.map(([path]) => relOf(path));
      return { ...base, title: disk, disk, files: files.filter((file) => dirs.some((dir) => beneath(file.dir, dir)) || on.some(([path]) => path === file.path)), gone: wall.ready && !on.length };
    }
    const tag = tagOf(at);
    if (tag !== null) return { ...base, title: tag, files: files.filter((file) => file.tags?.includes(tag)) };
    if (at === MADE) return { ...base, title: t('libraryPage.kind_made'), say: t('libraryPage.madeSay'), files: files.filter((file) => file.made) };
    if (film) { const its = files.filter((file) => file.used?.includes(film)); return { ...base, title: films?.find((one) => one.id === film)?.name ?? '', say: its.length ? fillIn(t(its.length === 1 ? 'libraryPage.filmSay_one' : 'libraryPage.filmSay_many'), { n: its.length.toLocaleString() }) : undefined, files: its, gone: Boolean(films && !films.some((one) => one.id === film)) }; }
    return { ...base, title: spaceWord(lang, 'all'), say: count(files.length), files };
  }, [wall, at, dir, film, films, lang, t, worked, starred, deep]);
}

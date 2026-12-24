/**
 * Where to: a place among one's files by its name (⌘J), or the folder these files are to go into (⇧⌘J), typed and
 * picked with the arrows. A name there is none of yet makes the folder.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Bookmark, FolderPlus, HardDrive, Inbox, LayoutGrid, Sparkles, WandSparkles } from 'lucide-react';
import { useT } from '@/i18n';
import { comesAndGoes } from '@/lib/library-away';
import { filesByFilm, type FolderNode } from '@/lib/library-folders';
import { LIKED } from '@/lib/library-kept';
import { filmPlace, folderPlace, LOOSE, MADE, REFS, showLibrarySpot, smartPlace } from '@/lib/library-kinds';
import { useLibraryPlaces } from '@/lib/library-places';
import { sayError } from '@/lib/library-undo';
import { useLibraryWall } from '@/lib/library-wall';
import { SAVED, savedActions } from '@/lib/saved';
import { safeName } from '@/lib/workspace-resources';
import { queryCell, useTarget } from './desk';
import { FilmPicture } from './Dock';
import { FolderMark } from './folder-menu';
import { awayWord, useFolders } from './folders';
import css from './jump.module.css';
import { jumpCell } from './jump';
import { likeCell } from './moments';
import { moveFiles } from './own-files';
import type { OwnFile } from '@/lib/library-wall';
import { fillIn } from './words';

export function FolderJump() {
  const open = jumpCell.use();
  return open ? <Opened files={open.files} /> : null;
}

/** `under`: the folders it is in, outermost first; `path`: where files go, when they can go there. */
interface Goal { id: string; name: string; under?: string; mark: React.ReactNode; count?: number; path?: string; at: string }
const fold = (text: string) => text.toLowerCase().normalize('NFKC');

function Opened({ files }: { files?: readonly OwnFile[] | undefined }) {
  const t = useT();
  const wall = useLibraryWall();
  const folders = useFolders();
  const { smart, colors } = useLibraryPlaces();
  const { list: films } = useTarget();
  const [typed, setTyped] = React.useState('');
  const [active, setActive] = React.useState(0);
  const list = React.useRef<HTMLDivElement>(null);
  const field = React.useRef<HTMLInputElement>(null);
  const close = () => jumpCell.set(null);

  const all = React.useMemo((): Goal[] => {
    const goals: Goal[] = [];
    const icon = { size: 16, strokeWidth: 1.7, 'aria-hidden': true } as const;
    const loose = wall.files.filter(folders.loose).length;
    const pictures = files?.every((file) => file.kind === 'image' || file.kind === 'video') ?? true;
    if (!files) goals.push({ id: 'all', at: '', name: t('libraryPage.everything'), mark: <LayoutGrid {...icon} />, count: wall.files.length });
    if (files ? folders.inbox : loose) goals.push({ id: LOOSE, at: LOOSE, name: t('libraryKinds.loose'), mark: <Inbox {...icon} />, count: loose, path: folders.landing });
    if (!files && wall.files.some((file) => file.made)) goals.push({ id: MADE, at: MADE, name: t('libraryPage.kind_made'), mark: <Sparkles {...icon} /> });
    if (pictures) goals.push({ id: REFS, at: REFS, name: t('libraryKinds.ref'), mark: <Bookmark {...icon} />, count: wall.liked.length, path: LIKED });
    if (!files) for (const one of smart) goals.push({ id: smartPlace(one.id), at: smartPlace(one.id), name: one.name, mark: <WandSparkles {...icon} /> });
    const walk = (node: FolderNode, path: string, name: string, under: readonly string[], drive: boolean) => {
      goals.push({ id: path, at: folderPlace(node.dir), name, under: under.join(' / '), mark: drive ? <HardDrive {...icon} /> : <FolderMark color={colors[path]} kids={node.kids.length > 0} />, count: node.n, path });
      for (const kid of node.kids) walk(kid, `${SAVED}/${kid.dir}`, kid.name, [...under, name], false);
    };
    for (const { node, path, name, own } of folders.top) if (!files || !awayWord(own ?? {})) walk(node, path, name, [], Boolean(own?.link && comesAndGoes(own.link.to)));
    if (!files) { const used = filesByFilm(wall.files); for (const film of films ?? []) if (used.has(film.id)) goals.push({ id: filmPlace(film.id), at: filmPlace(film.id), name: film.name, under: t('libraryPage.inFilms'), mark: <FilmPicture film={film} square />, count: used.get(film.id)! }); }
    return goals;
  }, [files, wall.files, wall.liked, folders, smart, colors, films, t]);

  const words = fold(typed).split(/\s+/).filter(Boolean);
  const shown = React.useMemo(() => {
    if (!words.length) return all;
    const rank = ({ name, under = '' }: Goal) => { const said = fold(name); return words.every((word) => said.includes(word)) ? (said.startsWith(words[0]!) ? 0 : 1) : words.every((word) => `${said} ${fold(under)}`.includes(word)) ? 2 : 3; };
    return all.map((goal, i) => ({ goal, i, at: rank(goal) })).filter((one) => one.at < 3).sort((a, b) => a.at - b.at || a.i - b.i).map((one) => one.goal);
  }, [all, words.join(' ')]);
  const fresh = files && safeName(typed) && !all.some((goal) => fold(goal.name) === fold(typed.trim())) ? safeName(typed) : '';
  const rows = shown.length + (fresh ? 1 : 0);
  const at = Math.min(active, Math.max(0, rows - 1));
  React.useEffect(() => { field.current?.focus(); }, []);
  React.useLayoutEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at, shown]);

  const pick = async (goal: Goal | undefined) => {
    close();
    if (!goal) {
      const path = `${SAVED}/${fresh}`;
      const made = await savedActions.newFolder(path).catch(() => 'failed');
      if (made === 'ok') await moveFiles(files!, path, fresh); else sayError(t(made === 'taken' ? 'libraryPage.nameTaken' : 'libraryPage.failed'));
    } else if (files) await moveFiles(files, goal.path!, goal.name);
    else { queryCell.set(''); likeCell.set(null); showLibrarySpot({ kind: 'files', at: goal.at }); }
  };
  const title = files ? (files.length > 1 ? fillIn(t('libraryPage.whereMany'), { n: files.length }) : fillIn(t('libraryPage.whereOne'), { name: files[0]!.name })) : t('libraryPage.whereTo');
  return createPortal(
    <div className={css.veil} onPointerDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className={css.box} role="dialog" aria-modal="true" aria-label={title} data-library-jump={files ? 'put' : 'go'}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          event.stopPropagation();
          if (event.key === 'Escape') { event.preventDefault(); close(); }
          else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (rows) setActive((at + (event.key === 'ArrowDown' ? 1 : rows - 1)) % rows); }
          else if (event.key === 'Enter' && rows) { event.preventDefault(); void pick(shown[at]); }
        }}>
        <input ref={field} role="combobox" aria-expanded aria-controls="library-jump" aria-activedescendant={rows ? `library-jump-${at}` : undefined} value={typed} placeholder={title} aria-label={title} spellCheck={false} onChange={(event) => { setTyped(event.target.value); setActive(0); }} />
        <div ref={list} id="library-jump" role="listbox" aria-label={title}>
          {shown.map((goal, i) => (
            <div key={goal.id} id={`library-jump-${i}`} role="option" aria-selected={i === at} className={css.row} data-jump={goal.at || 'all'} onPointerMove={() => { if (i !== at) setActive(i); }} onClick={() => void pick(goal)}>
              <span className={css.mark}>{goal.mark}</span><b>{goal.name}</b>{goal.under ? <span className={css.under}>{goal.under}</span> : null}{goal.count === undefined ? null : <small>{goal.count.toLocaleString()}</small>}
            </div>
          ))}
          {fresh ? <div id={`library-jump-${shown.length}`} role="option" aria-selected={at === shown.length} className={css.row} data-jump-new="" onPointerMove={() => { if (at !== shown.length) setActive(shown.length); }} onClick={() => void pick(undefined)}><span className={css.mark}><FolderPlus size={16} strokeWidth={1.7} aria-hidden /></span><b>{fillIn(t('libraryPage.makeNamed'), { name: fresh })}</b></div> : null}
          {rows ? null : <p>{t('libraryPage.noFolderSo')}</p>}
        </div>
      </div>
    </div>, document.body,
  );
}

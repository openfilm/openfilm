/**
 * One's folders beside one's files, in Studio: what was not put anywhere yet, what a model made and what one learns
 * from; the folders, each in the one it is in; and the films that have something from here, each with its own files,
 * which nobody had to put together.
 *
 * What was thrown away waits at its foot, there wherever one is among the folders.
 *
 * It stands on the page's own ground, without a frame, and folds away by the button over it (Frame). A folder pressed is
 * its files; one that has others in it shows them, and pressed again folds, as the Library's own row does at the left.
 * Whatever is dragged over it goes where it is let go of (column-drops).
 *
 * The arrows go through it once the keyboard is in it (Tab): up and down to the next, right and left to unfold and fold.
 * Pressed by hand, it does not keep the keyboard: that is the files'.
 */
import * as React from 'react';
import { ArrowUpRight, Bookmark, ChevronRight, ChevronUp, Ellipsis, FolderPlus, HardDrive, Inbox, LayoutGrid, MoreHorizontal, Plus, Search, Sparkles, Trash2, WandSparkles } from 'lucide-react';
import { useT } from '@/i18n';
import { comesAndGoes } from '@/lib/library-away';
import { useBinned } from '@/lib/library-binned';
import { clampColumn, COLUMN_WIDTH, setFolderColumn, unfoldFolder, unfoldTo, useFolderColumn } from '@/lib/library-column';
import { filesByFilm, type FolderNode } from '@/lib/library-folders';
import { BIN, filmPlace, folderOf, folderPlace, LOOSE, MADE, REFS, showLibrarySpot, smartPlace } from '@/lib/library-kinds';
import { useLibraryPlaces, type OwnFolder } from '@/lib/library-places';
import { sayError } from '@/lib/library-undo';
import { useLibraryWall } from '@/lib/library-wall';
import { openProject } from '@/lib/navigate';
import { SAVED, useStarredSaved } from '@/lib/saved';
import { shortcutHint } from '@/lib/shortcut-hint';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Unfold } from '../Unfold';
import { dragFolder, dropOver, heldFolderCell, type Side } from './column-drops';
import css from './column.module.css';
import { queryCell, useTarget } from './desk';
import { FilmPicture } from './Dock';
import { heldCell } from './drag';
import { folderEntries, FolderMark } from './folder-menu';
import { awayWord, useFolders } from './folders';
import { jumpCell } from './jump';
import { likeCell } from './moments';
import { askToDelete, chooseFiles, newFolderFor } from './own-files';
import { conditionsOf, filesOfSmart } from './place';
import { beginSmart, smartEntries } from './smart';
import { fillIn } from './words';

/** How many films are listed before one asks for all of them. */
const FILMS = 5;
/** From this many folders on, one is looked for by its name. */
const MANY = 12;
/** How long something is held over a folder before it unfolds (ms). */
const HOLD = 350;

/** Go to a place among one's files, whatever was looked for. */
function goTo(at: string): void {
  queryCell.set('');
  likeCell.set(null);
  showLibrarySpot({ kind: 'files', at });
}

interface Menu { x: number; y: number; at: string; items: readonly ContextMenuEntry[] }

/** `lit`: the place that is shown, null for none of them; `onOver`: something is held over it, and no longer over the files. */
export function FolderColumn({ lit, onOver }: { lit: string | null; onOver: () => void }) {
  const t = useT();
  const wall = useLibraryWall();
  const folders = useFolders();
  const { smart, colors } = useLibraryPlaces();
  const { list: films } = useTarget();
  const { width, opened, films: whole } = useFolderColumn();
  const { items: gone, days } = useBinned();
  const nav = React.useRef<HTMLElement>(null);
  const [menu, setMenu] = React.useState<Menu | null>(null);
  const loose = React.useMemo(() => wall.files.filter(folders.loose).length, [wall.files, folders]);
  const made = React.useMemo(() => wall.files.filter((file) => file.made).length, [wall.files]);
  const used = React.useMemo(() => filesByFilm(wall.files), [wall.files]);
  const its = React.useMemo(() => (films ?? []).filter((film) => used.has(film.id)), [films, used]);
  /* how many each folder that fills itself has, where the files say it by themselves: not what is found by its words, or by what is seen */
  const starred = useStarredSaved();
  const smartCounts = React.useMemo(() => new Map(smart.filter((one) => !one.words && !conditionsOf(one).some((id) => /^(sees|color):/.test(id))).map((one) => [one.id, filesOfSmart(one, wall.files, { starred }, new Set()).length])), [smart, wall.files, starred]);

  /* the way to the folder one is in is unfolded, and its row in sight */
  const dir = lit === null ? null : folderOf(lit);
  React.useEffect(() => { if (dir) unfoldTo(dir); }, [dir]);
  const bring = React.useCallback(() => { nav.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, []);
  React.useLayoutEffect(() => { if (wall.ready) bring(); }, [lit, wall.ready, bring]);

  /* one row at a time has the keyboard's stop: the one shown, when it is in sight */
  const sight = new Set<string>(['', ...(loose || lit === LOOSE ? [LOOSE] : []), ...(made || lit === MADE ? [MADE] : []), REFS, BIN, ...smart.map(({ id }) => smartPlace(id)), ...its.map(({ id }) => filmPlace(id))]);
  const look = (node: FolderNode) => { sight.add(folderPlace(node.dir)); if (opened.includes(node.dir)) node.kids.forEach(look); };
  folders.top.forEach(({ node }) => look(node));
  const stop = lit !== null && sight.has(lit) ? lit : '';

  const ask = (event: { clientX: number; clientY: number }, at: string, items: readonly ContextMenuEntry[]) => setMenu({ x: event.clientX, y: event.clientY, at, items });
  const row = (at: string, rest: Omit<RowProps, 'at' | 'lit' | 'stop' | 'asked'>) => <Row key={at || 'all'} at={at} lit={at === lit} stop={at === stop} asked={menu?.at === at} {...rest} />;

  const branch = (node: FolderNode, { path, name, own }: { path: string; name: string; own?: OwnFolder }, deep: number): React.ReactNode => {
    const at = folderPlace(node.dir);
    const kids = node.kids.length > 0;
    const open = kids && opened.includes(node.dir);
    const link = own?.link;
    const away = awayWord(own ?? {});
    const turn = () => unfoldFolder(node.dir, !open);
    return (
      <React.Fragment key={path}>
        {row(at, {
          name, deep, path, own: Boolean(own), away: Boolean(away), ...(kids ? { open, onTurn: turn } : {}),
          mark: link && comesAndGoes(link.to) ? <HardDrive size={16} strokeWidth={1.7} aria-hidden /> : <FolderMark color={colors[path]} kids={kids} open={open} />,
          count: away ? t(away) : node.n, title: link ? `${name}\n${link.to}` : name,
          onGo: () => { if (at === lit && kids) turn(); else { goTo(at); if (kids && !open) turn(); } },
          onAsk: (event) => ask(event, at, folderEntries(t, { path, link }, colors[path])),
          onDragStart: (event) => dragFolder(event, { path, name, own: Boolean(own), link: Boolean(link) }),
        })}
        {kids ? <Unfold open={open} role="group" onOpened={bring}>{node.kids.map((kid) => branch(kid, { path: `${SAVED}/${kid.dir}`, name: kid.name }, deep + 1))}</Unfold> : null}
      </React.Fragment>
    );
  };

  /* the head knows how wide it is: the parts begin where the files do (page.module.css `.foldSlot`) */
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => { box.current!.parentElement!.style.setProperty('--folders-w', `${width}px`); }, [width]);
  React.useLayoutEffect(() => { const page = box.current!.parentElement!; return () => { page.style.removeProperty('--folders-w'); }; }, []);

  const drops = useDrops(box, folders, onOver);
  const add = (from: HTMLElement) => {
    const box = from.getBoundingClientRect();
    setMenu({ x: box.left, y: box.bottom + 4, at: 'add', items: [
      { id: 'new', icon: <FolderPlus size={14} />, label: t('libraryPage.newFolder'), onSelect: () => newFolderFor([]) },
      { id: 'smart', icon: <WandSparkles size={14} />, label: t('libraryPage.newSmart'), note: t('libraryPage.newSmartNote'), onSelect: beginSmart },
      { id: 'link', icon: <HardDrive size={14} />, label: t('libraryPage.addFolder'), note: t('libraryPage.addFolderNote'), onSelect: () => void chooseFiles(true, SAVED) },
    ] });
  };

  return (
    <div ref={box} className={css.column} data-library-column="" onKeyDown={(event) => walk(event, box.current!)} {...drops}>
      <nav ref={nav} className={css.scroll} role="tree" aria-label={t('libraryPage.folders')} data-library-places="">
        {wall.ready ? <>
          <div role="group">
            {row('', { name: t('libraryPage.everything'), mark: <LayoutGrid size={16} strokeWidth={1.7} aria-hidden />, count: wall.files.length })}
            {loose || lit === LOOSE ? row(LOOSE, { name: t('libraryKinds.loose'), mark: <Inbox size={16} strokeWidth={1.7} aria-hidden />, count: loose, title: t('libraryPage.looseSay') }) : null}
            {made || lit === MADE ? row(MADE, { name: t('libraryPage.kind_made'), mark: <Sparkles size={16} strokeWidth={1.7} aria-hidden />, count: made, title: t('libraryPage.madeSay') }) : null}
            {row(REFS, { name: t('libraryKinds.ref'), mark: <Bookmark size={16} strokeWidth={1.7} aria-hidden />, count: wall.liked.length, title: t('libraryPage.refSay') })}
          </div>
          <div role="group" aria-label={t('libraryPage.folders')}>
            <div className={css.heading} data-folders-top=""><h2>{t('libraryPage.folders')}</h2>
              <button type="button" className={css.add} aria-label={t('libraryPage.addAFolder')} title={t('libraryPage.addAFolder')} aria-haspopup="menu" aria-expanded={menu?.at === 'add'} data-library-new-folder="" onClick={(event) => add(event.currentTarget)}><Plus size={14} strokeWidth={1.9} aria-hidden /></button></div>
            {smart.map((one) => row(smartPlace(one.id), {
              name: one.name, mark: <WandSparkles size={16} strokeWidth={1.7} aria-hidden />, count: smartCounts.get(one.id),
              onAsk: (event) => ask(event, smartPlace(one.id), smartEntries(t, one, smart)),
            }))}
            {folders.top.map((one) => branch(one.node, one, 0))}
            {folders.top.length ? null : <button type="button" className={css.first} data-library-first-folder="" onClick={() => newFolderFor([])}><span className={css.mark}><FolderPlus size={16} strokeWidth={1.7} aria-hidden /></span><span>{t('libraryPage.newFolder')}</span></button>}
          </div>
          {its.length ? (
            <div role="group" aria-label={t('libraryPage.inFilms')}>
              <div className={css.heading}><h2>{t('libraryPage.inFilms')}</h2></div>
              {its.slice(0, whole ? its.length : FILMS).map((film) => row(filmPlace(film.id), {
                name: film.name, film: film.id, mark: <FilmPicture film={film} square />, count: used.get(film.id)!,
                act: <button type="button" tabIndex={-1} aria-label={fillIn(t('libraryPage.openTheFilm'), { film: film.name })} title={t('libraryPage.openAFilm')} data-library-open-film={film.id} onClick={(event) => { event.stopPropagation(); openProject(film.id); }}><ArrowUpRight size={14} strokeWidth={1.8} aria-hidden /></button>,
              }))}
              {its.length > FILMS ? <button type="button" className={css.first} aria-expanded={whole} data-library-all-films="" onClick={() => setFolderColumn({ films: !whole })}><span className={css.mark}>{whole ? <ChevronUp size={16} strokeWidth={1.7} aria-hidden /> : <Ellipsis size={16} strokeWidth={1.7} aria-hidden />}</span><span>{whole ? t('libraryPage.foldBack') : fillIn(t('libraryPage.allFilms'), { n: its.length })}</span></button> : null}
            </div>
          ) : null}
        </> : null}
      </nav>
      {wall.ready ? <div className={css.foot} role="tree" aria-label={t('recycleBin.title')}>{row(BIN, {
        name: t('recycleBin.title'), mark: <Trash2 size={16} strokeWidth={1.7} aria-hidden />, count: gone.length || undefined, title: fillIn(t('libraryPage.binSay'), { n: days }),
        ...(gone.length ? { onAsk: (event) => ask(event, BIN, [{ id: 'empty', icon: <Trash2 size={14} />, label: t('libraryPage.emptyBin'), danger: true, onSelect: () => askToDelete(gone, true) }]) } : {}),
      })}</div> : null}
      {folders.tree.size > MANY ? <button type="button" className={css.find} data-library-find-folder="" onClick={() => jumpCell.set({})}><Search size={14} strokeWidth={1.8} aria-hidden /><span>{t('libraryPage.findFolder')}</span><kbd aria-hidden>{shortcutHint('J', { mod: true })}</kbd></button> : null}
      <Edge width={width} />
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

interface RowProps {
  at: string;
  name: string;
  mark: React.ReactNode;
  /** how many files it has; in words, why they are not there */
  count?: number | string | undefined;
  title?: string | undefined;
  lit: boolean;
  stop: boolean;
  asked: boolean;
  deep?: number;
  path?: string;
  film?: string;
  own?: boolean;
  away?: boolean;
  /** one with folders in it: whether they are shown */
  open?: boolean;
  onTurn?: () => void;
  onGo?: () => void;
  onAsk?: (event: { clientX: number; clientY: number }) => void;
  /** what takes the count's place as it is pointed at, where that is not its menu */
  act?: React.ReactNode;
  onDragStart?: (event: React.DragEvent<HTMLElement>) => void;
}
function Row({ at, name, mark, count, title, lit, stop, asked, deep = 0, path, film, own, away, open, onTurn, onGo, onAsk, act, onDragStart }: RowProps) {
  const t = useT();
  return (
    <div role="treeitem" className={css.row} style={deep ? { '--deep': deep } as React.CSSProperties : undefined} tabIndex={stop ? 0 : -1} title={title ?? name}
      aria-selected={lit} aria-level={deep + 1} aria-expanded={onTurn ? open : undefined}
      data-place={at} data-path={path} data-film={film} data-name={name} data-own={own ? '' : undefined} data-away={away ? '' : undefined} data-open={open ? '' : undefined} data-asked={asked || undefined}
      draggable={Boolean(onDragStart)} onDragStart={onDragStart}
      onClick={(event) => { (onGo ?? (() => goTo(at)))(); if (event.detail) event.currentTarget.blur(); }}
      onContextMenu={(event) => { if (!onAsk) return; event.preventDefault(); onAsk(event); }}>
      <span className={css.mark}>{mark}
        {onTurn ? <button type="button" tabIndex={-1} className={css.turn} aria-label={t(open ? 'libraryKinds.fold' : 'libraryKinds.unfold').replace('{name}', name)} onClick={(event) => { event.stopPropagation(); onTurn(); }}><ChevronRight size={14} strokeWidth={2} aria-hidden /></button> : null}
      </span>
      <span className={css.name}>{name}</span>
      {count === undefined ? null : <small>{typeof count === 'number' ? count.toLocaleString() : count}</small>}
      {act || onAsk ? <span className={css.act}>{act ?? <button type="button" tabIndex={-1} aria-label={`${t('libraryKinds.more')} ${name}`} title={t('libraryKinds.more')} aria-haspopup="menu" onClick={(event) => { event.stopPropagation(); const box = event.currentTarget.getBoundingClientRect(); onAsk!({ clientX: box.left, clientY: box.bottom + 4 }); }}><MoreHorizontal size={14} strokeWidth={1.9} aria-hidden /></button>}</span> : null}
    </div>
  );
}

const seen = (el: HTMLElement) => el.offsetHeight > 0;
/** The arrows through the rows in sight. */
function walk(event: React.KeyboardEvent, rows: HTMLElement): void {
  if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
  const row = (event.target as HTMLElement).closest<HTMLElement>('[data-place]');
  if (!row || row !== event.target) return;
  const all = [...rows.querySelectorAll<HTMLElement>('[data-place]')].filter(seen);
  const at = all.indexOf(row);
  const level = Number(row.ariaLevel);
  const step = (next: HTMLElement | undefined) => { if (!next) return; next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); goTo(next.dataset.place!); };
  const dir = folderOf(row.dataset.place!);
  const open = row.dataset.open !== undefined;
  if (event.key === 'ArrowDown') step(all[at + 1]);
  else if (event.key === 'ArrowUp') step(all[at - 1]);
  else if (event.key === 'ArrowRight') { if (dir && row.ariaExpanded === 'false') unfoldFolder(dir, true); else if (open) step(all[at + 1]); }
  else if (event.key === 'ArrowLeft') { if (dir && open) unfoldFolder(dir, false); else step(all.slice(0, at).reverse().find((one) => Number(one.ariaLevel) < level)); }
  else if (event.key === 'Enter' || event.key === ' ') row.click();
  else return;
  event.preventDefault();
  event.stopPropagation();
}

/** What is held over the rows: the one it would go into is lit, and one with others in it unfolds. */
function useDrops(rows: React.RefObject<HTMLElement | null>, folders: ReturnType<typeof useFolders>, onOver: () => void) {
  const t = useT();
  const over = React.useRef<HTMLElement | null>(null);
  const held = React.useRef<HTMLElement | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const light = (row: HTMLElement | null, side: Side = 'into') => { if (over.current !== row) over.current?.removeAttribute('data-drop'); row?.setAttribute('data-drop', side); over.current = row; };
  const hold = (row: HTMLElement | null) => {
    if (row === held.current) return;
    clearTimeout(timer.current);
    held.current = row;
    const dir = row && row.ariaExpanded === 'false' ? folderOf(row.dataset.place!) : null;
    if (dir) timer.current = setTimeout(() => unfoldFolder(dir, true), HOLD);
  };
  const done = () => { light(null); hold(null); };
  React.useEffect(() => { window.addEventListener('dragend', done, true); return () => { window.removeEventListener('dragend', done, true); clearTimeout(timer.current); }; }, []);
  return {
    onDragOver: (event: React.DragEvent<HTMLElement>) => {
      const row = (event.target as Element).closest<HTMLElement>('[data-place]');
      hold(row);
      const found = dropOver(event, { folders, t });
      light(found?.row ?? null, found?.drop.side);
      /* beside the rows, files of the computer are the page's to take */
      if (!row && !found && !heldCell.get() && !heldFolderCell.get()) return;
      onOver();
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = !found ? 'none' : found.drop.move ? 'move' : 'copy';
    },
    onDragLeave: (event: React.DragEvent<HTMLElement>) => { if (!rows.current?.contains(event.relatedTarget as Node | null)) done(); },
    onDrop: (event: React.DragEvent<HTMLElement>) => {
      const found = dropOver(event, { folders, t });
      done();
      if (!found) return;
      event.preventDefault();
      event.stopPropagation();
      /* let go of by hand here: the window's own end of the drag is not heard of */
      heldCell.set(null);
      heldFolderCell.set(null);
      void Promise.resolve(found.drop.run()).catch(() => sayError(t('libraryPage.failed')));
    },
  };
}

/** Its right edge: dragged, or with the arrows, it is wider or narrower; pressed twice, as it came. */
function Edge({ width }: { width: number }) {
  const t = useT();
  const drag = React.useRef<{ x: number; width: number } | null>(null);
  const end = (at: number) => { drag.current = null; document.body.style.cursor = ''; document.body.style.userSelect = ''; setFolderColumn({ width: clampColumn(at) }); };
  return <div role="separator" aria-orientation="vertical" aria-label={t('layout.resizeBlock').replace('{name}', t('libraryPage.folders'))} aria-valuemin={COLUMN_WIDTH.min} aria-valuemax={COLUMN_WIDTH.max} aria-valuenow={width} tabIndex={0} className={css.edge} data-library-column-edge=""
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, width };
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    }}
    onPointerMove={(event) => { if (drag.current) setFolderColumn({ width: clampColumn(drag.current.width + event.clientX - drag.current.x) }, false); }}
    onPointerUp={(event) => { if (drag.current) end(drag.current.width + event.clientX - drag.current.x); }}
    onPointerCancel={() => { if (drag.current) end(drag.current.width); }}
    onDoubleClick={() => setFolderColumn({ width: COLUMN_WIDTH.first })}
    onKeyDown={(event) => { if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return; event.preventDefault(); event.stopPropagation(); setFolderColumn({ width: clampColumn(width + (event.key === 'ArrowRight' ? 12 : -12)) }); }} />;
}

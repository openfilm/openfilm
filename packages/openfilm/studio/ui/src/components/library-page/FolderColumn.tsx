/**
 * Where one's files are, beside them, in groups by what they are for: the ways to look at all of them; one's folders as
 * a tree; what is on disks and cards; one's mood boards. At the foot, always in sight, what adds and the websites one
 * goes to for more (ColumnFoot). How many files each has stands at its end.
 *
 * A row opens its files; the small triangle before it folds and unfolds what is in it, and so does the row pressed
 * again. Things let go of on a row go into it (column-drops).
 */
import * as React from 'react';
import { LayoutGrid, Search } from 'lucide-react';
import { useT } from '@/i18n';
import { shortcutHint } from '@/lib/shortcut-hint';
import { comesAndGoes, diskOf } from '@/lib/library-away';
import { boardActions, useBoards } from '@/lib/library-boards';
import { foldPart, unfoldFolder, unfoldTo, useFolderColumn } from '@/lib/library-column';
import type { FolderNode } from '@/lib/library-folders';
import { boardOf, boardPlace, diskPlace, folderOf, folderPlace, BOARDS, RECENT, showLibrarySpot, SITES, STARRED, TAGS } from '@/lib/library-kinds';
import { useLibraryPlaces, type OwnFolder } from '@/lib/library-places';
import { useLibraryWall } from '@/lib/library-wall';
import { SAVED, useStarredSaved } from '@/lib/saved';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Unfold } from '../Unfold';
import { useBoardText } from '@/i18n/library-boards';
import { boardMenu } from './Boards';
import { newBoard, openBoard } from './board-put';
import { ColumnMark } from './asset-marks';
import { dragFolder } from './column-drops';
import { Column, ColumnPart, Row, type RowProps } from './Column';
import { ColumnFoot } from './ColumnFoot';
import css from './column.module.css';
import { queryCell } from './desk';
import { folderEntries, FolderMark } from './folder-menu';
import { awayWord, useFolders, type Folders } from './folders';
import { jumpCell } from './jump';
import { likeCell } from './moments';
import { nameHere } from './naming';
import { newFolderFor } from './own-files';
import { useSpaceText } from '@/i18n/library-files';
import { useDrops } from './use-drops';
import { useFileView } from './view';
import { fillIn } from './words';

/** Go to a place among one's files, whatever was looked for. */
function goTo(at: string): void {
  queryCell.set('');
  likeCell.set(null);
  showLibrarySpot({ kind: 'files', at });
}

interface Menu { x: number; y: number; at: string; items: readonly ContextMenuEntry[] }

/** One's folders kept on this computer, and those on disks and cards by the disk they are on, in the order of the first of each. */
function apart(top: Folders['top']): { here: Folders['top']; disks: readonly { name: string; away: boolean; of: Folders['top'] }[] } {
  const on = new Map<string, Folders['top'][number][]>();
  const here = top.filter((one) => {
    const link = one.own?.link;
    const disk = link && comesAndGoes(link.to) ? diskOf(link.to) : '';
    if (disk) on.set(disk, [...on.get(disk) ?? [], one]);
    return !disk;
  });
  return { here, disks: [...on].map(([name, of]) => ({ name, of, away: of.every((one) => one.own?.link?.missing) })) };
}
/** How many files lie in each folder itself, by its path among them. */
function ownCounts(files: readonly { dir: string }[]): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const { dir } of files) out.set(dir, (out.get(dir) ?? 0) + 1);
  return out;
}

/** `lit`: the place that is shown, null for none of them; `onOver`: something is held over it, and no longer over the files. */
export function FolderColumn({ lit: shown, onOver }: { lit: string | null; onOver: () => void }) {
  const t = useT();
  const wall = useLibraryWall();
  const words = useSpaceText();
  const boardWords = useBoardText();
  const boards = useBoards() ?? [];
  const folders = useFolders();
  const { colors } = useLibraryPlaces();
  const { opened, shut } = useFolderColumn();
  const { deep } = useFileView();
  const box = React.useRef<HTMLDivElement>(null);
  const [menu, setMenu] = React.useState<Menu | null>(null);
  const itself = React.useMemo(() => ownCounts(wall.files), [wall.files]);
  const { here, disks } = React.useMemo(() => apart(folders.top), [folders.top]);
  /* a disk is unfolded while it is there; folded or unfolded by hand, it stays so */
  const [turned, setTurned] = React.useState<Readonly<Record<string, boolean>>>({});
  const boardsOpen = !shut.includes('boards');
  const lit = shown;
  const starred = useStarredSaved();
  const liked = React.useMemo(() => wall.files.reduce((n, file) => n + Number(starred.has(file.path)), 0), [wall.files, starred]);

  /* the way to the folder one is in is unfolded, and its row in sight */
  const dir = lit === null ? null : folderOf(lit);
  const on = dir ? disks.find(({ of }) => of.some(({ node }) => dir === node.dir || dir.startsWith(`${node.dir}/`)))?.name : undefined;
  React.useEffect(() => { if (dir) { unfoldTo(dir); foldPart(on ? 'disks' : 'folders', false); } if (on) setTurned((was) => ({ ...was, [on]: true })); }, [dir, on]);
  const board = lit === null ? null : boardOf(lit);
  React.useEffect(() => { if (board) foldPart('boards', false); }, [board]);
  const bring = React.useCallback(() => { box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, []);
  React.useLayoutEffect(() => { if (wall.ready) bring(); }, [lit, wall.ready, bring]);

  /* one row at a time has the keyboard's stop: the one shown, when it is in sight */
  const sight = new Set<string>(['', RECENT, STARRED, TAGS, SITES, ...(boardsOpen ? boards.map(({ id }) => boardPlace(id)) : []), ...disks.map(({ name }) => diskPlace(name))]);
  const look = (node: FolderNode) => { sight.add(folderPlace(node.dir)); if (opened.includes(node.dir)) node.kids.forEach(look); };
  folders.top.forEach(({ node }) => look(node));
  const stop = lit !== null && sight.has(lit) ? lit : '';

  const ask = (event: { clientX: number; clientY: number }, at: string, items: readonly ContextMenuEntry[]) => setMenu({ x: event.clientX, y: event.clientY, at, items });
  const row = (at: string, rest: Omit<Place, 'at'>) => <Row key={at || 'all'} at={at} lit={at === lit} stop={at === stop} asked={menu?.at === at} onGo={() => goTo(at)} {...rest} />;
  const branch = (node: FolderNode, { path, name, own }: { path: string; name: string; own?: OwnFolder }, deepness: number): React.ReactNode => {
    const at = folderPlace(node.dir);
    const kids = node.kids.length > 0;
    const open = kids && opened.includes(node.dir);
    const link = own?.link;
    const away = awayWord(own ?? {});
    const turn = () => unfoldFolder(node.dir, !open);
    const n = deep || !kids ? node.n : itself.get(node.dir) ?? 0;
    return (
      <div key={path} className={css.node}>
        {row(at, {
          name, deep: deepness, path, own: Boolean(own), away: Boolean(away), ...(kids ? { open, onTurn: turn } : {}),
          mark: <FolderMark color={colors[path]} open={open} />,
          /* its disk says that it is away itself */
          count: node.n, says: n, tail: away && !(link && diskOf(link.to)) ? t(away) : undefined, title: link ? `${name}\n${link.to}` : name,
          onGo: () => { if (at === lit && kids) turn(); else { goTo(at); if (kids && !open) turn(); } },
          onAsk: (event, of) => ask(event, at, folderEntries(t, { path, link }, colors[path], of)),
          onDragStart: (event) => dragFolder(event, { path, name, own: Boolean(own), link: Boolean(link) }),
        })}
        {kids ? <Unfold open={open} role="group" className={css.kids} onOpened={bring}>{node.kids.map((kid) => branch(kid, { path: `${SAVED}/${kid.dir}`, name: kid.name }, deepness + 1))}</Unfold> : null}
      </div>
    );
  };

  const drops = useDrops(box, folders, onOver);
  const total = folders.tree.size - 1 - (folders.inbox && folders.tree.has(folders.inbox.slice(SAVED.length + 1)) ? 1 : 0);
  const places: Place[] = [
    { at: '', name: words('all'), mark: <ColumnMark name="all" />, count: wall.files.length },
    { at: RECENT, name: words('recent'), mark: <ColumnMark name="recent" />, title: words('recentSay') },
    { at: STARRED, name: words('starred'), mark: <ColumnMark name="starred" />, count: liked },
    { at: TAGS, name: words('allTags'), mark: <ColumnMark name="tags" /> },
  ];
  const newOne = () => newFolderFor([]);
  return (
    <Column box={box} label={t('libraryPage.folders')} go={goTo} {...drops} foot={<ColumnFoot at={SITES} lit={lit} title={words('sitesSay')} onGo={() => goTo(SITES)} />}
      more={menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}>
      {wall.ready ? <>
        <div role="group">{places.map(({ at, ...rest }) => row(at, rest))}</div>
        <ColumnPart id="folders" top name={total ? fillIn(words('foldersN'), { n: total.toLocaleString() }) : t('libraryPage.folders')} adds={{ name: t('libraryPage.newFolder'), run: newOne }} none={folders.top.length ? undefined : words('foldersNone')}
          looks={total > MANY ? { name: `${t('libraryPage.findFolder')} ${shortcutHint('J', { mod: true })}`, run: () => jumpCell.set({}), mark: <Search size={13} strokeWidth={1.7} aria-hidden /> } : undefined}>
          {here.map((one) => branch(one.node, one, 0))}
        </ColumnPart>
        {disks.length ? <ColumnPart id="disks" name={words('disks')}><div data-library-disks="">
          {disks.map(({ name, away, of }) => {
            const open = turned[name] ?? !away;
            return (
              <div key={name} className={css.node}>
                {row(diskPlace(name), { name, away, mark: <ColumnMark name="disk" />, tail: away ? words('unplugged') : undefined, open, onTurn: () => setTurned({ ...turned, [name]: !open }) })}
                <Unfold open={open} role="group" className={css.kids} onOpened={bring}>{of.map((one) => branch(one.node, one, 1))}</Unfold>
              </div>
            );
          })}
        </div></ColumnPart> : null}
        <ColumnPart id="boards" name={boardWords('boards')} adds={{ name: boardWords('fresh'), run: () => void newBoard() }} none={boards.length ? undefined : boardWords('boardsNone')}
          looks={boards.length > 1 ? { name: boardWords('seeAll'), run: () => goTo(BOARDS), mark: <LayoutGrid size={13} strokeWidth={1.7} aria-hidden /> } : undefined}>
          {boards.map((one) => row(boardPlace(one.id), {
            name: one.name, mark: <ColumnMark name="board" />, onGo: () => openBoard(one.id),
            onAsk: (event, of) => ask(event, boardPlace(one.id), boardMenu(one, t, boardWords, () => nameHere({ of, value: one.name, run: (name) => boardActions.about(one.id, { name }) }))),
          }))}
        </ColumnPart>
      </> : null}
    </Column>
  );
}

/** More folders than this are found by name sooner than by looking. */
const MANY = 8;
type Place = { at: string } & Partial<RowProps> & Pick<RowProps, 'name' | 'mark'>;

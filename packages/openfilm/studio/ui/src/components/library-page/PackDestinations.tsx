import * as React from 'react';
import { ChevronDown, LoaderCircle, Plus } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useBoardText } from '@/i18n/library-boards';
import { useSpaceText } from '@/i18n/library-files';
import { currentSpace } from '@/lib/file-spaces';
import { BUILT_IN, nameOf, type LibraryItem } from '@/lib/library';
import { useBoards, type BoardTold } from '@/lib/library-boards';
import type { FolderNode } from '@/lib/library-folders';
import { folderPlace, showLibrarySpot } from '@/lib/library-kinds';
import { copyFromLibrary, relOf } from '@/lib/library-places';
import { say, sayError } from '@/lib/library-undo';
import { libraryWall } from '@/lib/library-wall';
import { refreshSaved, SAVED } from '@/lib/saved';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { ColumnMark } from './asset-marks';
import { boardChoices, isPicture, knownFiles, putOnBoard } from './board-put';
import { awayWord, useFolders } from './folders';
import { nameIn, newFolderFor, parentOf } from './own-files';
import { fillIn } from './words';
import css from './community.module.css';
import page from './page.module.css';

type Target = { folder: string } | { board: BoardTold | null };

function Destination({ kind, disabled, hint, entries }: {
  kind: 'folder' | 'board'; disabled: boolean; hint?: string | undefined; entries: () => ContextMenuEntry[];
}) {
  const words = useSpaceText();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<DOMRect | null>(null);
  return <>
    <button type="button" ref={trigger} className={`${page.button} ${page.soft}`} data-pack-add={kind}
      disabled={disabled} title={hint} aria-haspopup="menu" aria-expanded={!!menu}
      onClick={e => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())}>
      <ColumnMark name={kind} size={15} />{words(kind === 'folder' ? 'addToFolder' : 'addToBoard')}<ChevronDown size={12} aria-hidden />
    </button>
    {menu && <ContextMenu trigger={trigger} x={menu.right} y={menu.bottom + 5} flipTo={menu.top - 5}
      align="end" items={entries()} onClose={() => setMenu(null)} />}
  </>;
}

/** Copy just the requested items. A board references files in this library, so it can
 * reuse copies made while browsing this pack, including ones saved to a chosen folder. */
export function PackDestinations({ selecting, items, busy, onBusy, onDone }: {
  selecting: boolean; items: LibraryItem[]; busy: boolean;
  onBusy: (busy: boolean) => void; onDone: (failed: Set<string>) => void;
}) {
  const lang = useLanguage();
  const words = useSpaceText();
  const boardWords = useBoardText();
  const t = useT();
  const boards = useBoards();
  const folders = useFolders();
  const local = React.useRef(new Map<string, string>());
  const [progress, setProgress] = React.useState(0);
  if (!selecting) return null;
  if (busy) return <span role="status" className={css.progress}>
    <LoaderCircle size={14} className={css.busy} aria-hidden />{words('packSaving')} {progress} / {items.length}
  </span>;

  const space = currentSpace();
  const add = async (target: Target) => {
    const into = 'folder' in target ? target.folder : folders.inbox ?? space.root;
    if (into !== space.root && !space.includes(into)) { sayError(words('failed')); return; }
    setProgress(0);
    onBusy(true);
    const paths = new Map<string, string>();
    try {
      // A different window may have saved the item, or the person may have moved it since the last visit.
      const copies = new Map<string, string>();
      if ('board' in target) for (const file of libraryWall().files) {
        if (file.communityItem && !file.link?.missing && space.includes(file.path)) copies.set(file.communityItem, file.path);
      }
      // Serialize writes so that two files with the same display name get distinct paths.
      for (const [i, item] of items.entries()) {
        const existing = copies.get(item.id) ?? local.current.get(item.id);
        const file = existing && space.includes(existing) ? libraryWall().byPath.get(existing) : undefined;
        try {
          const path = file && !file.link?.missing && ('board' in target || parentOf(file.path) === into)
            ? file.path
            : await copyFromLibrary(`${BUILT_IN}/${item.id}`, into, nameOf(item.name, lang), { refresh: false });
          paths.set(item.id, path);
          local.current.set(item.id, path);
        } catch { /* Keep failed items selected for a retry. */ }
        setProgress(i + 1);
      }
      if ('board' in target && paths.size) {
        const files = (await knownFiles([...paths.values()])).filter(isPicture);
        const seen = new Set(files.map(file => file.path));
        for (const [id, path] of paths) if (!seen.has(path)) paths.delete(id);
        if (files.length && !await putOnBoard(files, target.board, { once: true })) return;
      } else {
        refreshSaved();
        if ('folder' in target && paths.size && currentSpace().includes(into)) {
          say(fillIn(words('packSaved'), { name: nameIn(into) }), {
            also: { label: words('packFolder'), run: () => {
              if (currentSpace().includes(into)) showLibrarySpot({ kind: 'files', at: folderPlace(relOf(into)) }, 'page');
            } },
          });
        }
      }
      const failed = new Set(items.filter(item => !paths.has(item.id)).map(item => item.id));
      if (failed.size) sayError(fillIn(words('packItemsFailed'), { n: failed.size }));
      onDone(failed);
    } finally { onBusy(false); }
  };

  const folderChoices = () => {
    const entries: ContextMenuEntry[] = [];
    const walk = (node: FolderNode, label: string, away: string | null) => {
      const folder = SAVED + '/' + node.dir;
      entries.push({ id: folder, label, icon: <ColumnMark name="folder" size={14} />,
        ...(away ? { disabled: true, hint: t(away) } : {}), onSelect: () => void add({ folder }) });
      for (const kid of node.kids) walk(kid, label + ' / ' + kid.name, away);
    };
    for (const top of folders.top) walk(top.node, top.name, awayWord(top.own ?? {}));
    if (entries.length) entries.push({ id: 'separator', separator: true });
    entries.push({ id: 'new', label: t('libraryPage.newFolder'), icon: <Plus size={14} />,
      onSelect: () => newFolderFor([], space.root, folder => void add({ folder })) });
    return entries;
  };
  const disabled = !items.length || !folders.ready;
  const picturesOnly = items.every(item => item.media === 'image' || item.media === 'video');
  return <>
    <Destination kind="folder" disabled={disabled} entries={folderChoices} />
    <Destination kind="board" disabled={disabled || !boards || !picturesOnly} hint={picturesOnly ? undefined : boardWords('onlySeen')}
      entries={() => boardChoices(boards ?? [], board => void add({ board }))} />
  </>;
}

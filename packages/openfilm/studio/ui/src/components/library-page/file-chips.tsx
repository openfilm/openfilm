/**
 * The places among one's files where there is no column for them, beside a film: in the one line over the files stand all
 * of them, what a model made, what is only to look at, the folders that fill themselves and those that stand first. A
 * folder further in lights the one it is in; what is in a folder in front stands over its files.
 */
import * as React from 'react';
import { Folder } from 'lucide-react';
import { useT } from '@/i18n';
import { folderOf, folderPlace, MADE, REFS, smartPlace } from '@/lib/library-kinds';
import { useLibraryPlaces } from '@/lib/library-places';
import { useLibraryWall } from '@/lib/library-wall';
import { SAVED } from '@/lib/saved';
import { useDesk } from './desk';
import { awayWord, useFolders } from './folders';
import type { Chip } from './Frame';
import page from './page.module.css';

/** `chip`: the one lit; null where the place shown is none of them, nor in one. */
export function useFileChips(at: string): { chips: readonly Chip[]; chip: string | null; onChip: (at: string) => void } {
  const t = useT();
  const desk = useDesk();
  const wall = useLibraryWall();
  const { smart } = useLibraryPlaces();
  const { top } = useFolders();
  const made = React.useMemo(() => wall.files.some((file) => file.made), [wall.files]);
  const refs = wall.liked.length > 0;
  const chips = React.useMemo<Chip[]>(() => [
    { id: '', label: t('libraryPage.everything') },
    ...(made ? [{ id: MADE, label: t('libraryPage.kind_made') }] : []),
    ...(refs ? [{ id: REFS, label: t('libraryKinds.ref'), data: { 'data-place': REFS } }] : []),
    ...smart.map((one) => ({ id: smartPlace(one.id), label: one.name })),
    ...top.map(({ path, name, node, own }) => { const away = awayWord(own ?? {}); return { id: folderPlace(node.dir), label: name, ...(away ? { note: t(away) } : {}), data: { 'data-place': folderPlace(node.dir), 'data-path': path, 'data-name': name, ...(own ? { 'data-own': '' } : {}), ...(away ? { 'data-away': '' } : {}) } }; }),
  ], [made, refs, smart, top, t]);
  const dir = folderOf(at);
  const chip = React.useMemo(() => {
    if (chips.some((one) => one.id === at)) return at;
    /* the innermost of those that stand first that it is in */
    const over = dir ? top.map(({ node }) => node.dir).filter((one) => dir.startsWith(`${one}/`)).sort((a, b) => b.length - a.length)[0] : undefined;
    return over === undefined ? null : folderPlace(over);
  }, [chips, at, dir, top]);
  const onChip = React.useCallback((next: string) => desk.go({ kind: 'files', at: next }), [desk]);
  return { chips, chip, onChip };
}

/** The folders in this one, over its files. */
export function Deeper({ dir }: { dir: string }) {
  const { tree } = useFolders();
  const { go } = useDesk();
  const kids = (tree.get(dir)?.kids ?? []).filter((node) => node.n);
  if (!kids.length) return null;
  return (
    <div className={page.deeper} data-library-deeper="">
      {kids.map((node) => <button key={node.dir} type="button" data-place={folderPlace(node.dir)} data-path={`${SAVED}/${node.dir}`} data-name={node.name} title={node.name} onClick={() => go({ kind: 'files', at: folderPlace(node.dir) })}><Folder size={14} strokeWidth={1.8} aria-hidden /><span>{node.name}</span><small>{node.n.toLocaleString()}</small></button>)}
    </div>
  );
}

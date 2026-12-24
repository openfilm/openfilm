/**
 * Folders that fill themselves: what narrows the files, kept under a name. One is made of what the filter has, changed
 * by the filter again, and taken away with a way back; the files are where they were all the while.
 */
import { Pencil, SlidersHorizontal, Trash2 } from 'lucide-react';
import { lookup } from '@/i18n';
import { folderPlace, librarySpot, showLibrarySpot, smartPlace } from '@/lib/library-kinds';
import { relOf, shelfActions, type SmartFolder } from '@/lib/library-places';
import type { Condition } from '@/lib/library-search';
import { say, sayError } from '@/lib/library-undo';
import type { ContextMenuEntry } from '../ContextMenu';
import { askCell } from './ask';
import { cell } from './cell';
import { queryCell, searchIn } from './desk';
import { bandCell, changingCell, narrowCell } from './narrow';
import { conditionsOf } from './place';
import { fillIn } from './words';

/** One just made, by its id: its name is there to be written over. */
export const namingCell = cell<string | null>(null);

const failed = () => sayError(lookup('libraryPage.failed'));
/** What the filter is of now: the conditions, the words looked for, the folder one is in. */
export interface Kept { conditions: readonly Condition[]; words: string; within?: string | undefined }
const made = ({ conditions, words, within }: Kept) => ({ conditions, words, ...(within ? { within } : {}) });

/** Kept as a folder, which one is then in, its name in hand. */
export async function keepAsSmart(all: readonly SmartFolder[], name: string, kept: Kept): Promise<void> {
  const id = crypto.randomUUID().slice(0, 8);
  if (!await shelfActions.smart([...all, { id, name: name.slice(0, 80), ...made(kept) }])) { failed(); return; }
  namingCell.set(id);
  leaveSmart(id);
}
/** What it keeps, changed for what the filter has now. */
export async function changeSmart(all: readonly SmartFolder[], id: string, kept: Kept): Promise<void> {
  if (!await shelfActions.smart(all.map((one) => (one.id === id ? { id, name: one.name, ...made(kept) } : one)))) { failed(); return; }
  leaveSmart(id);
}
/** The filter has done its part, or is not to: one goes to the folder, with nothing narrowed there. */
export function leaveSmart(id: string): void {
  changingCell.set(null);
  narrowCell.set([]);
  bandCell.set(false);
  showLibrarySpot({ kind: 'files', at: smartPlace(id) });
}
/** Its conditions laid out in the filter, over all the files. */
function change(one: SmartFolder): void {
  const at = one.within ? folderPlace(relOf(one.within)) : '';
  narrowCell.set(conditionsOf(one));
  bandCell.set(true);
  changingCell.set({ id: one.id, at });
  searchIn('files', one.words, at);
}
/** The filter unfolded over all the files, to make one with. */
export function beginSmart(): void {
  if (queryCell.get()) queryCell.set('');
  bandCell.set(true);
  showLibrarySpot({ kind: 'files', at: '' });
}
export const renameSmart = (all: readonly SmartFolder[], id: string, name: string): Promise<void> => shelfActions.smart(all.map((one) => (one.id === id ? { ...one, name } : one))).then((ok) => { if (!ok) failed(); });

/** What can be done to one, from its row beside the files and from its page. */
export function smartEntries(t: (key: string) => string, one: SmartFolder, all: readonly SmartFolder[]): ContextMenuEntry[] {
  return [
    { id: 'name', icon: <Pencil size={14} />, label: t('libraryPage.rename'), onSelect: () => askCell.set({ title: t('libraryPage.rename'), value: one.name, action: t('libraryPage.save'), run: (name) => renameSmart(all, one.id, name) }) },
    { id: 'change', icon: <SlidersHorizontal size={14} />, label: t('libraryPage.changeSmart'), onSelect: () => change(one) },
    { id: 'line', separator: true },
    { id: 'drop', icon: <Trash2 size={14} />, danger: true, label: t('libraryPage.dropSmart'), onSelect: () => {
      if (librarySpot().at === smartPlace(one.id)) showLibrarySpot({ kind: 'files', at: '' });
      void shelfActions.smart(all.filter((other) => other.id !== one.id)).then((ok) => { if (ok) say(fillIn(t('libraryPage.smartDropped'), { name: one.name }), { undo: () => shelfActions.smart(all) }); else failed(); });
    } },
  ];
}

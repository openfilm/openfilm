/**
 * Pictures put on a mood board from where they are in the Library: from their menu, from what is known of them, let go
 * of over a board's row. Said, with the way back, and the way there.
 */
import { Plus } from 'lucide-react';
import { currentLanguage, lookup } from '@/i18n';
import { boardActions, boardsNow, type BoardTold, type ToPlace } from '@/lib/library-boards';
import { boardPlace, librarySpot, showLibrarySpot } from '@/lib/library-kinds';
import { say, sayError } from '@/lib/library-undo';
import { onLibraryWall, type OwnFile } from '@/lib/library-wall';
import { refreshSaved } from '@/lib/saved';
import type { ContextMenuEntry } from '../ContextMenu';
import { ColumnMark } from './asset-marks';
import { boardWord } from '@/i18n/library-boards';
import { cell } from './cell';
import { fillIn } from './words';

/** What can be on a board: what is seen. */
export const isPicture = (file: Pick<OwnFile, 'kind' | 'bundle'>): boolean => (file.kind === 'image' || file.kind === 'video') && !file.bundle;
export const toPlace = (file: OwnFile): ToPlace => ({ path: file.path, shape: file.w && file.h ? file.w / file.h : file.kind === 'video' ? 16 / 9 : 4 / 3 });

/** The board made a moment ago: its name is there to be written over. */
export const freshCell = cell('', true);
/** The board that is having pictures of the library chosen for it. */
export const pickingCell = cell('');
/** What was put on a board that is opened now: picked there, and in sight. */
export const cameCell = cell<{ board: string; ids: readonly string[] } | null>(null, true);

/** Imports and drops share the same media checks. Keep the destination captured at the time of the action. */
export async function importedPictures(paths: Promise<readonly string[]>): Promise<OwnFile[]> {
  const came = await paths;
  if (!came.length) return [];
  const files = (await knownFiles(came)).filter(isPicture);
  if (files.length < came.length) sayError(boardWord(currentLanguage(), 'onlySeen'));
  return files;
}

export async function addToOpenBoard(id: string, files: readonly OwnFile[] | Promise<readonly OwnFile[]>) {
  try {
    const chosen = await files;
    if (!chosen.length) return;
    const ids = await boardActions.add(id, chosen.map(toPlace));
    cameCell.set({ board: id, ids });
  } catch { sayError(lookup('libraryPage.failed')); }
}

/** A name no other has: Untitled, Untitled 2. */
export function freeName(name = boardWord(currentLanguage(), 'untitled')): string {
  const had = new Set(boardsNow().map((one) => one.name));
  for (let n = 1; ; n++) { const said = n > 1 ? `${name} ${n}` : name; if (!had.has(said)) return said; }
}
export const boardFromRoot = cell('');
export const openBoard = (id: string): void => {
  const from = librarySpot();
  boardFromRoot.set(from.kind === 'files' && !from.at ? id : '');
  showLibrarySpot({ kind: 'files', at: boardPlace(id) });
};
/** An empty one, opened with its name to be written. */
export async function newBoard(): Promise<void> {
  try { const board = await boardActions.make(freeName()); freshCell.set(board.id); openBoard(board.id); } catch { sayError(lookup('libraryPage.failed')); }
}
export async function dropBoard({ id, name }: Pick<BoardTold, 'id' | 'name'>): Promise<void> {
  try { await boardActions.drop(id); } catch { sayError(lookup('libraryPage.failed')); return; }
  say(fillIn(boardWord(currentLanguage(), 'removed'), { name }), { undo: () => boardActions.back(id) });
}

/** On that board, or (null) on one made for them. */
export async function putOnBoard(files: readonly OwnFile[], to: Pick<BoardTold, 'id' | 'name'> | null, { once = false } = {}): Promise<boolean> {
  const lang = currentLanguage();
  const its = files.filter(isPicture);
  if (!its.length) { sayError(boardWord(lang, 'onlySeen')); return false; }
  try {
    const pictures = its.map(toPlace);
    const board = to ?? await boardActions.make(freeName(), pictures);
    const ids = to ? await (once ? boardActions.addOnce : boardActions.add)(to.id, pictures) : [];
    const count = to ? ids.length : pictures.length;
    say(fillIn(boardWord(lang, count === 0 ? 'already' : count > 1 ? 'putN' : 'put'), { n: count.toLocaleString(), name: board.name }), {
      undo: count ? () => (to ? boardActions.off(to.id, ids) : boardActions.drop(board.id)) : undefined,
      also: { label: lookup('libraryPage.look'), run: () => { if (to && ids.length) cameCell.set({ board: to.id, ids }); openBoard(board.id); } },
    });
    return true;
  } catch { sayError(lookup('libraryPage.failed')); return false; }
}
/** Which one: those there are, the one changed last first, and a new one. */
export function boardEntries(files: readonly OwnFile[], boards: readonly BoardTold[]): ContextMenuEntry[] {
  return boardChoices(boards.slice(0, 14), board => void putOnBoard(files, board));
}
export function boardChoices(boards: readonly BoardTold[], pick: (board: BoardTold | null) => void): ContextMenuEntry[] {
  return [
    ...boards.map((board): ContextMenuEntry => ({ id: board.id, icon: <ColumnMark name="board" size={14} />, label: board.name, onSelect: () => pick(board) })),
    ...(boards.length ? [{ id: 'board-line', separator: true as const }] : []),
    { id: 'new', icon: <Plus size={14} />, label: boardWord(currentLanguage(), 'fresh'), onSelect: () => pick(null) },
  ];
}

/** Files that were just brought in, as soon as the library knows them, and how large their pictures are; those it does not know after a while are left out. */
export function knownFiles(paths: readonly string[], within = 8000, measured = 2500): Promise<OwnFile[]> {
  return new Promise((done) => {
    const began = Date.now();
    let files: OwnFile[] = [];
    let off = () => {};
    let timer: ReturnType<typeof setInterval> | undefined;
    const end = () => { off(); clearInterval(timer); done(files); };
    const look = (byPath: ReadonlyMap<string, OwnFile>) => {
      files = paths.flatMap((path) => byPath.get(path) ?? []);
      if (files.length === paths.length && files.every((file) => !isPicture(file) || (file.w && file.h))) end();
    };
    off = onLibraryWall(({ byPath }) => look(byPath));
    timer = setInterval(() => { const waited = Date.now() - began; if (waited > within || (waited > measured && files.length === paths.length)) end(); }, 200);
    refreshSaved();
  });
}

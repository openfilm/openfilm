/**
 * How files are laid out, wherever they are listed: on the wall by the shoot they are of or in the order asked for, or
 * as a list; photos nearly the same behind the clearest of them, until its corner is pressed.
 */
import * as React from 'react';
import { useLanguage } from '@/i18n';
import { shootsOf, whenOf } from '@/lib/library-shoots';
import { stacked, type Heap, type Stack } from '@/lib/library-stacks';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { cell } from './cell';
import { useDesk } from './desk';
import { cellShape, FileCell } from './FileCell';
import { fileThing, type ThingOf } from './things';
import { useView, type FileSort } from './view';
import { Wall, type WallPart } from './Wall';

type File = ThingOf<'file'>;
/** The room two lines have under a picture: its name, and how long or how large it is. */
const NAMED = 45;
/** With them the pictures are a little larger than on a wall without a word. */
const LARGER = 1.16;
const NO_HEAPS: readonly Heap[] = [];
const NO_STACKS: ReadonlyMap<string, Stack> = new Map();

/** The stacks whose photos stand side by side, by the one that stands for each: for as long as the window is open. */
const spreadCell = cell<ReadonlySet<string>>(new Set());
const spread = (path: string): void => { const now = new Set(spreadCell.get()); if (!now.delete(path)) now.add(path); spreadCell.set(now); };

/** Files with their stacks. Which there are is as it was known when the page came up: what is found out while one looks
 * waits for the next time, so that no photo goes from under one's eyes. */
export function useStacks(): (files: readonly OwnFile[]) => ReturnType<typeof stacked> {
  const wall = useLibraryWall();
  const first = React.useRef<readonly Heap[] | null>(null);
  if (!first.current && wall.ready) first.current = wall.heaps;
  const heaps = first.current ?? NO_HEAPS;
  const open = spreadCell.use();
  return React.useCallback((files: readonly OwnFile[]) => stacked(files, heaps, open), [heaps, open]);
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const ORDERS: Readonly<Record<FileSort, (a: OwnFile, b: OwnFile) => number>> = {
  new: (a, b) => b.takenMs - a.takenMs, old: (a, b) => a.takenMs - b.takenMs, name: (a, b) => byName.compare(a.name, b.name), size: (a, b) => b.size - a.size, length: (a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0),
};
const ordered = (files: readonly OwnFile[], sort: FileSort): OwnFile[] => [...files].sort(ORDERS[sort]);

export interface Laid { parts: readonly WallPart<File>[]; /** all of them, as they are seen one after the other */ order: readonly File[]; of: ReadonlyMap<string, Stack> }
/** One's files as the person has them laid out. `landing`: where what is brought in goes (its shoot is named by its day); `given`: they come in an order of their own. */
export function useLaid(files: readonly OwnFile[], landing = '', given = false): Laid {
  const lang = useLanguage();
  const { tools } = useDesk();
  const view = useView(tools);
  const stack = useStacks();
  return React.useMemo(() => {
    if (given && view.as !== 'list') { const one = stack(files); const things = one.files.map(fileThing); return { parts: [{ id: 'all', things }], order: things, of: one.of }; }
    if (view.as === 'list') return { parts: [], order: ordered(files, view.sort).map(fileThing), of: NO_STACKS };
    if ((tools && !view.grouped) || (view.sort !== 'new' && view.sort !== 'old')) { const one = stack(ordered(files, view.sort)); const things = one.files.map(fileThing); return { parts: [{ id: 'all', things }], order: things, of: one.of }; }
    const of = new Map<string, Stack>();
    const shoots = shootsOf(files, landing);
    /* the first there was first: the shoots, and in each its files, as it went */
    const parts = (view.sort === 'old' ? [...shoots].reverse() : shoots).map((shoot) => {
      const one = stack(view.sort === 'old' ? [...shoot.files].reverse() : shoot.files);
      for (const [path, its] of one.of) of.set(path, its);
      const when = whenOf(shoot.from, shoot.to, lang);
      return { id: shoot.id, name: shoot.name ?? when, ...(shoot.name ? { note: when } : {}), things: one.files.map(fileThing) };
    });
    return { parts, order: parts.flatMap((part) => part.things), of };
  }, [files, view.as, view.sort, view.grouped, tools, landing, lang, stack, given]);
}

/** Files on the wall, in the parts given, with their stacks. */
export function FilesWall({ parts, of, size }: { parts: readonly WallPart<File>[]; of: ReadonlyMap<string, Stack>; size?: number }) {
  const { tools } = useDesk();
  const { named } = useView(tools);
  const larger = (size ?? 1) * (named && tools ? LARGER : 1);
  return <Wall parts={parts} shape={cellShape} under={named ? NAMED : 0} size={larger} draw={(thing, width, height) => { const one = of.get(thing.file.path); return <FileCell thing={thing} width={width} height={height} named={named} heap={one?.n} spread={one?.open} onHeap={spread} />; }} />;
}

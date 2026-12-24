/**
 * Photos nearly the same, taken one after another (studio/server library-looks.mjs): on the wall the clearest stands for
 * all of them, with how many there are at its corner. Pressed there they stand beside it, where they are, and it stays
 * where it was.
 */
import type { OwnFile } from './library-wall';

/** `best`: the clearest of them. */
export interface Heap { best: string; files: readonly string[] }
export interface Stack { /** how many there are of it here */ n: number; open: boolean }

/**
 * The files in the order given with each stack closed behind its best, or, for those in `open`, its others after it.
 * `of`: the stacks, by the place of the one that stands for each. One of which only one is here is no stack.
 */
export function stacked(files: readonly OwnFile[], heaps: readonly Heap[], open: ReadonlySet<string>): { files: readonly OwnFile[]; of: ReadonlyMap<string, Stack> } {
  if (!heaps.length) return { files, of: new Map() };
  const heapOf = new Map(heaps.flatMap((heap) => heap.files.map((path) => [path, heap] as const)));
  const here = new Map<Heap, OwnFile[]>();
  for (const file of files) { const heap = heapOf.get(file.path); if (heap) { const had = here.get(heap); if (had) had.push(file); else here.set(heap, [file]); } }
  const of = new Map<string, Stack>();
  const done = new Set<Heap>();
  const out: OwnFile[] = [];
  for (const file of files) {
    const heap = heapOf.get(file.path);
    const all = heap ? here.get(heap)! : [];
    if (!heap || all.length < 2) { out.push(file); continue; }
    if (done.has(heap)) continue;
    done.add(heap);
    const best = all.find((one) => one.path === heap.best) ?? all[0]!;
    const shown = open.has(best.path);
    of.set(best.path, { n: all.length, open: shown });
    out.push(best, ...(shown ? all.filter((one) => one !== best) : []));
  }
  return { files: out, of };
}

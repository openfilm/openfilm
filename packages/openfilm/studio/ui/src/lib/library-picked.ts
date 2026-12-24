/**
 * What is picked in the Library. One press picks, everywhere: in Studio the next one takes its place, with ⌘ one more
 * and with ⇧ all from the last one to it; in Chat every press ticks one more, and what is ticked stays as one goes from
 * music to stickers to one's photos, since a film is made of all of them.
 *
 * Kept outside React, one for the page: a tile asks only whether it is picked (`useIsPicked`), so a press draws again
 * the one or two tiles it changes and nothing else on a wall of thousands.
 */
import * as React from 'react';

export interface Pickable {
  key: string;
  /** among several picked only one of these at a time (a film has one voice, one piece of music, one look) */
  single?: string | undefined;
}
export interface Picked<T extends Pickable> { list: readonly T[]; anchor: string | null }

export const NOTHING: Picked<never> = { list: [], anchor: null };

/** Pressed: alone (`one`), one more or let go (`more`), or everything from the last one pressed to it (`to`). */
export function pressed<T extends Pickable>(now: Picked<T>, thing: T, how: 'one' | 'more' | 'to', order: readonly T[] = []): Picked<T> {
  if (how === 'to' && now.anchor) {
    const from = order.findIndex((one) => one.key === now.anchor);
    const to = order.findIndex((one) => one.key === thing.key);
    if (from >= 0 && to >= 0) return { list: together(order.slice(Math.min(from, to), Math.max(from, to) + 1)), anchor: now.anchor };
  }
  if (how === 'more') {
    const has = now.list.some((one) => one.key === thing.key);
    return { list: has ? now.list.filter((one) => one.key !== thing.key) : together([...now.list, thing]), anchor: thing.key };
  }
  return { list: [thing], anchor: thing.key };
}

/** Several at once, the last of those there may be only one of kept. */
export function together<T extends Pickable>(things: readonly T[]): T[] {
  const last = new Map<string, string>();
  for (const thing of things) if (thing.single) last.set(thing.single, thing.key);
  return things.filter((thing) => !thing.single || last.get(thing.single) === thing.key);
}

/* ── the page's ── */

let picked: Picked<Pickable> = NOTHING;
let keys: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function setPicked<T extends Pickable>(next: Picked<T>): void {
  if (next.list === picked.list && next.anchor === picked.anchor) return;
  picked = next;
  keys = new Set(next.list.map((thing) => thing.key));
  for (const fn of listeners) fn();
}
export const pickedNow = <T extends Pickable>(): Picked<T> => picked as Picked<T>;
export const isPicked = (key: string): boolean => keys.has(key);
export const clearPicked = (): void => { if (picked.list.length) setPicked(NOTHING); };
export const letGo = (gone: ReadonlySet<string>): void => {
  if (picked.list.some((thing) => gone.has(thing.key))) setPicked({ ...picked, list: picked.list.filter((thing) => !gone.has(thing.key)) });
};
/** Things picked, as they are now (a file renamed, a star given): the same ones, told anew. */
export function renewPicked<T extends Pickable>(renew: (thing: T) => T | null): void {
  let changed = false;
  let { anchor } = picked;
  const list = (picked.list as readonly T[]).flatMap((thing) => {
    const next = renew(thing);
    if (next !== thing) changed = true;
    if (next && thing.key === anchor) anchor = next.key;
    return next ? [next] : [];
  });
  if (changed) setPicked({ anchor, list });
}

/* what was picked when a box began to be drawn over things: what tells of it goes by that until it is let go of */
let told: Picked<Pickable> | null = null;
export function holdPicked(on: boolean): void {
  told = on ? picked : null;
  for (const fn of listeners) fn();
}
/** What is picked, for what tells of it: it holds still while a box goes over one thing after another. */
export const usePicked = <T extends Pickable>(): Picked<T> => React.useSyncExternalStore(subscribe, () => told ?? picked, () => picked) as Picked<T>;
export const useIsPicked = (key: string): boolean => React.useSyncExternalStore(subscribe, () => keys.has(key), () => false);
/** Whether anything is picked at all (the bar at the foot is there). */
export const useAnyPicked = (): boolean => React.useSyncExternalStore(subscribe, () => (told ?? picked).list.length > 0, () => false);

/**
 * What is heard in the Library: one thing at a time, from any page of it, going on as one looks at something else.
 *
 * One player for the window, outside React: a row asks only whether it is the one playing, so a song playing draws
 * again its own row and the bar at the foot, sixty times a second, and none of the others.
 *
 * A song tried on a film is heard from the film, which plays with it: its row shows that as if it were heard here
 * (`heardInFilm`).
 */
import * as React from 'react';
import { lookup } from '@/i18n';
import { failedHere, heardHere, isLibraryItemReady, libraryUrl } from '@/lib/library';
import { createPreviewPlayer } from '@/lib/library-player';
import { sayError } from '@/lib/library-undo';
import { sampleUrl } from '@/lib/library-voices';
import { savedSources } from '@/lib/saved';
import type { Thing, ThingOf } from './things';
import { fillIn } from './words';

interface Heard { id: string; name: string; durationMs?: number; src: string; item?: string; /** a file of the person's own: here already */ own?: true }

/** Where a thing is heard; null: it has no sound (or none until it is made: a voice of one's own). */
function heardOf(thing: Thing): Heard | null {
  const { key: id, name } = thing;
  if (thing.kind === 'item') return { id, name, src: libraryUrl(thing.item.id), item: thing.item.id, ...(thing.item.durationMs ? { durationMs: thing.item.durationMs } : {}) };
  if (thing.kind === 'file') return { id, name, src: savedSources.file(thing.file), own: true, ...(thing.file.durationMs ? { durationMs: thing.file.durationMs } : {}) };
  if (thing.kind === 'voice') { const src = sampleUrl(thing.voice); return src ? { id, name, src, ...(thing.voice.sample ? { item: thing.voice.sample } : {}) } : null; }
  if (thing.kind === 'own-voice') return thing.voice.previewUrl ? { id, name, src: thing.voice.previewUrl } : null;
  return null;
}

const player = createPreviewPlayer<Heard>({ onReady: (one) => { if (one.item) heardHere(one.item); } });
let frame = 0;
let missed: Heard | null = null;
player.subscribe(() => {
  const { status, error, ready, item } = player.getSnapshot();
  if (status === 'playing' && !frame) {
    const tick = () => { player.tick(); frame = player.getSnapshot().status === 'playing' ? requestAnimationFrame(tick) : 0; };
    frame = requestAnimationFrame(tick);
  }
  if (error && item?.item && !ready && !isLibraryItemReady(item.item)) failedHere(item.item);
  /* one that is not heard is said, once: a press on it asks for it again */
  if (!error) missed = null;
  else if (item && missed !== item) { missed = item; sayError(fillIn(lookup(item.own ? 'libraryPage.notPlayed' : 'libraryPage.notCome'), { name: item.name })); }
});

export type Playing = '' | 'playing' | 'loading' | 'paused' | 'error';
/* what a film plays that is tried on it, and how */
let inFilm: { key: string; status: Playing } | null = null;
const filmListeners = new Set<() => void>();
export function heardInFilm(next: { key: string; status: Playing } | null): void {
  if (inFilm?.key === next?.key && inFilm?.status === next?.status) return;
  inFilm = next;
  for (const fn of filmListeners) fn();
}
const subscribe = (fn: () => void) => { const leave = player.subscribe(fn); filmListeners.add(fn); return () => { leave(); filmListeners.delete(fn); }; };
const stateOf = (key: string): Playing => {
  if (inFilm?.key === key) return inFilm.status;
  const { item, status } = player.getSnapshot();
  return item?.id === key && status !== 'idle' ? status : '';
};
/** Whether this one is heard now. */
export const usePlaying = (key: string): Playing => React.useSyncExternalStore(subscribe, () => stateOf(key), () => '');
/** What is heard, moment by moment: for the bar that shows how far along it is. */
export const useHearing = () => React.useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
export const isPlaying = (key: string): boolean => ['playing', 'loading'].includes(stateOf(key));

/** Play it, or pause it when it is playing. A sentence of one's own said by a voice: `src`. */
export function hear(thing: Thing, src?: string): void {
  const one = heardOf(thing);
  if (player.getSnapshot().item?.id !== thing.key) moment = null;
  if (src) { player.toggle({ id: thing.key, name: thing.name, src }, src); return; }
  if (one) player.toggle(one, one.src);
}
/** What someone said in a file, heard from that moment (s), of a clip its sound; pressed again while it is heard, it pauses. */
export function hearFrom(thing: ThingOf<'file'>, from: number): void {
  const { item, status } = player.getSnapshot();
  const same = item?.id === thing.key;
  const again = same && moment === from;
  moment = from;
  /* the same file already open goes to the other moment without being read anew */
  if (same && (status === 'playing' || status === 'paused')) {
    if (!again) player.seek(from);
    if (again || status === 'paused') player.toggle(item, item.src);
    return;
  }
  if (same) player.close();
  const src = `${savedSources.file(thing.file)}#t=${from.toFixed(2)}`;
  player.toggle({ id: thing.key, name: thing.name, src, own: true, ...(thing.file.durationMs ? { durationMs: thing.file.durationMs } : {}) }, src);
}
/* the moment of the one heard that was asked for last; it changes only as the player does something */
let moment: number | null = null;
/** That moment, for the file it is of; null: it is not heard, or was begun at its beginning. */
export const useHeardFrom = (key: string): number | null => React.useSyncExternalStore(player.subscribe, () => { const { item, status } = player.getSnapshot(); return item?.id === key && status !== 'idle' ? moment : null; }, () => null);
/** Which of these lines is being said, of the file that is heard; -1: none. It changes only from one line to the next. */
export const useLineHeard = (key: string, lines: readonly { at: number }[]): number => React.useSyncExternalStore(player.subscribe, () => { const { item, status, time } = player.getSnapshot(); return item?.id === key && status !== 'idle' ? lines.findLastIndex(({ at }) => at <= time * 1000 + 20) : -1; }, () => -1);
/** What is heard now, playing or paused; null: nothing. */
export const heardNow = (): string | null => player.getSnapshot().item?.id ?? null;
/** Play it, from where it was when it is the one paused; leave it be when it is playing. */
export const hearOn = (thing: Thing): void => { if (!isPlaying(thing.key)) hear(thing); };
export const hush = (): void => { if (player.getSnapshot().status !== 'idle') player.pause(); };
export const hearAt = (sec: number): void => player.seek(sec);
export const stopHearing = (): void => { if (player.getSnapshot().item) player.close(); };

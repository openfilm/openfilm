/**
 * What there is to put in order among one's files (lib/library-tidy), looked for once they are on the page and again as
 * they change. What the person left as it is is kept on this computer; so is how much there was when they last looked,
 * so that the dot beside 整理 is there for what is new and not for ever.
 */
import * as React from 'react';
import { useOut } from '@/lib/library-bin';
import { howMuch, stillSo, type Found, type Lost } from '@/lib/library-tidy';
import { say, sayError } from '@/lib/library-undo';
import { useLibraryWall } from '@/lib/library-wall';
import { savedActions, useSavedRevision } from '@/lib/saved';
import { kept } from '@/lib/sidebar-state';
import { TIDY, showLibrarySpot } from '@/lib/library-kinds';
import { lookup } from '@/i18n';
import { cell } from './cell';
import { fillIn } from './words';

/** 整理 is gone to at one of its parts, `from` another page of one's files, which its way back leads to. */
export const tidyAt = cell<{ part?: string; from?: string | undefined } | null>(null);
export function goTidy(part?: string, from?: string): void { tidyAt.set({ ...(part ? { part } : {}), from }); showLibrarySpot({ kind: 'files', at: TIDY }); }

export interface Tidy extends Found { ready: boolean }
const NOTHING: Tidy = { lost: [], alike: [], same: [], poor: [], left: 0, ready: false };

let tidy: Tidy = NOTHING;
let readFor = -1;
let reading = false;
let again = false;
/* how many show it as it is found out: while any does, it is asked for until all of it is known */
let following = 0;
const listeners = new Set<() => void>();
const tell = (next: Tidy) => { tidy = next; for (const fn of listeners) fn(); };

async function read(revision: number, wait = false): Promise<void> {
  if (reading) { again = true; return; }
  reading = true;
  readFor = revision;
  try {
    const response = await fetch(`/api/saved/tidy${wait ? '?wait=1' : ''}`, { cache: 'no-store' });
    if (!response.ok) throw new Error('tidy');
    const { lost, alike, same, poor, left } = await response.json() as Found;
    tell({ lost, alike, same, poor, left, ready: true });
  } catch { tell({ ...tidy, left: 0, ready: true }); } finally { reading = false; }
  if (again) { again = false; void read(readFor); } else if (tidy.left > 0 && following) void read(readFor, true);
}

const NONE: readonly string[] = [];
const leftStore = kept<readonly string[]>('openfilm.library.tidy-left', (raw) => { const list: unknown = JSON.parse(raw ?? '[]'); return Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string') : NONE; }, (list) => JSON.stringify(list));
/** Leave these as they are (lib/library-tidy's keys): they are not brought up again. */
export function leave(keys: readonly string[], on = true): void {
  const rest = leftStore.get().filter((one) => !keys.includes(one));
  leftStore.set((on ? [...rest, ...keys] : rest).slice(-2000));
}

/** What the person wants left as it is, by its keys. */
export function useLeft(): ReadonlySet<string> {
  const left = React.useSyncExternalStore(leftStore.subscribe, leftStore.get, () => NONE);
  return React.useMemo(() => new Set(left), [left]);
}
/** What there is to put in order; `follow`: shown as it is found out. */
export function useTidy(follow = false): Tidy {
  const revision = useSavedRevision();
  const { ready, byPath } = useLibraryWall();
  const now = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => tidy, () => NOTHING);
  const left = useLeft();
  const out = useOut();
  React.useEffect(() => {
    if (!follow) return undefined;
    following += 1;
    return () => { following -= 1; };
  }, [follow]);
  /* once the page has one's files: they come first */
  React.useEffect(() => { if (ready && (readFor !== revision || (follow && tidy.left > 0 && !reading))) void read(revision, readFor === revision); }, [ready, follow, revision]);
  return React.useMemo(() => { const found = stillSo(now, byPath, left); return { ready: now.ready, ...found, lost: found.lost.filter((one) => !out(one.path)) }; }, [now, byPath, left, out]);
}

const seenStore = kept<number>('openfilm.library.tidy-seen', (raw) => Number(raw) || 0, (n) => (n ? String(n) : ''));
/** Looked through now: the dot is there again when there is more. */
export const sawTidy = (found: Found): void => { if (seenStore.get() !== howMuch(found)) seenStore.set(howMuch(found)); };
/** Whether there is something new to put in order: a moved file found again, or more than there was. */
export function useTidyNews(found: Found): boolean {
  const seen = React.useSyncExternalStore(seenStore.subscribe, seenStore.get, () => 0);
  return found.lost.some((one) => one.to) || howMuch(found) > seen;
}

/** Each pointed at where it is now: whatever used it has it again. */
export async function takeBack(list: readonly Lost[]): Promise<void> {
  const found = list.filter((one) => one.to);
  let back = 0;
  for (const one of found) await savedActions.relink(one.path, one.to!).then(() => { back += 1; }, () => {});
  if (!back) { sayError(lookup('libraryPage.takeBackFailed')); return; }
  say(fillIn(lookup(back < found.length ? 'libraryPage.tookBackSome' : back > 1 ? 'libraryPage.tookBackMany' : 'libraryPage.tookBack'), { n: back, failed: found.length - back, name: found[0]!.name }));
}

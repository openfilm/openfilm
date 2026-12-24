/**
 * The app shown round, once (components/first): the few things asked of someone new as it opens for the first time, and
 * after them the short list at the sidebar's foot, each line of which is ticked by doing it.
 *
 * Only the app has it, and says so (lib/host.ts `firstTime`). Whoever used the app before sees nothing of it unless they
 * ask (the account's menu). One for the whole app, kept in browser storage: every tab goes by the same, and what was
 * begun goes on after a restart.
 */
import * as React from 'react';
import { usedBefore } from './app-mode.ts';
import { BEGUN, NEVER, parseFirstTime, withDeed, type Deed, type FirstTime, type Hint, type Point, type Step } from './first-time-steps.ts';
import { studioHost } from './host.ts';
import { kept } from './sidebar-state.ts';
import { ownWindow } from './workbench-windows.ts';

export * from './first-time-steps.ts';

const store = kept<FirstTime>('openfilm.first-time', parseFirstTime, (now) => JSON.stringify(now));
/* looked at as the page starts, before anything it keeps says that the app was used */
const wasNew = !usedBefore();
let looked = false;
const here = (): boolean => Boolean(studioHost?.firstTime) && !ownWindow();
function now(): FirstTime {
  if (!here()) return NEVER;
  if (!looked) {
    looked = true;
    if (wasNew && store.get() === NEVER) store.set(BEGUN);
  }
  return store.get();
}
export const useFirstTime = (): FirstTime => React.useSyncExternalStore(store.subscribe, now, () => NEVER);

const change = (next: Partial<FirstTime>): void => { if (here()) store.set({ ...now(), ...next }); };
export const firstTime = {
  /** whether this window can be shown round at all */
  can: here,
  /** From the start, asked for: the list with it. */
  again: () => change(BEGUN),
  go: (step: Step) => change({ step }),
  /** Through with what is asked: the list stays. */
  end: () => change({ step: null }),
  fold: (shut: boolean) => change({ shut }),
  putAway: () => change({ done: null, point: null }),
  did(deed: Deed): void {
    if (!here()) return;
    const was = now();
    const next = withDeed(was, deed);
    if (next !== was) store.set(next);
  },
  tell: (hint: Hint) => { if (!now().told.includes(hint)) change({ told: [...now().told, hint] }); },
  point: (what: Point) => change({ point: { what, at: Date.now() } }),
  pointed: () => { if (now().point) change({ point: null }); },
};

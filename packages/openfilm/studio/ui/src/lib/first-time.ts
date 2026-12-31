/**
 * The desktop welcome flow. A checklist saved by an earlier version still lives in the sidebar.
 *
 * Only the app has it, and says so (lib/host.ts `firstTime`). Whoever used the app before sees nothing of it. One for the
 * whole app, kept in browser storage: every tab goes by the same, and what was
 * begun goes on after a restart. That it was gone through is kept by the app too, by its version (GUIDE): a page's
 * storage is of its address, and starts empty when Studio has to take another port.
 */
import * as React from 'react';
import { usedBefore } from './app-mode.ts';
import { atStart, GUIDE, NEVER, parseFirstTime, withDeed, type Deed, type FirstTime, type Hint, type Point, type Step } from './first-time-steps.ts';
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
    const was = store.get(), next = atStart(was, wasNew, studioHost?.firstTime?.seen);
    if (next !== was) store.set(next);
    if (!next.step) studioHost?.firstTime?.saw?.(GUIDE);
  }
  return store.get();
}
export const useFirstTime = (): FirstTime => React.useSyncExternalStore(store.subscribe, now, () => NEVER);

const change = (next: Partial<FirstTime>): void => { if (here()) store.set({ ...now(), ...next }); };
export const firstTime = {
  go: (step: Step) => change({ step }),
  /** Keep any existing checklist progress when leaving the guide. */
  end: () => { change({ step: null }); if (here()) studioHost?.firstTime?.saw?.(GUIDE); },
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

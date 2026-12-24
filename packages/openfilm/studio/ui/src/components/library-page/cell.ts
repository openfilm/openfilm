import * as React from 'react';

/**
 * One value the page's parts share, outside React's tree: who reads it is drawn again as it changes, nobody else (the
 * words a caption is tried in, the picture a filter is seen on, what is large over the page).
 */
export function cell<T>(first: T) {
  let now = first;
  const listeners = new Set<() => void>();
  const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  return {
    get: () => now,
    set: (next: T) => { if (Object.is(next, now)) return; now = next; for (const fn of listeners) fn(); },
    use: () => React.useSyncExternalStore(subscribe, () => now, () => first),
  };
}

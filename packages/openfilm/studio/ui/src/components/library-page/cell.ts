import * as React from 'react';
import { placeInFront, useLibraryPlace, type Place } from '@/lib/library-place';

/**
 * One value the page's parts share, outside React's tree: who reads it is drawn again as it changes, nobody else (the
 * words a caption is tried in, the picture a filter is seen on, what is large over the page).
 *
 * The Library's page and the Library beside a film each have their own of it (lib/library-place), but of what is the
 * same wherever one looks (`everywhere`): a photo on its way into the library, a part taken of a clip.
 */
export function cell<T>(first: T, everywhere = false) {
  const now = new Map<Place, T>();
  const listeners = new Set<() => void>();
  const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  const of = (place: Place): Place => (everywhere ? 'page' : place);
  const read = (place: Place): T => (now.has(of(place)) ? now.get(of(place))! : first);
  return {
    get: (place = placeInFront()) => read(place),
    set: (next: T, place = placeInFront()) => { if (Object.is(next, read(place))) return; now.set(of(place), next); for (const fn of listeners) fn(); },
    use: () => { const place = useLibraryPlace(); return React.useSyncExternalStore(subscribe, () => read(place), () => first); },
    /** what one makes of it: drawn again only as that changes */
    part: <P,>(of: (now: T) => P): P => { const place = useLibraryPlace(); return React.useSyncExternalStore(subscribe, () => of(read(place)), () => of(first)); },
  };
}

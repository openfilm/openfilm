/**
 * Where the Library is looked at: on its own page (`page`), or beside a film, in the conversation's column (`film`).
 * It is one library, and each of the two keeps its own place in it: the kind that is open, what is picked, looked for
 * and narrowed there. Going to one's film and back never moves the other.
 *
 * What is drawn goes by the place it is in (`PlaceContext`); a key, a menu, some work that has ended go by the one in
 * front. Only one is at a time: beside the film the Library is drawn while nothing is over the film.
 */
import * as React from 'react';

export type Place = 'page' | 'film';
export const PlaceContext = React.createContext<Place>('page');
export const useLibraryPlace = (): Place => React.useContext(PlaceContext);

let front: Place = 'page';
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const set = (next: Place) => { if (front === next) return; front = next; for (const fn of listeners) fn(); };
export const placeInFront = (): Place => front;
/** The Library beside the film comes to the front; answers how it goes. */
export function bringToFront(place: Place): () => void {
  set(place);
  return () => { if (front === place) set('page'); };
}
/** Whether what is drawn here is of the one in front: only that one says what was just done. */
export function useInFront(): boolean {
  const place = useLibraryPlace();
  return React.useSyncExternalStore(subscribe, () => front === place, () => true);
}

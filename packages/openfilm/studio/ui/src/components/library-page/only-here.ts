/**
 * On the page of one's files another folder is another start: what was picked is let go of there, but for what it shows
 * as well (a file shown in its folder), so that what stands at the right is always of what one looks at.
 */
import * as React from 'react';
import { pickedNow, setPicked } from '@/lib/library-picked';
import { useLibraryPlace } from '@/lib/library-place';
import type { Thing } from './things';

/** Where one was last, on the page. */
let last = '';
/** `at`: the folder, or what stands in its place; `has`: whether it shows this. */
export function useOnlyHere(at: string, has: (thing: Thing) => boolean): void {
  const place = useLibraryPlace();
  const shows = React.useRef(has);
  shows.current = has;
  React.useEffect(() => {
    if (place !== 'page' || last === at) return;
    last = at;
    const now = pickedNow<Thing>('page');
    const list = now.list.filter((thing) => shows.current(thing));
    if (list.length < now.list.length) setPicked({ list, anchor: list[0]?.key ?? null }, 'page');
  }, [at, place]);
}

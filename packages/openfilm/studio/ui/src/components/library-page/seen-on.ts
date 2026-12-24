/**
 * The picture a look is seen on: the film's own, as it comes; one of the person's photos, picked in the page's 看在 and
 * kept on this computer; or each look's own sample. A picture that does not load is not one to see anything on: what is
 * shown then is the sample.
 */
import * as React from 'react';
import { kept } from '@/lib/sidebar-state';
import { posterUrl } from '@/lib/projects-page';
import { useTarget } from './desk';

/** `film`: the picture of the film in hand; `sample`: each look's own; else a photo of one's own (its place, and where it is read). */
export type SeenOn = 'film' | 'sample' | { path: string; url: string };
const store = kept<SeenOn>('openfilm.library.seen-on', (raw) => {
  try {
    const value = JSON.parse(raw ?? '"film"') as SeenOn;
    if (value === 'film' || value === 'sample') return value;
    return typeof value.path === 'string' && typeof value.url === 'string' && value.url.startsWith('/api/saved/') ? { path: value.path, url: value.url } : 'film';
  } catch { return 'film'; }
}, (on) => JSON.stringify(on));
export const setSeenOn = (on: SeenOn): void => store.set(on);
export const useSeenOnPick = (): SeenOn => React.useSyncExternalStore(store.subscribe, store.get, () => 'film' as const);

/* which pictures loaded, for as long as the window is open */
const loaded = new Map<string, boolean>();
const listeners = new Set<() => void>();
function look(url: string): void {
  if (loaded.has(url)) return;
  const picture = new Image();
  picture.onload = () => { loaded.set(url, picture.naturalWidth > 1); for (const fn of listeners) fn(); };
  picture.onerror = () => { loaded.set(url, false); for (const fn of listeners) fn(); };
  picture.src = url;
}
const useLoaded = (url: string | null): boolean => {
  React.useEffect(() => { if (url) look(url); }, [url]);
  return React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => (url ? loaded.get(url) ?? false : false), () => false);
};

/** The picture of the film in hand, when it has one. */
export function useFilmPicture(): { name: string; url: string } | null {
  const { target } = useTarget();
  const url = target ? posterUrl(target) ?? null : null;
  const there = useLoaded(url);
  return React.useMemo(() => (target && url && there ? { name: target.name, url } : null), [target, url, there]);
}
/** What looks are drawn on; null: each on its own sample. */
export function useSeenOn(): string | null {
  const pick = useSeenOnPick();
  const film = useFilmPicture();
  const own = typeof pick === 'object' ? pick.url : null;
  const there = useLoaded(own);
  return pick === 'sample' ? null : own ? (there ? own : null) : film?.url ?? null;
}

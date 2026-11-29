/**
 * Whether OpenFilm's service here has the Community (profiles, following, likes, comments, notifications, sharing),
 * as Studio asked it (community-share.mjs communityService): `available`; `unavailable`, a service from before it, or
 * Studio run from source with none (what needs it is not offered then, rather than failing); `offline`, none reached
 * (asked again when the window comes back to the front); `checking` until Studio said.
 */
import * as React from 'react';

export type CommunityService = 'checking' | 'available' | 'unavailable' | 'offline';

let state: CommunityService = 'checking';
let asking: Promise<void> | null = null;
const listeners = new Set<() => void>();

function ask(): Promise<void> {
  asking ??= fetch('/api/community/service').then((r) => r.json()).then((body: { state?: unknown }) => {
    const next = body.state === 'available' || body.state === 'unavailable' || body.state === 'offline' ? body.state : 'offline';
    if (next !== state) { state = next; for (const l of listeners) l(); }
  }, () => {
    if (state !== 'offline') { state = 'offline'; for (const l of listeners) l(); }
  }).finally(() => { asking = null; });
  return asking;
}

let watching = false;
function watch() {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  void ask();
  window.addEventListener('focus', () => { if (state === 'offline') void ask(); });
}

/** Asks again now (the way to try again when it was not reached). */
export function recheckCommunityService(): Promise<void> { return ask(); }

/** The service's Community, as last said; the component draws again when that changes. */
export function useCommunityService(): CommunityService {
  React.useEffect(() => { watch(); }, []);
  return React.useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
}

/**
 * A service to connect, asked for from wherever a model that cannot run now was picked (a model menu's greyed line):
 * Settings → Services opens with that service's card, where its key is pasted or its account signed in to.
 *
 *   askToConnect('elevenlabs'); openSettings('models');   // studio/index.ts connectService does both
 *   useConnectAsk((id) => setCard(id));                    // Settings → Services, as it opens and while it is open
 */
import React from 'react';

let pending: string | null = null;
const listeners = new Set<() => void>();

/** Ask Settings → Services to open `provider`'s card (when it opens, or now if it is open). */
export function askToConnect(provider: string): void {
  pending = provider;
  for (const listen of listeners) listen();
}

/** Open the card asked for, once: as the page mounts, and whenever another is asked while it is open. */
export function useConnectAsk(open: (provider: string) => void): void {
  const latest = React.useRef(open);
  latest.current = open;
  React.useEffect(() => {
    const take = () => { if (pending) { const id = pending; pending = null; latest.current(id); } };
    take();
    listeners.add(take);
    return () => { listeners.delete(take); };
  }, []);
}

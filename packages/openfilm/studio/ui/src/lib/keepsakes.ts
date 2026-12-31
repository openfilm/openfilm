/** A cached avatar, a model key or a remembered address cannot identify a creator. Wait for Studio to
 * read the active desktop sign-in. Its opaque local id changes on disconnect and account switch. */
import { useSyncExternalStore } from 'react';
import { issuedIds, validFacts, type KeepsakeEvidence } from '../../../server/keepsake-facts.mjs';

let current: string | null = null;
const listeners = new Set<() => void>();
export function watchKeepsakeScope(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const keepsakeScope = (): string | null => current;
export const useKeepsakeScope = () => useSyncExternalStore(watchKeepsakeScope, keepsakeScope, () => null);

type Identity = { source: 'env' | 'file' | null; account: string | null; accountId?: string; connectionError?: string };

export function observeSignIn(own: Identity | null | undefined) {
  const scope = own?.source === 'file' && own.account && !own.connectionError && own.accountId ? own.accountId : null;
  if (scope === current) return;
  current = scope;
  for (const listener of listeners) listener();
}

/** Studio maps the service's error name to code. An older service can refuse the entire
 * request without identifying bad rows. In that case the queue must stay intact. */
function rejectedRows(refusal: unknown, size: number): Set<number> | null {
  if (!refusal || typeof refusal !== 'object' || !('code' in refusal) || refusal.code !== 'invalid_badges' ||
      !('rejectedFacts' in refusal) || !Array.isArray(refusal.rejectedFacts)) return null;
  const rows = refusal.rejectedFacts;
  if (!rows.length || rows.length > size) return null;
  const rejected = new Set<number>();
  for (const row of rows) {
    if (!Number.isSafeInteger(row) || row < 0 || row >= size || rejected.has(row)) return null;
    rejected.add(row);
  }
  return rejected;
}

/** A workbench can report facts, never an award id, level or progress total. */
export async function offerKeepsakes(scope: string, facts: KeepsakeEvidence[]): Promise<boolean> {
  if (!scope || current !== scope || !validFacts(facts)) return false;
  const cancel = new AbortController();
  const stop = watchKeepsakeScope(() => cancel.abort());
  try {
    const send = (batch: KeepsakeEvidence[]) => fetch('/api/community/badges/personal', {
      method: 'POST', redirect: 'error', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-openfilm-account': scope },
      body: JSON.stringify({ facts: batch }),
      signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(20_000)]),
    });
    let response = await send(facts);
    if (response.status === 400) {
      const rejected = rejectedRows(await response.json(), facts.length);
      if (!rejected || cancel.signal.aborted || current !== scope) return false;
      if (rejected.size === facts.length) return true;
      // One retry only. If it fails, the caller keeps the entire original batch.
      response = await send(facts.filter((_, index) => !rejected.has(index)));
    }
    if (!response.ok) return false;
    const added = issuedIds(await response.json());
    if (cancel.signal.aborted || current !== scope || !added) return false;
    // A zero count refreshes a visible progress meter without raising an award notice.
    window.dispatchEvent(new CustomEvent('openfilm:badges-changed', { detail: { count: added.length } }));
    return true;
  } catch {
    return false;
  } finally {
    stop();
  }
}

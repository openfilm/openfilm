import * as React from 'react';
import { spaceScope, type SpaceIndex, type SpaceScope } from './file-space-scope';
import { refreshSaved, useSavedRevision } from './saved';

const url = '/api/saved/spaces';
const initial = spaceScope({ active: 'default', spaces: [{ id: 'default', name: '', dir: '', location: '' }] });
let snapshot = { scope: initial, ready: false, failed: false };
const get = () => snapshot;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
let reading = -1;
let generation = 0;
let pending = false;
let saved = '';
const publish = (next: typeof snapshot) => { snapshot = next; for (const fn of listeners) fn(); };

function accept(index: SpaceIndex): SpaceScope {
  const key = JSON.stringify(index);
  if (saved !== key || snapshot.failed) {
    const scope = spaceScope(index);
    saved = key;
    publish({ scope, ready: true, failed: false });
  }
  return snapshot.scope;
}

export async function reloadSpaces() {
  if (pending) return;
  const ticket = ++generation;
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error('File spaces');
    const data = await response.json() as SpaceIndex;
    if (ticket === generation) accept(data);
  } catch {
    if (ticket === generation) publish({ ...snapshot, failed: true });
  }
}

type Edit = { action: 'create'; name: string } | { action: 'switch'; id: string } | { action: 'rename'; id: string; name: string };
export async function changeSpace(edit: Edit): Promise<void> {
  if (pending) throw new Error('busy');
  ++generation;
  pending = true;
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(edit) });
    if (!response.ok) throw new Error(String(response.status));
    accept(await response.json() as SpaceIndex);
    refreshSaved();
  } finally { pending = false; }
}

export const currentSpace = () => snapshot.scope;
export const spaceRoot = () => currentSpace().root;
export function useFileSpaces() {
  const revision = useSavedRevision();
  const current = React.useSyncExternalStore(subscribe, get, get);
  React.useEffect(() => {
    if (reading === revision) return;
    reading = revision;
    void reloadSpaces();
  }, [revision]);
  return current;
}

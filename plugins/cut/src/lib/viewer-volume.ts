/**
 * How loud films are heard in the viewer (0–1) and whether they are muted: one volume for every Cut kept in the page
 * (each has a player of its own), so going to another timeline does not turn it back up. A film and its exports keep
 * their own levels.
 */
import { useSyncExternalStore } from 'react';

const FULL = { volume: 1, muted: false };
let current = FULL;
const listeners = new Set<() => void>();

export function setViewerVolume(next: { volume: number; muted: boolean }): void {
  current = next;
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useViewerVolume(): { volume: number; muted: boolean } {
  return useSyncExternalStore(subscribe, () => current, () => FULL);
}

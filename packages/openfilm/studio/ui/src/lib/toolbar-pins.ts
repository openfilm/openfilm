/**
 * Which plugins' buttons are on the top bar, as a browser's extensions are: pinned there, in the order they were
 * pinned, the others a click away in the bar's plugins menu (components/PluginsBar). None is pinned until the person
 * pins it, so however many plugins there are, the bar holds only what the person chose. Kept in this browser, told to
 * every part of the page at once and to its other windows.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'openfilm.toolbar.pinned';
const listeners = new Set<() => void>();
let pins: readonly string[] | null = null;

function read(): readonly string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200).slice(0, 100) : [];
  } catch { return []; }
}

/** The plugins pinned, in the order they were. */
export function pinnedNow(): readonly string[] {
  pins ??= read();
  return pins;
}

/** Pin a plugin's buttons on the bar (last), or take them off it. */
export function setPinned(owner: string, on: boolean): void {
  const now = pinnedNow();
  const next = on ? (now.includes(owner) ? now : [...now, owner]) : now.filter((id) => id !== owner);
  if (next === now) return;
  pins = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* this page only */ }
  for (const fn of listeners) fn();
}

if (typeof window !== 'undefined') {
  /* pinned or not in another window of the page */
  window.addEventListener('storage', (e) => { if (e.key === KEY) { pins = read(); for (const fn of listeners) fn(); } });
}

/** The plugins pinned, kept up to date. */
export function usePinned(): readonly string[] {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, pinnedNow, pinnedNow);
}

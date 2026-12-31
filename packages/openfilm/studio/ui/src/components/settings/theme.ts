/**
 * Follow the system unless the person picked light or dark. Both index.html files set the theme before
 * the first paint. Keep it current in every open page, including the welcome window.
 */
import React from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

const KEY = 'openfilm.theme';
const dark = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function saved(): ThemeMode {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch { return 'system'; }
}

let mode = saved();
const listeners = new Set<() => void>();

function apply(next: ThemeMode) {
  mode = next;
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.dataset.theme = mode === 'system' ? (dark?.matches ? 'dark' : 'light') : mode;
  for (const listener of listeners) listener();
}

if (dark) {
  apply(mode);
  dark.addEventListener('change', () => { if (mode === 'system') apply(mode); });
  window.addEventListener('storage', (event) => {
    if (event.key === KEY || event.key === null) apply(saved());
  });
}

export function setThemeMode(next: ThemeMode) {
  try { localStorage.setItem(KEY, next); } catch { /* not kept past this page */ }
  apply(next);
}

/** The chosen theme and a way to change it; every user of it sees the change. */
export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void] {
  const chosen = React.useSyncExternalStore((on) => { listeners.add(on); return () => listeners.delete(on); }, () => mode, () => 'system' as ThemeMode);
  return [chosen, setThemeMode];
}

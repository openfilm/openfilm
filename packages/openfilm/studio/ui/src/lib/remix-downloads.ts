/**
 * A remix's download minimized from its dialog (components/ProjectSources GitHubDialog) to the sidebar's bottom, as a
 * share on its way is (River, 2026-12-16: it kept the screen until it was done, with nothing else to be done meanwhile):
 * Studio's fetch job goes on, its card (components/RemixingNotice) follows it. Kept in the
 * browser's storage, which every window of the app shares, so each sidebar shows it; once done, the project it made is
 * kept with it (Studio forgets a finished job after a while), until its card opens it or is put away.
 */
import * as React from 'react';

export interface KeptRemix {
  /** Studio's fetch job */
  id: string;
  title: string;
  /** what was fetched, to fetch again when it failed */
  url: string;
  /** the project it made, once done */
  project?: string;
}

const KEY = 'openfilm.remix.downloads';
const KEPT = 6;

let raw: string | null = null;
let parsed: readonly KeptRemix[] = [];
const listeners = new Set<() => void>();
const told = () => { for (const fn of [...listeners]) fn(); };

export function keptRemixes(): readonly KeptRemix[] {
  let now: string | null = null;
  try { now = localStorage.getItem(KEY); } catch { /* no storage: none kept */ }
  if (now === raw) return parsed;
  raw = now;
  try {
    const list: unknown = JSON.parse(now ?? '[]');
    parsed = Array.isArray(list) ? list.filter((r): r is KeptRemix => !!r && typeof r.id === 'string' && typeof r.url === 'string') : [];
  } catch { parsed = []; }
  return parsed;
}

function write(list: readonly KeptRemix[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(-KEPT))); } catch { /* a private window: not kept */ }
  told();
}

/** A download minimized to the sidebar (one kept already under its id: changed). */
export function keepRemix(remix: KeptRemix): void {
  write([...keptRemixes().filter((r) => r.id !== remix.id), remix]);
}

/** One followed again under another job (tried again): it keeps its place. */
export function replaceRemix(id: string, next: KeptRemix): void {
  write(keptRemixes().map((r) => (r.id === id ? next : r)));
}

export function dropRemix(id: string): void {
  if (keptRemixes().some((r) => r.id === id)) write(keptRemixes().filter((r) => r.id !== id));
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  /* another window kept or dropped one */
  const other = (event: StorageEvent) => { if (event.key === KEY || event.key === null) fn(); };
  window.addEventListener('storage', other);
  return () => { listeners.delete(fn); window.removeEventListener('storage', other); };
}

/** The downloads minimized to the sidebar, oldest first; whoever reads it hears each change, in any window. */
export function useKeptRemixes(): readonly KeptRemix[] {
  return React.useSyncExternalStore(subscribe, keptRemixes, () => parsed);
}

/**
 * The library's categories as arranged in Settings › Advanced (lib/library-categories), kept in Studio's prefs.
 */
import * as React from 'react';
import { api, PREFS_EVENT } from '@/api';
import { FIRST_CATEGORY, type LibraryArrangement } from '@/lib/library-categories';

/** The arrangement from Studio's prefs, read again when they change (null until read, or when there is none). */
export function useLibraryArrangement(): LibraryArrangement | null {
  const [arranged, setArranged] = React.useState<LibraryArrangement | null>(null);
  React.useEffect(() => {
    const read = () => { void api.prefs().then((p) => setArranged(p.libraryCategories ?? null)).catch(() => {}); };
    read();
    window.addEventListener(PREFS_EVENT, read);
    return () => window.removeEventListener(PREFS_EVENT, read);
  }, []);
  return arranged;
}

/**
 * The names the person gave packs not theirs (as a contact's note: the pack keeps its own name), by the pack's id, from
 * Studio's prefs, read again when they change.
 */
export function usePackNames(): Readonly<Record<string, string>> {
  const [names, setNames] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    const read = () => { void api.prefs().then((p) => setNames(p.packNames ?? {})).catch(() => {}); };
    read();
    window.addEventListener(PREFS_EVENT, read);
    return () => window.removeEventListener(PREFS_EVENT, read);
  }, []);
  return names;
}

/** A pack not the person's named for them (null: its own name again). */
export async function setPackName(id: string, name: string | null): Promise<unknown> {
  const next = { ...((await api.prefs()).packNames ?? {}) };
  if (name && name.trim()) next[id] = name.trim(); else delete next[id];
  return api.setPrefs({ packNames: next });
}

/** The library's things the person took out of their packs (by id), read again when the prefs change. */
export function useHiddenItems(): readonly string[] {
  const [ids, setIds] = React.useState<readonly string[]>([]);
  React.useEffect(() => {
    const read = () => { void api.prefs().then((p) => setIds(p.hiddenItems ?? [])).catch(() => {}); };
    read();
    window.addEventListener(PREFS_EVENT, read);
    return () => window.removeEventListener(PREFS_EVENT, read);
  }, []);
  return ids;
}

/** Things taken out of the person's packs, or put back. */
export async function hideItems(ids: readonly string[], out: boolean): Promise<unknown> {
  const now = new Set((await api.prefs()).hiddenItems ?? []);
  for (const id of ids) { if (out) now.add(id); else now.delete(id); }
  return api.setPrefs({ hiddenItems: [...now] });
}

/** The arrangement kept: the order of all but the media, and the ones off. */
export function keepArrangement(list: readonly { id: string; on: boolean }[]): Promise<unknown> {
  const rest = list.filter((c) => c.id !== FIRST_CATEGORY);
  return api.setPrefs({ libraryCategories: { order: rest.map((c) => c.id), off: rest.filter((c) => !c.on).map((c) => c.id) } });
}

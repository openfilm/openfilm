/**
 * The keys in use on this page: the actions of the editor and of the plugins on (their manifests' `shortcuts`,
 * lib/keymap), the scheme and custom schemes from Studio's prefs (`keys`), read once and again whenever the page comes
 * back into view (Settings may have changed them in another window), and the keymap they make. The key handlers read
 * it as each key is pressed (`keyAction`); hints and Settings re-render on a change.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { api } from '@/api';
import { actionOf, DEFAULT_KEY_PREFS, hintOf, keyPrefsOf, keymapOf, keyTable, keyTableOf, setKeyTable, type ActionId, type KeyPrefs, type KeyTable, type Keymap } from './keymap.ts';
import type { KeyPress } from './key-press.ts';
import { onPlugins, pluginHere, readPlugins } from './plugins.ts';
import { lookup, useLanguage } from '../i18n/index.ts';

/** ⌘ is the modifier on a Mac, Ctrl elsewhere (as lib/shortcut-hint). */
export const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

let prefs: KeyPrefs = DEFAULT_KEY_PREFS;
let keymap: Keymap = keymapOf(prefs, MAC);
const listeners = new Set<() => void>();
let loaded = false;
const told = () => { for (const fn of listeners) fn(); };

function set(next: KeyPrefs): void {
  if (JSON.stringify(next) === JSON.stringify(prefs)) return;
  prefs = next;
  keymap = keymapOf(next, MAC);
  told();
}

/* what the plugins on declare, as last read: the table is made again only when that changes */
let declared = '';
function plugged(): void {
  const on = readPlugins().filter((p) => p.on && p.shortcuts && pluginHere(p));
  const now = JSON.stringify(on.map((p) => p.shortcuts));
  if (now === declared) return;
  declared = now;
  setKeyTable(keyTableOf(on.map((p) => ({ ...p.shortcuts, owner: p.id }))));
  keymap = keymapOf(prefs, MAC);
  told();
}

function load(): void {
  void api.prefs().then((p) => set(keyPrefsOf(p.keys)), () => { /* Studio not reachable: the keys as they are */ });
}

function ensure(): void {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  plugged();
  onPlugins(plugged);
  load();
  window.addEventListener('focus', load);
}

/** The keys in use. */
export function currentKeymap(): Keymap {
  ensure();
  return keymap;
}

/** The action a key press is, with the keys in use; null when it is none. */
export const keyAction = (e: KeyPress): ActionId | null => actionOf(e, currentKeymap(), MAC);

/** The schemes as kept. */
export function currentKeyPrefs(): KeyPrefs {
  ensure();
  return prefs;
}

/** Keep the schemes (Settings' Save): in use at once here, and in Studio's prefs for every window and next time. */
export async function saveKeyPrefs(next: KeyPrefs): Promise<void> {
  set(next);
  await api.setPrefs({ keys: next });
}

function subscribe(fn: () => void): () => void {
  ensure();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The table of actions in use (the editor's own and the plugins' on). */
export function currentKeyTable(): KeyTable {
  ensure();
  return keyTable();
}

/** The table of actions in use, kept up to date. */
export const useKeyTable = (): KeyTable => useSyncExternalStore(subscribe, currentKeyTable, currentKeyTable);

/** The schemes as kept, kept up to date. */
export const useKeyPrefs = (): KeyPrefs => useSyncExternalStore(subscribe, currentKeyPrefs, () => DEFAULT_KEY_PREFS);

/** The keys in use, kept up to date. */
export const useKeymap = (): Keymap => useSyncExternalStore(subscribe, currentKeymap, currentKeymap);

/** A hint for an action (its first key, ⌘B on a Mac and Ctrl+B elsewhere), with the keys in use; undefined: it has none. */
export function useKeyHint(): (id: ActionId) => string | undefined {
  const map = useKeymap();
  return useMemo(() => (id: ActionId) => hintOf(map, id, MAC), [map]);
}

/**
 * An action's name in the language shown: a plugin's in its own words, the editor's in the editor's; undefined for an
 * action not in the table (its plugin off).
 */
export function actionName(table: KeyTable, id: ActionId, lang: string): string | undefined {
  const action = table.actions.find((a) => a.id === id);
  if (!action) return undefined;
  if (!action.title) return lookup(`settings.shortcuts.actions.${id}`, lang as Parameters<typeof lookup>[1]);
  return action.title[lang] ?? action.title[lang.split('-')[0]!] ?? action.title.en ?? Object.values(action.title)[0];
}

/** An action's name in the language shown (`actionName`), kept up to date. */
export function useActionName(): (id: ActionId) => string | undefined {
  const table = useKeyTable();
  const lang = useLanguage();
  return useMemo(() => (id: ActionId) => actionName(table, id, lang), [table, lang]);
}

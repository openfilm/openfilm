/**
 * Which plugin's own settings are open (components/settings/PluginSettings): the window its settings button at the
 * top bar's right opens, or the plugin itself (openfilm/studio `openPluginSettings`). One at a time; null, none.
 */
import { useSyncExternalStore } from 'react';

let open: string | null = null;
const listeners = new Set<() => void>();
const told = () => { for (const fn of listeners) fn(); };

/** Open a plugin's own settings, by its id. */
export function openPluginSettings(plugin: string): void { open = plugin; told(); }
/** Close them. */
export function closePluginSettings(): void { if (open !== null) { open = null; told(); } }
/** The plugin whose settings are open, kept up to date. */
export const usePluginSettingsOpen = (): string | null =>
  useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => open, () => null);

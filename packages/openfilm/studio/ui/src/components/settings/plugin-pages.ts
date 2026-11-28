/** Which plugins have a page of their own in Settings (components/settings/SettingsModal). */
import React from 'react';
import { usePartsBy } from '@/studio/parts';
import { useKeyTable } from '@/lib/keymap-store';
import { usePlugins, type Plugin } from '@/lib/plugins';

/**
 * The plugins with a page of their own in Settings: those on that set something there (studio/parts `settings`, theirs
 * or a library's they build on: the film's playback, on Cut's) or have keys, in the person's order.
 */
export function usePluginPages(): readonly Plugin[] {
  const plugins = usePlugins();
  const table = useKeyTable();
  const parts = usePartsBy('settings');
  return React.useMemo(() => plugins.filter((p) => p.on && !p.soon && (
    table.actions.some((a) => a.owner === p.id) || table.fixed.some((f) => f.owner === p.id)
    || [p.id, ...(p.requires ?? [])].some((id) => parts.has(id)))), [plugins, table, parts]);
}

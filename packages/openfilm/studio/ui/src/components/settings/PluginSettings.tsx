/**
 * A plugin's own settings, in a window of their own, opened from its button at the top bar's right (or by the plugin,
 * openfilm/studio `openPluginSettings`): what it gives Settings (studio/parts `settings`), what each library it builds
 * on gives for it (the film's playback, on Cut's), then its keys (its manifest's `shortcuts`). Nothing of OpenFilm's
 * own Settings is here, and none of this is there.
 */
import { useLanguage, useT } from '@/i18n';
import { useKeyTable } from '@/lib/keymap-store';
import type { Plugin } from '@/lib/plugins';
import { usePartsBy } from '@/studio/parts';
import { LargeDialog, LargeDialogPage } from '../LargeDialog';
import { inLanguage } from '../SkillPage';
import { PluginKeys, useHasKeys } from './ShortcutsSection';
import { SettingsPage } from './ui';

/** The plugins its settings come from: the plugin itself, and the libraries it builds on. */
const sourcesOf = (plugin: Plugin) => [plugin.id, ...(plugin.requires ?? [])];

/** Whether a plugin has settings of its own: something it (or a library it builds on) gives Settings, or keys. */
export function useHasSettings(plugin: Plugin | null | undefined): boolean {
  const parts = usePartsBy('settings');
  const table = useKeyTable();
  if (!plugin) return false;
  return sourcesOf(plugin).some((id) => parts.has(id)) || table.actions.some((a) => a.owner === plugin.id) || table.fixed.some((f) => f.owner === plugin.id);
}

/** The window. `onScheme`: OpenFilm's Settings opened on Keyboard shortcuts, where the scheme every key comes from is chosen. */
export function PluginSettingsDialog({ plugin, onClose, onScheme }: { plugin: Plugin; onClose: () => void; onScheme: () => void }) {
  const t = useT();
  const language = useLanguage();
  const parts = usePartsBy('settings');
  const hasKeys = useHasKeys(plugin.id);
  const name = inLanguage(plugin.title, language) ?? plugin.id;
  const title = t('pluginSettings.title').replace('{name}', name);
  const own = sourcesOf(plugin).flatMap((id) => { const Part = parts.get(id); return Part ? [{ id, Part }] : []; });
  return (
    <LargeDialog labelledBy="plugin-settings-title" label={title} closeLabel={t('settings.done')} onClose={onClose}>
      <LargeDialogPage pageKey={`plugin:${plugin.id}`} titleId="plugin-settings-title" title={title}>
        <SettingsPage>
          {own.map(({ id, Part }) => <Part key={id} />)}
          {hasKeys ? <PluginKeys plugin={plugin.id} onScheme={onScheme} /> : null}
        </SettingsPage>
      </LargeDialogPage>
    </LargeDialog>
  );
}

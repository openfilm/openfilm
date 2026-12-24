/**
 * A plugin's own settings, in a window of their own, opened from its button at the top bar's right (or by the plugin,
 * openfilm/studio `openPluginSettings`): what it gives Settings (studio/parts `settings`), what each library it builds
 * on gives for it (the film's playback, on Cut's), then its keys (its manifest's `shortcuts`). Nothing of OpenFilm's
 * own Settings is here, and none of this is there: the foot of its side goes to them, for a person who came here
 * looking for storage, agents or models.
 */
import React from 'react';
import { ChevronRight, Keyboard, Settings2, SquareTerminal } from 'lucide-react';
import { phrasesUnder, useLanguage, useT } from '@/i18n';
import { useKeyTable } from '@/lib/keymap-store';
import { openSettings } from '@/studio';
import type { Plugin } from '@/lib/plugins';
import { usePartsBy } from '@/studio/parts';
import { LargeDialog, LargeDialogGroup, LargeDialogPage, LargeDialogPlace, LargeDialogSearch } from '../LargeDialog';
import { inLanguage } from '../PluginWords';
import { PluginKeys, useHasKeys } from './PluginKeys';
import { SettingsPage } from './ui';

/** The plugins its settings come from: the plugin itself, and the libraries it builds on. */
const sourcesOf = (plugin: Plugin) => [plugin.id, ...(plugin.requires ?? [])];

/** Whether a plugin has settings of its own: something it (or a library it builds on) gives Settings, or keys. */
export function useHasSettings(plugin: Plugin | null | undefined): boolean {
  const parts = usePartsBy('settings');
  const devParts = usePartsBy('settings.developer');
  const table = useKeyTable();
  if (!plugin) return false;
  return sourcesOf(plugin).some((id) => parts.has(id) || devParts.has(id)) || table.actions.some((a) => a.owner === plugin.id) || table.fixed.some((f) => f.owner === plugin.id);
}

/** The window. */
export function PluginSettingsDialog({ plugin, onClose }: { plugin: Plugin; onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  const parts = usePartsBy('settings');
  const devParts = usePartsBy('settings.developer');
  const hasKeys = useHasKeys(plugin.id);
  const name = inLanguage(plugin.title, language) ?? plugin.id;
  const title = t('pluginSettings.title').replace('{name}', name);
  const own = sourcesOf(plugin).flatMap((id) => { const Part = parts.get(id); return Part ? [{ id, Part }] : []; });
  const developer = sourcesOf(plugin).flatMap((id) => { const Part = devParts.get(id); return Part ? [{ id, Part }] : []; });
  const sections = ([
    { id: 'general', group: 'settings', available: own.length > 0, label: 'settings.sections.general', icon: Settings2,
      phrases: own.flatMap(({ Part }) => Part.searchPhrases ?? []) },
    { id: 'keys', group: 'settings', available: hasKeys, label: 'pluginSettings.keys', icon: Keyboard, phrases: ['settings.shortcuts'] },
    { id: 'developer', group: 'help', available: developer.length > 0, label: 'settings.sections.developer', icon: SquareTerminal,
      phrases: developer.flatMap(({ Part }) => Part.searchPhrases ?? []) },
  ] as const).filter(({ available }) => available);
  const [section, setSection] = React.useState<(typeof sections)[number]['id']>('general');
  const [query, setQuery] = React.useState('');
  const search = React.useRef<HTMLInputElement>(null);
  const needle = query.trim().toLowerCase();
  const found = sections.filter(({ label, phrases }) => !needle || [label, ...phrases]
    .some((path) => phrasesUnder(path, language).some((word) => word.toLowerCase().includes(needle))));
  const active = found.find(({ id }) => id === section) ?? found[0];
  const sidebar = sections.length > 1;
  return (
    <LargeDialog label={title} closeLabel={t('settings.done')} onClose={onClose} focusFirst={search} side={sidebar ? (
      <>
        <LargeDialogSearch ref={search} value={query} onChange={setQuery} placeholder={t('settings.search')} />
        {(['settings', 'help'] as const).map((group) => {
          const places = found.filter((item) => item.group === group);
          if (!places.length) return null;
          return (
            <LargeDialogGroup key={group} title={t(group === 'help' ? 'settings.groups.help' : 'settings.title')}>
              {places.map(({ id, label, icon: Icon }) => (
                <LargeDialogPlace key={id} active={active?.id === id} icon={<Icon size={18} strokeWidth={1.75} aria-hidden />} onClick={() => setSection(id)}>
                  {t(label)}
                </LargeDialogPlace>
              ))}
            </LargeDialogGroup>
          );
        })}
        {found.length === 0 ? <p role="status" className="px-2.5 pt-4 text-[14px] text-[var(--text-faint)]">{t('settings.noResults')}</p> : null}
        <div className="mt-auto px-2.5 pt-6 text-[13px] text-[var(--text-faint)]">
          <button type="button" data-openfilm-settings="" onClick={() => { onClose(); openSettings('account'); }}
            className="inline-flex items-center gap-0.5 rounded-[4px] transition hover:text-[var(--text)]">
            {t('pluginSettings.openfilm')}<ChevronRight size={14} aria-hidden />
          </button>
        </div>
      </>
    ) : undefined}>
      <LargeDialogPage pageKey={`${plugin.id}:${active?.id}`} title={sidebar ? active && t(active.label) : title}>
        <SettingsPage>
          {active?.id === 'general' && own.map(({ id, Part }) => <Part key={id} />)}
          {active?.id === 'keys' && <PluginKeys plugin={plugin.id} titled={!sidebar} />}
          {active?.id === 'developer' && developer.map(({ id, Part }) => <Part key={id} />)}
        </SettingsPage>
      </LargeDialogPage>
    </LargeDialog>
  );
}

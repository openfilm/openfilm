/**
 * The film's groups of Settings (the editor's place `settings`, studio/parts, on the page of each plugin that plays a
 * film): whether pages draw at the viewer's size and stretches that play late are rendered to play smoothly; and, for
 * a developer, the preview's stats over the picture (lib/preview-prefs).
 */
import { ProxySettingsRows, SettingsGroup, SettingsItem, SettingsSwitch } from 'openfilm/studio/ui';
import { useT } from 'openfilm/studio/base';
import { usePreviewPrefs, writePreviewPref } from '../lib/preview-prefs.ts';

export function PlaybackRows() {
  const t = useT();
  const { fitPages, renders } = usePreviewPrefs();
  return (
    <>
      <SettingsItem
        title={t('plugin.film.settings.advanced.fitPages')}
        description={t('plugin.film.settings.advanced.fitPagesHint')}
        control={<SettingsSwitch checked={fitPages} onChange={(on) => writePreviewPref('fitPages', on)} label={t('plugin.film.settings.advanced.fitPages')} />}
      />
      <SettingsItem
        title={t('plugin.film.settings.advanced.renders')}
        description={t('plugin.film.settings.advanced.rendersHint')}
        control={<SettingsSwitch checked={renders} onChange={(on) => writePreviewPref('renders', on)} label={t('plugin.film.settings.advanced.renders')} />}
      />
    </>
  );
}

export function PlaybackStatsRows() {
  const t = useT();
  const { stats } = usePreviewPrefs();
  return (
    <SettingsItem
      title={t('plugin.film.settings.developer.playbackStats')}
      description={t('plugin.film.settings.developer.playbackStatsHint')}
      control={<SettingsSwitch checked={stats} onChange={(on) => writePreviewPref('stats', on)} label={t('plugin.film.settings.developer.playbackStats')} />}
    />
  );
}

/**
 * The film's own groups of Settings (studio/parts `settings`), on the page of each plugin that plays a film (Cut's):
 * how the preview plays, and its stats for whoever looks into it.
 */
export function FilmSettings() {
  const t = useT();
  return (
    <>
      <SettingsGroup title={t('plugin.film.settings.playbackGroup')}>
        {/* heavy footage played from a lighter copy: Studio's service, its switch here, not in OpenFilm's Settings */}
        <ProxySettingsRows />
        <PlaybackRows />
      </SettingsGroup>
      <SettingsGroup title={t('plugin.film.settings.developerGroup')}>
        <PlaybackStatsRows />
      </SettingsGroup>
    </>
  );
}

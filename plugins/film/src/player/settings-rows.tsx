/**
 * The player's rows of Settings (the editor's places `settings.playback` and `settings.developer`, studio/parts):
 * whether pages draw at the viewer's size and stretches that play late are rendered to play smoothly; and, for a
 * developer, the preview's stats over the picture (lib/preview-prefs).
 */
import { SettingsItem, SettingsSwitch } from 'openfilm/studio/ui';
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

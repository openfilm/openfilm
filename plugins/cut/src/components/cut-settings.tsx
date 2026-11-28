/**
 * Cut's own settings (studio/parts `settings`, in the window of its settings button at the top bar's right): how the
 * mouse wheel scrolls the timeline sideways. Its keys follow them there, from its manifest.
 */
import { MAC } from 'openfilm/studio';
import { useT } from 'openfilm/studio/react';
import { SettingsGroup, SettingsItem, SettingsSelect } from 'openfilm/studio/ui';
import { useWheelSideways, writeWheelSideways, type WheelSideways } from '../lib/timeline-prefs';

export function CutSettings() {
  const t = useT();
  const wheel = useWheelSideways();
  const label = t('plugin.cut.settings.wheelSideways');
  return (
    <SettingsGroup title={t('plugin.cut.settings.timelineGroup')}>
      <SettingsItem
        title={label}
        control={(
          <SettingsSelect<WheelSideways>
            label={label}
            value={wheel}
            options={[
              { value: 'shift', label: t('plugin.cut.settings.wheelWithKey').replace('{key}', 'Shift') },
              { value: 'alt', label: t('plugin.cut.settings.wheelWithKey').replace('{key}', MAC ? 'Option (⌥)' : 'Alt') },
            ]}
            onChange={writeWheelSideways}
            width={220}
          />
        )}
      />
    </SettingsGroup>
  );
}

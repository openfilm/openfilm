import { useColumnText } from '@/i18n/library-columns';
import { SettingsSwitch } from '../settings/ui';

/** Match the switches for skills provided by a connected agent. */
export function SkillSwitch({ id, name, on, change, busy }: {
  id: string; name: string; on: boolean; change: (on: boolean) => void; busy?: boolean;
}) {
  const words = useColumnText();
  return <span className="inline-flex items-center" data-turn={id}>
    <SettingsSwitch label={`${words(on ? 'disable' : 'enable')} ${name}`} checked={on} disabled={!!busy} onChange={change} />
  </span>;
}

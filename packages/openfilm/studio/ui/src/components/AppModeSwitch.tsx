/** The sidebar's mode switch (lib/app-mode). Chat and Studio keep their names in every language. */
import * as React from 'react';
import { Clapperboard, MessageCircle } from 'lucide-react';
import { useT } from '@/i18n';
import { setAppMode, useAppMode, type AppMode } from '@/lib/app-mode';
import { Tooltip } from './Tooltip';
import styles from './AppModeSwitch.module.css';

const MODES: ReadonlyArray<{ mode: AppMode; name: string; note: string; icon: React.ReactNode }> = [
  { mode: 'chat', name: 'Chat', note: 'appMode.chatNote', icon: <MessageCircle size={14} strokeWidth={1.9} aria-hidden /> },
  { mode: 'studio', name: 'Studio', note: 'appMode.studioNote', icon: <Clapperboard size={14} strokeWidth={1.9} aria-hidden /> },
];

export function AppModeSwitch() {
  const t = useT();
  const { mode, both } = useAppMode();
  const group = React.useRef<HTMLDivElement>(null);
  if (!both) return null;
  const go = (next: AppMode) => {
    setAppMode(next);
    group.current?.querySelector<HTMLElement>(`[data-app-mode-option="${next}"]`)?.focus({ preventScroll: true });
  };
  return (
    <div ref={group} role="radiogroup" aria-label={t('appMode.label')} className={styles.switch} data-app-mode={mode}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        go(event.key === 'ArrowLeft' ? 'chat' : 'studio');
      }}>
      {MODES.map(each => (
        <Tooltip key={each.mode} label={t(each.note)} side="bottom">
          <button type="button" role="radio" aria-checked={mode === each.mode} tabIndex={mode === each.mode ? 0 : -1} className={styles.option}
            data-app-mode-option={each.mode} onClick={() => go(each.mode)}>{each.icon}{each.name}</button>
        </Tooltip>
      ))}
    </div>
  );
}

/**
 * The notify menu: "call you when it is your turn" — one switch per event that calls the person
 * (stuck, run finished, a task waiting for review, a proposal arrived), opened at `panels.notify`'s `{ x, y }`
 * position, as a popover. The switches are the in-app notice's own (Notice.tsx reads them); until Settings grows the
 * rows for them they persist in `localStorage['openfilm.plan.notify']`. The head row opens Settings, where the
 * system's own notifications live (Studio's `notifications` host field, shown under General), and the desktop-only
 * rows at the foot mirror that master switch: system notifications are the desktop's turn-notices
 * (apps/desktop/src/turn-notices.mjs), only sent while OpenFilm
 * is not in front, so they are asked for here to switch on.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Bell, Check, ChevronRight, Eye, Inbox, Monitor, TriangleAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { appHost, openSettings } from 'openfilm/studio';
import { SettingsSwitch } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { readNotifyPrefs, writeNotifyPrefs, type NotifyPrefs } from './Notice';

export function NotifyMenu() {
    const t = useWords();
  const at = usePlanStore((s) => s.panels.notify);
  const [prefs, setPrefs] = React.useState<NotifyPrefs>(() => readNotifyPrefs());
  const host = appHost?.notifications ?? null;
  const [systemOn, setSystemOn] = React.useState<boolean | null>(null);
  const box = React.useRef<HTMLDivElement>(null);

  /* fresh from where they are kept each time it opens */
  React.useEffect(() => {
    if (at) setPrefs(readNotifyPrefs());
  }, [at]);

  /* the system notifications' master switch, when the app has one (a browser page has none) */
  React.useEffect(() => {
    if (!at || !host) return undefined;
    let live = true;
    void host.get().then((on) => {
      if (live) setSystemOn(on);
    }, () => {});
    const stop = host.onChange((on) => setSystemOn(on));
    return () => {
      live = false;
      stop();
    };
  }, [at, host]);

  /* away or Esc closes it, as a popover's */
  React.useEffect(() => {
    if (!at) return undefined;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) planStore.close('notify');
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[data-popover-panel]')) return;
      e.stopPropagation();
      planStore.close('notify');
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [at]);

  if (!at) return null;

  /* at the point it was opened at, kept on the page */
  const left = Math.max(8, Math.min(at.x, window.innerWidth - 292));
  const top = Math.max(8, Math.min(at.y, Math.max(8, window.innerHeight - 330)));

  const flip = (patch: Partial<NotifyPrefs>) => setPrefs(writeNotifyPrefs(patch));

  const row = (key: keyof NotifyPrefs, icon: LucideIcon, label: string) => {
    const Icon = icon;
    return (
      <div key={key} role="button" tabIndex={0} onClick={() => flip({ [key]: !prefs[key] } as Partial<NotifyPrefs>)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            flip({ [key]: !prefs[key] } as Partial<NotifyPrefs>);
          }
        }}
        className="of-menu-item cursor-pointer">
        <span className="of-menu-icon text-[var(--menu-muted)]"><Icon size={15} /></span>
        <span className="min-w-0 flex-1">{label}</span>
        <span onClick={(e) => e.stopPropagation()}>
          <SettingsSwitch checked={prefs[key]} label={label} onChange={(next) => flip({ [key]: next } as Partial<NotifyPrefs>)} />
        </span>
      </div>
    );
  };

  return createPortal(
    <div ref={box} role="dialog" aria-label={t('notify.title')} className="of-menu fixed z-[60] w-[280px]"
      style={{ left, top }}>
      <button type="button" onClick={() => {
        planStore.close('notify');
        openSettings('general');
      }}
        className="of-menu-item cursor-pointer text-[var(--menu-muted)]">
        <span className="min-w-0 flex-1 truncate">{t('notify.title')}</span>
        <span className="of-menu-hint">{t('notify.settingsPath')}</span>
        <ChevronRight size={16} />
      </button>
      <div aria-hidden className="of-menu-sep" />
      {row('stuck', TriangleAlert, t('notify.stuck'))}
      {row('allDone', Check, t('notify.allDone'))}
      {row('review', Eye, t('notify.review'))}
      {row('proposal', Inbox, t('notify.proposal'))}
      {host ? (
        <>
          <div aria-hidden className="of-menu-sep" />
          <div role="button" tabIndex={0}
            onClick={() => {
              if (systemOn === null) return;
              setSystemOn(!systemOn);
              void host.set(!systemOn);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              if (systemOn === null) return;
              setSystemOn(!systemOn);
              void host.set(!systemOn);
            }}
            className="of-menu-item cursor-pointer">
            <span className="of-menu-icon text-[var(--menu-muted)]"><Monitor size={15} /></span>
            <span className="min-w-0 flex-1">{t('notify.systemOnly')}</span>
            <span onClick={(e) => e.stopPropagation()}>
              <SettingsSwitch checked={systemOn ?? false} disabled={systemOn === null} label={t('notify.systemOnly')}
                onChange={(next) => {
                  setSystemOn(next);
                  void host.set(next);
                }} />
            </span>
          </div>
          <div className="flex items-start gap-2 px-[10px] pb-1.5 pt-1.5 text-[11.5px] leading-[1.5] text-[var(--menu-muted)]">
            <Bell size={13} className="mt-0.5 shrink-0" />
            <span>{t('notify.systemHint')}</span>
          </div>
        </>
      ) : null}
    </div>,
    document.body,
  );
}

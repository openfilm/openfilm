import React from 'react';
import { Monitor, Pause, Play } from 'lucide-react';
import { useT } from '@/i18n';
import { desktopBridge, type AppTarget } from '@/lib/desktop-bridge';
import { CardButton } from './ComposerCard';

/** The applications an agent operates, over the composer: nothing is asked first, and the person pauses one or takes it back here. */
export function AppControls({ sessionId }: { sessionId: string }) {
  const t = useT();
  const [targets, setTargets] = React.useState<AppTarget[]>([]);
  const [failed, setFailed] = React.useState(false);
  const host = desktopBridge()?.localAgents;
  React.useEffect(() => {
    if (!host?.targets) return;
    let version = 0;
    const refresh = () => {
      const current = ++version;
      void host.targets!().then(rows => {
        if (version === current) { setTargets(rows); setFailed(false); }
      }, () => { if (version === current) setFailed(true); });
    };
    const off = host.onTargetsChanged?.(refresh);
    refresh();
    return () => { version++; off?.(); };
  }, [host]);
  const control = async (handle: string, action: 'pause' | 'resume' | 'revoke') => {
    if (!await host?.controlTarget?.(handle, action).catch(() => false)) setFailed(true);
  };
  // Keep takeover available if the person switches chats while an app is being operated.
  const visible = targets.filter(row => row.conversation === sessionId || row.active || row.paused);
  if (!visible.length && !failed) return null;
  return (
    <div className="max-h-32 overflow-y-auto rounded-[12px] border border-[var(--border)] bg-[var(--bg-raised)] px-2.5 py-1 text-[12px] text-[var(--text-muted)]">
      {visible.map(row => (
        <div key={row.handle} className="flex items-center gap-2 py-0.5">
          <Monitor size={14} aria-hidden className={row.active ? 'shrink-0 text-[var(--primary)]' : 'shrink-0'} />
          <span className="min-w-0 truncate font-medium text-[var(--text)]" title={row.path || row.identity}><bdi>{row.target}</bdi></span>
          <span className="mr-auto truncate" role="status">
            {row.paused ? t('access.paused') : row.active ? t('access.active') : t('access.allowed')}
            {row.conversation !== sessionId ? ' · ' + t('access.other') : null}
          </span>
          {row.session ? (
            <CardButton weight="quiet" className="shrink-0 gap-1" onClick={() => void control(row.handle, row.paused ? 'resume' : 'pause')}>
              {row.paused ? <Play size={12} /> : <Pause size={12} />}
              {row.paused ? t('access.resume') : t('access.pause')}
            </CardButton>
          ) : null}
          <CardButton weight="quiet" className="shrink-0" onClick={() => void control(row.handle, 'revoke')}>{t('access.revoke')}</CardButton>
        </div>
      ))}
      {failed ? <div role="alert" className="text-[var(--err)]">{t('access.failed')}</div> : null}
    </div>
  );
}

import React from 'react';
import { Monitor, Pause, Play, ShieldAlert } from 'lucide-react';
import { useT } from '@/i18n';
import { desktopBridge, type AccessChoice, type AccessRequest, type AppTarget } from '@/lib/desktop-bridge';
import { answerLocalAgentAccess } from '@/lib/local-agent-run';
import { CardActions, CardButton, ComposerCard } from './ComposerCard';

export function AccessCard({ turnId, request }: { turnId: string; request: AccessRequest }) {
  const t = useT();
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const answer = async (choice: AccessChoice) => {
    setPending(true);
    if (!await answerLocalAgentAccess(turnId, request.requestId, choice).catch(() => false)) {
      setFailed(true);
      setPending(false);
    }
  };
  const app = request.scope === 'application';
  return (
    <ComposerCard role="alertdialog" icon={app ? <Monitor size={15} /> : <ShieldAlert size={15} />}
      title={app ? t('access.title').replace('{app}', () => request.target) : t('access.outside')}
      body={app ? (
        <>
          {request.tool ? <div className="break-all"><bdi>{request.title}</bdi> · <code>{request.tool}</code></div> : null}
          <div className="break-all font-mono text-[11px]">
            <bdi>{request.identity}</bdi>
            {request.path && request.path !== request.identity ? <div><bdi>{request.path}</bdi></div> : null}
          </div>
          <div className="mt-1">{t('access.notice')}</div>
        </>
      ) : (
        <>
          <div>{t('access.warning')}</div>
          {request.reason ? <div className="break-words">{request.reason}</div> : null}
          <pre dir="ltr" className="mt-2 whitespace-pre-wrap break-all rounded-md bg-[var(--bg-hover)] p-2 text-[12px] text-[var(--text)]">{request.command}</pre>
        </>
      )}>
      {failed ? <div role="alert" className="mt-1 text-xs text-[var(--err)]">{t('access.failed')}</div> : null}
      <CardActions className="flex-wrap">
        <CardButton disabled={pending} weight="quiet" onClick={() => void answer(null)}>{t('access.deny')}</CardButton>
        <CardButton disabled={pending} onClick={() => void answer('once')}>{app ? t('access.once') : t('access.run')}</CardButton>
        {app ? <CardButton disabled={pending} weight="primary" onClick={() => void answer('session')}>{t('access.session')}</CardButton> : null}
      </CardActions>
    </ComposerCard>
  );
}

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

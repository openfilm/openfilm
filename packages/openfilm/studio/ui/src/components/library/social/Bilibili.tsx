import * as React from 'react';
import { PanelTopOpen } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { socialWords } from '@/i18n/social';
import { studioHost, type BilibiliResult } from '@/lib/host';
import { useOwner } from './store';
import type { Draft } from './model';
import styles from './Social.module.css';

export function BilibiliLogin({ accountId, onRemove }: { accountId: string; onRemove?: () => void }) {
  const s = socialWords(useLanguage());
  const owner = useOwner();
  const [message, setMessage] = React.useState('');
  const [confirm, setConfirm] = React.useState<'clear' | 'remove'>();
  const [working, setWorking] = React.useState(false);
  async function run(op: 'login' | 'clear') {
    setWorking(true);
    setMessage('');
    const result = await studioHost!.social!.bilibili({ op, owner, accountId }).catch(() => null);
    setWorking(false);
    setConfirm(undefined);
    if (result?.status === 'cleared') {
      setMessage(s('cleared'));
      if (confirm === 'remove') onRemove?.();
    } else if (result?.status !== 'opened') setMessage(s(result?.status === 'busy' ? 'siteBusy' : 'failedOpen'));
  }
  return <>
    {message && <small role="status">{message}</small>}
    {confirm ? <>
      <small>{s('clearPrompt')}</small>
      <button className={styles.button} disabled={working} onClick={() => setConfirm(undefined)}>{s('cancel')}</button>
      <button className={styles.button} disabled={working} onClick={() => void run('clear')}>{s(confirm === 'remove' ? 'remove' : 'clearLogin')}</button>
    </> : <>
      {onRemove && <button className={styles.button} disabled={working} onClick={() => setConfirm('remove')}>{s('remove')}</button>}
      <button className={styles.button} disabled={working} onClick={() => setConfirm('clear')}>{s('clearLogin')}</button>
      <button className={styles.button} disabled={working} data-social-bili-login="" onClick={() => void run('login')}>{s('internal')}</button>
    </>}
  </>;
}

export function useBilibili(draft: Draft, accountId: string, refresh: () => Promise<void>) {
  const s = socialWords(useLanguage());
  const owner = useOwner();
  const api = studioHost!.social!;
  const [result, setResult] = React.useState<BilibiliResult>();
  const [waiting, setWaiting] = React.useState(false);
  const active = React.useRef('');
  const stop = React.useCallback(() => {
    if (active.current) void api.bilibili({ op: 'stop', owner, accountId, requestId: active.current }).catch(() => {});
  }, [api, owner, accountId]);
  React.useEffect(() => stop, [stop]);
  const prepare = async () => {
    if (active.current) return;
    setResult(undefined);
    setWaiting(true);
    const requestId = active.current = crypto.randomUUID();
    try {
      const response = await api.bilibili({ op: 'prepare', owner, accountId, requestId, draftId: draft.id, revision: draft.revision });
      setResult(response);
    } catch {
      setResult({ status: 'unavailable' });
    } finally {
      active.current = '';
      await refresh();
      setWaiting(false);
    }
  };
  const focus = async () => {
    const response = await api.bilibili(active.current
      ? { op: 'focus', owner, accountId }
      : { op: 'review', owner, accountId, draftId: draft.id }).catch(() => null);
    if (response?.status !== 'opened') setResult({ status: response?.status === 'busy' ? 'busy' : 'closed' });
  };
  const resume = <button type="button" className={styles.button} onClick={focus}><PanelTopOpen size={14} />{s('resumeSite')}</button>;
  const target = draft.targets.find(t => t.account.id === accountId);
  const saved = target?.status === 'checking' ? target.handoff : undefined;
  const status = result && result.status !== 'cancelled' ? result.status : saved?.status;
  const message = status === 'busy' ? s('siteBusy') : status === 'changed' ? s('siteChanged') :
    status === 'checking' ? s('checkUpload') : status === 'closed' ? s('siteClosed') : status === 'unavailable' ? s('failedOpen') : '';
  const fields = result?.status === 'partial' ? result.fields : saved?.fields;
  const needs = status === 'partial' ? (['video', 'title', 'body', 'tags', 'cover'] as const)
    .filter(key => !['matched', 'skip'].includes(fields?.[key] ?? '')).map(key => s(key)) : [];
  return {
    waiting, prepare, resume, reset: () => setResult(undefined),
    notice: message ? <p role="alert" className={styles.warning}>{message}</p> :
      status === 'prepared' || status === 'partial' ?
        <p role="status" className={status === 'partial' ? styles.warning : undefined}
          data-social-bili-result={status}>{[s(status), ...needs].join(' · ')}</p> : null,
    actions: <>{resume}<button className={styles.button} type="button" onClick={stop}>{s('cancel')}</button></>,
  };
}

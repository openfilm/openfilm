/** One action above the account once an update is ready. Explain a refusal only if restarting was blocked. */
import { useT } from '@/i18n';
import { useHostUpdate } from '@/lib/host';
import styles from './UpdateNotice.module.css';

const WAITING = { 'agent-busy': 'update.agentBusy', exporting: 'update.exporting', 'install-failed': 'update.installFailed' } as const;

export function UpdateNotice() {
  const t = useT();
  const host = useHostUpdate();
  if (!host) return null;
  const { update, restart } = host;
  const manual = update.manual && update.status === 'available';
  return (
    <div className={styles.notice} data-update-notice={update.status}>
      {update.status === 'installing' ? <span role="status">{t('update.installing')}</span> : (
        <button type="button" className={styles.restart} data-update-restart onClick={() => void restart()}
          title={manual ? t('update.cardNoteDownload') : undefined}>
          {t(manual ? 'update.download' : 'update.restart')}
        </button>
      )}
      {update.waiting && <small role="status">{t(WAITING[update.waiting]).replace('{version}', update.version)}</small>}
    </div>
  );
}

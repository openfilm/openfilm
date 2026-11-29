/**
 * Publishing asked for by someone not yet signed in to OpenFilm (Publish ▾ a kind, a library file's or a project's
 * 分享到社区): a page of its own in the Community window, not a step inside a window over 作品管理. It says what they
 * are about to publish and why it takes an account (what they publish lives on their Community page, with its versions,
 * likes and comments), and has one button: sign in, in their browser. Back here, their Community page is made for them
 * (PluginsPane useOwnProfile) and what they asked for carries on by itself.
 */
import { ArrowLeft, BookOpen, Loader2, type LucideIcon } from 'lucide-react';
import { useT } from '@/i18n';
import { useProviders } from '@/lib/providers';
import { showPluginsLine } from '@/lib/plugins-window';
import styles from './PublishStart.module.css';

export interface PublishStartProps {
  /** what is being published: its mark and its name (影片, 插件, 素材 › 贴纸…) */
  kind: { icon: LucideIcon; name: string };
  /** signed in already (their Community page is being made, or being read) */
  signedIn: boolean;
  /** their Community page being read or made */
  waiting: boolean;
  /** the Community could not be reached ('offline') or has none ('unavailable') */
  failed: 'offline' | 'unavailable' | null;
  onRetry: () => void;
  /** not now: what was asked is let go */
  onBack: () => void;
}

export function PublishStart({ kind, signedIn, waiting, failed, onRetry, onBack }: PublishStartProps) {
  const t = useT();
  const providers = useProviders();
  const signing = providers.state?.signingIn?.provider === 'openfilm';
  const error = providers.state?.signingIn?.errorFor === 'openfilm' ? providers.state.signingIn.error : null;
  const Icon = kind.icon;
  return (
    <div className={styles.page} data-community-scroll="" data-publish-start={signedIn ? 'waiting' : 'signed-out'}>
      <div className={styles.column}>
        <span className={styles.kind}><Icon size={15} aria-hidden />{kind.name}</span>
        <span className={styles.mark} aria-hidden><Icon size={30} strokeWidth={1.6} /></span>
        <h1>{t('publishStart.title')}</h1>
        <p className={styles.note}>{t('publishStart.note')}</p>

        {failed ? (
          <div className={styles.actions}>
            <p className={styles.said} role="alert">{t(failed === 'unavailable' ? 'communityHome.profileUnavailable' : 'communityHome.profileOffline')}</p>
            {failed === 'offline' ? <button type="button" className={styles.primary} onClick={onRetry}>{t('communityHome.profileRetry')}</button> : null}
          </div>
        ) : signedIn || waiting ? (
          <p className={styles.waiting} role="status"><Loader2 size={16} className={styles.spin} aria-hidden />{t(signedIn ? 'publishStart.making' : 'publishStart.reading')}</p>
        ) : (
          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={signing} onClick={() => void providers.signIn('openfilm')} data-publish-sign-in="">
              {signing ? <><Loader2 size={16} className={styles.spin} aria-hidden />{t('publishStart.signing')}</> : t('publishStart.signIn')}
            </button>
            {signing ? <button type="button" className={styles.quiet} onClick={() => void providers.cancelSignIn('openfilm')}>{t('publishStart.cancel')}</button>
              : <p className={styles.small}>{t('publishStart.new')}</p>}
            {error ? <p className={styles.said} role="alert">{error}</p> : null}
          </div>
        )}

        <div className={styles.foot}>
          <button type="button" onClick={onBack}><ArrowLeft size={14} aria-hidden />{t('publishStart.back')}</button>
          <button type="button" onClick={() => showPluginsLine('studio', 'guide')}><BookOpen size={14} aria-hidden />{t('publishStart.guide')}</button>
        </div>
      </div>
    </div>
  );
}

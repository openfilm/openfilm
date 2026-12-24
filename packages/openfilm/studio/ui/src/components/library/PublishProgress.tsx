/**
 * How far a share is, where the person looks when they press Publish (River, 2026-12-03: "点击发布等半天也不知道在干嘛";
 * the one line of it had been small grey words at the bar's far left). The bar's Publish button fills as its step goes
 * and says the step and how far ("上传中 71%"); pressed again it opens the settings, where a card at the top lists the
 * steps (made ready, a film cut for streaming; its files sent, how much, how fast, how long is left; the Community
 * taking it), each ticked when done, and says the page may be left. Failed, the card says where and why and goes on
 * from there (what the service has is not sent again). On its way it can be cancelled, until the Community is being
 * handed it (River, 2026-12-06: "也可以中途取消"). The four publish pages use both: films, plugins and skills, packs,
 * posts.
 */
import * as React from 'react';
import { Check, Circle, Loader2, RotateCcw, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { sizeOf } from '@/lib/film-pages';
import { SHARE_STEPS, stepOf, stepShare, useShareSpeed, type ShareStep } from '@/lib/share-progress';
import type { ShareJob } from '@/lib/community-share';
import styles from './PublishProgress.module.css';

/** What a publish page's share is (CommunityShare useSharing): `cancel` stops it while it is `stoppable`. */
export interface Sharing { job: ShareJob | null; busy: boolean; failed: boolean; error: string | null; cancel?: () => void; stoppable?: boolean }

/** How long is left, in words: seconds under a minute, else minutes. */
export function leftIn(t: (key: string) => string, seconds: number): string {
  return seconds < 5 ? t('publishProgress.leftSoon')
    : seconds < 60 ? t('publishProgress.leftSeconds').replace('{n}', String(Math.max(5, Math.round(seconds / 5) * 5)))
      : t('publishProgress.leftMinutes').replace('{n}', String(Math.round(seconds / 60)));
}

/** The step it is on, in a few words and how far, for the button and the sidebar's card. */
export function shortState(t: (key: string) => string, job: ShareJob | null): string {
  const step = job ? stepOf(job) : 'prepare';
  const share = job ? stepShare(job) : null;
  const n = share === null ? null : String(Math.floor(share * 100));
  if (step === 'upload') return t('publishProgress.goUpload').replace('{n}', n ?? '0');
  if (step === 'hand') return t('publishProgress.goHand');
  if (job?.doing === 'rendering') return t('publishProgress.goRender').replace('{n}', n ?? '0');
  return n === null ? t('publishProgress.goPrepareSome') : t('publishProgress.goPrepare').replace('{n}', n);
}

/** The bar's Publish button: on its way, it fills as its step goes and says how far. */
export function PublishGo({ sharing, className, onClick, disabled = false, data, label }: {
  sharing: Sharing; className: string; onClick: () => void; disabled?: boolean; data: Record<string, string>;
  /** what it says in place of Publish (a film edited: 提交审核) */
  label?: string;
}) {
  const t = useT();
  const { job, busy } = sharing;
  const share = busy && job ? stepShare(job) : null;
  return (
    <button type="button" className={`${className} ${styles.go}`} onClick={onClick} disabled={disabled && !busy} data-progress={busy || undefined}
      data-sweep={busy && share === null ? '' : undefined} aria-live="polite" {...data}>
      {busy ? <i className={styles.fill} style={share === null ? undefined : { width: `${Math.round(share * 100)}%` }} aria-hidden /> : null}
      <span className={styles.goWords}>
        {busy ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <Upload size={15} aria-hidden />}
        {busy ? shortState(t, job) : label ?? t('articleEditor.publish')}
      </span>
    </button>
  );
}

/**
 * The steps of a share on its way, or where it failed, at the top of the publish settings. `film`: its first step cuts
 * its render for streaming. `onAgain`: publish again, from where it broke off.
 */
export function PublishSteps({ sharing, film = false, onAgain }: { sharing: Sharing; film?: boolean; onAgain: () => void }) {
  const t = useT();
  const language = useLanguage();
  const { job, busy, failed } = sharing;
  const speed = useShareSpeed(busy ? job : null);
  if (!busy && !failed) return null;
  const now = job ? stepOf(job) : 'prepare';
  const at = SHARE_STEPS.indexOf(now);
  const size = (bytes: number) => sizeOf(bytes, language);
  const detail = (step: ShareStep): React.ReactNode => {
    if (!job || failed) return null;
    if (step === now && job.reconnecting) return <small role="status">{t('publishProgress.reconnecting')}</small>;
    if (step === 'prepare') {
      if (job.doing === 'rendering') {
        const n = Math.floor((job.rendering ?? 0) * 100);
        return <><Bar share={job.rendering ?? 0} /><small>{t('publishProgress.rendering').replace('{n}', String(n))}{speed.left !== null ? ` · ${leftIn(t, speed.left)}` : ''}</small></>;
      }
      if (job.doing === 'shrinking') {
        const n = Math.floor((job.shrinking ?? 0) * 100);
        return <><Bar share={job.shrinking ?? 0} /><small>{t('publishProgress.shrinking').replace('{n}', String(n))}{speed.left !== null ? ` · ${leftIn(t, speed.left)}` : ''}</small></>;
      }
      if (job.doing === 'encoding') {
        const n = Math.floor((job.encoding ?? 0) * 100);
        return <><Bar share={job.encoding ?? 0} /><small>{t('publishProgress.encoding').replace('{n}', String(n))}{speed.left !== null ? ` · ${leftIn(t, speed.left)}` : ''}</small></>;
      }
      if (job.doing === 'reading' && job.files) return <small>{t('publishProgress.reading').replace('{n}', String(job.read ?? 0)).replace('{total}', String(job.files))}</small>;
      if (job.doing === 'asking') return <small>{t('publishProgress.asking')}</small>;
      if (job.doing === 'checking') return <small>{t('publishProgress.checking')}</small>;
      return null;
    }
    if (step === 'upload') {
      if (!job.total) return <small>{t('publishProgress.nothingToSend')}</small>;
      const parts = [`${size(job.sent)} / ${size(job.total)}`];
      if (speed.rate !== null) parts.push(t('publishProgress.speed').replace('{rate}', size(speed.rate)));
      if (speed.left !== null) parts.push(leftIn(t, speed.left));
      return <><Bar share={job.sent / job.total} /><small>{parts.join(' · ')}</small></>;
    }
    return <><Bar share={null} /><small>{t('publishProgress.handing')}</small></>;
  };
  const percent = (step: ShareStep) => {
    if (!job || failed || step !== now) return null;
    const share = stepShare(job);
    return share === null || (step === 'prepare' && job.doing !== 'encoding' && job.doing !== 'rendering' && job.doing !== 'shrinking') ? null : `${Math.floor(share * 100)}%`;
  };
  return (
    <section className={styles.card} data-publish-steps={failed ? 'failed' : now} aria-live="polite"
      aria-label={t(failed ? 'publishProgress.failedTitle' : 'publishProgress.title')}>
      <header className={styles.head}>
        <b>{t(failed ? 'publishProgress.failedTitle' : 'publishProgress.title')}</b>
        {job?.files && !failed ? <small>{t('publishProgress.files').replace('{n}', String(job.files))}</small> : null}
      </header>
      <ol className={styles.steps}>
        {SHARE_STEPS.map((step, i) => {
          const state = i < at ? 'done' : i > at ? 'later' : failed ? 'failed' : 'now';
          return (
            <li key={step} className={styles.step} data-state={state} data-publish-step={step}>
              <span className={styles.mark} aria-hidden>
                {state === 'done' ? <Check size={14} /> : state === 'now' ? <Loader2 size={14} className={styles.spin} /> : state === 'failed' ? <X size={14} /> : <Circle size={12} />}
              </span>
              <div className={styles.what}>
                <span className={styles.name}>{t(`publishProgress.step_${step}${step === 'prepare' && film ? 'Film' : ''}`)}{percent(step) ? <em>{percent(step)}</em> : null}</span>
                {state === 'now' ? detail(step) : null}
                {state === 'failed' && sharing.error ? <small role="alert" className={styles.why}>{sharing.error}</small> : null}
              </div>
            </li>
          );
        })}
      </ol>
      {failed ? (
        <div className={styles.foot}>
          <button type="button" className={styles.again} onClick={onAgain} data-publish-again=""><RotateCcw size={14} aria-hidden />{t('publishProgress.again')}</button>
          <small>{t('publishProgress.againNote')}</small>
        </div>
      ) : (
        <div className={styles.foot}>
          <small>{t('publishProgress.leave')}</small>
          {sharing.cancel && sharing.stoppable ? <CancelShare onCancel={sharing.cancel} /> : null}
        </div>
      )}
    </section>
  );
}

/**
 * Cancel, asked once more before it is done (what was sent and made so far is not kept for it): the button, then "取消这次
 * 发布？" with 取消发布 and 继续. The sidebar's card and the publish pages use it.
 */
export function CancelShare({ onCancel, small = false }: { onCancel: () => void; small?: boolean }) {
  const t = useT();
  const [asking, setAsking] = React.useState(false);
  if (!asking) {
    return (
      <button type="button" className={styles.cancel} data-small={small || undefined} onClick={() => setAsking(true)} data-publish-cancel="">
        <X size={small ? 12 : 13} aria-hidden />{t('publishProgress.cancel')}
      </button>
    );
  }
  return (
    <span className={styles.asking} data-small={small || undefined} role="group" aria-label={t('publishProgress.cancelAsk')}>
      <small>{t('publishProgress.cancelAsk')}</small>
      <button type="button" className={styles.stop} onClick={() => { setAsking(false); onCancel(); }} data-publish-cancel-yes="">{t('publishProgress.cancelYes')}</button>
      <button type="button" className={styles.keep} onClick={() => setAsking(false)}>{t('publishProgress.cancelNo')}</button>
    </span>
  );
}

/** How far a step is: filled to `share` (0 to 1), or sweeping when that cannot be said (null). */
export function Bar({ share }: { share: number | null }) {
  return (
    <span className={styles.bar} data-sweep={share === null ? '' : undefined} role="progressbar" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={share === null ? undefined : Math.round(share * 100)}>
      <i style={share === null ? undefined : { width: `${Math.max(2, Math.round(share * 100))}%` }} />
    </span>
  );
}

/** What of a publish page is held while its share is on its way (made inert and dimmed): changes would not go with it. */
export const lockedWhile = (busy: boolean) => ({ inert: busy, 'data-publish-locked': busy ? '' : undefined });

/** The publish settings under the card, held as lockedWhile holds the page (its rows dimmed, laid out as they were). */
export function LockedRows({ busy, children }: { busy: boolean; children: React.ReactNode }) {
  return <div className={styles.rows} {...lockedWhile(busy)}>{children}</div>;
}

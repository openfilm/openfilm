/**
 * A share on its way, in the desktop sidebar above the account, once its publish page is left (River, 2026-12-03: "点击
 * 发布等半天也不知道在干嘛"): what goes, its step and how far, a bar; a press goes back to its page. Failed, it says why,
 * and a pack reopens its draft for review. Other shares send what the service still lacks (Studio's `community/share/<id>/again`); its × puts it away. On its way,
 * its × cancels it, asked once more (Studio's `community/share/<id>/cancel`; River, 2026-12-06: "所有发布类型都可以后台
 * 异步（也可以中途取消等等操作）"). A publish page is left as soon as its share is on its way: a notice says it goes on
 * here. As one ends done while the window is in front, its card says so for a moment (uploaded; a post listed at once:
 * published) with a little celebration, and goes; how its review stands is the creator studio's to show, read again as
 * it ends (lib/share-progress sawShare; River, 2026-12-11: the upload done and a celebration is enough, its review is
 * seen in the creator studio).
 * One that failed is said in a notice. What its page left to be done once it was done is done (its draft cleared).
 * While any is on its way the computer is kept from sleeping, which would drop its files.
 *
 * Studio is asked how its shares are every second while one is on its way, every few seconds otherwise, and at once
 * when a window says one began or ended (lib/share-progress tellShares); a share a page of this window shows is left to
 * that page.
 */
import * as React from 'react';
import { AlertCircle, Check, RotateCcw, Upload, X } from 'lucide-react';
import { useT } from '@/i18n';
import { shareApi, type ShareJob } from '@/lib/community-share';
import { openPlugins } from '@/lib/plugins-window';
import { keepSharePlace, onShares, sawShare, shareDone, shareDropped, shareEnded, sharePlaces, shareStoppable, stepShare, tellShares, useFollowedShares, useShareSpeed } from '@/lib/share-progress';
import { useFilmSaid, useSaid } from './library/CommunityShare';
import { Bar, leftIn, shortState } from './library/PublishProgress';
import { Toast, useToast } from './Toast';
import styles from './PublishingNotice.module.css';

type Listed = ShareJob & { id: string };
const RUNNING_MS = 1000;
const IDLE_MS = 6000;
const ended = shareEnded;
/* how long a share done stays said in its card (its celebration, then it fades: PublishingNotice.module.css) */
const CHEER_MS = 3200;
/* the bits of confetti from its tick: which way, how far, what colour */
const CONFETTI = [
  { a: 0, d: 19, c: 'var(--accent)' }, { a: 36, d: 15, c: '#f5b942' }, { a: 72, d: 21, c: '#ff6b8a' }, { a: 108, d: 16, c: 'var(--ok)' },
  { a: 144, d: 20, c: '#6aa8ff' }, { a: 180, d: 15, c: '#f5b942' }, { a: 216, d: 21, c: 'var(--accent)' }, { a: 252, d: 16, c: '#ff6b8a' },
  { a: 288, d: 20, c: 'var(--ok)' }, { a: 324, d: 15, c: '#6aa8ff' },
] as const;

export function PublishingNotice() {
  const t = useT();
  const toast = useToast();
  const followed = useFollowedShares();
  const [shares, setShares] = React.useState<Listed[]>([]);
  /* shares that ended done as this window watched: their card says so for a moment, then they are put away */
  const [cheering, setCheering] = React.useState<Listed[]>([]);
  const cheers = React.useRef(new Map<string, number>());
  React.useEffect(() => () => {
    for (const [id, timer] of cheers.current) { window.clearTimeout(timer); void shareApi.putAway(id).catch(() => {}); }
  }, []);
  const running = React.useRef(false);
  const read = React.useCallback(() => {
    void shareApi.jobs().then((all) => { running.current = all.some((j) => !ended(j.state)); setShares(all); }, () => {});
  }, []);
  React.useEffect(() => {
    let live = true;
    let timer: number | undefined;
    const tick = () => {
      if (!live) return;
      if (!document.hidden) read();
      timer = window.setTimeout(tick, running.current ? RUNNING_MS : IDLE_MS);
    };
    tick();
    const off = onShares(read);
    const shown = () => { if (!document.hidden) read(); };
    document.addEventListener('visibilitychange', shown);
    return () => { live = false; window.clearTimeout(timer); off(); document.removeEventListener('visibilitychange', shown); };
  }, [read]);

  /* one seen on its way here that ended, while this window is in front and no page of it shows it: said once; one that
     began since (its page left as it began), said to go on here */
  const seen = React.useRef<Map<string, ShareJob['state']> | null>(null);
  React.useEffect(() => {
    const first = seen.current === null;
    const known = seen.current ??= new Map();
    for (const job of shares) {
      const before = known.get(job.id);
      known.set(job.id, job.state);
      sawShare(job.id, job.state);
      const title = job.title || t('publishProgress.untitled');
      if (job.state === 'done') shareDone(job.id, job.submission);
      if (job.state === 'failed') shareDropped(job.id);
      if (!before && !first && !ended(job.state) && !followed.has(job.id) && !document.hidden) {
        toast.show(t('publishProgress.backgroundToast').replace('{title}', title));
        continue;
      }
      if (!before || ended(before) || !ended(job.state) || followed.has(job.id) || document.hidden) continue;
      if (job.state === 'done') {
        if (cheers.current.has(job.id)) continue;
        setCheering((all) => [...all.filter((j) => j.id !== job.id), job]);
        cheers.current.set(job.id, window.setTimeout(() => {
          cheers.current.delete(job.id);
          setCheering((all) => all.filter((j) => j.id !== job.id));
          void shareApi.putAway(job.id).catch(() => {}).finally(tellShares);
        }, CHEER_MS));
      } else toast.showError(t('publishProgress.failedToast').replace('{title}', title));
    }
  }, [shares]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the computer kept awake while any is on its way (a sleeping one drops its files), let go once none is */
  const going = shares.some((job) => !ended(job.state));
  React.useEffect(() => {
    if (!going || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return undefined;
    let held: WakeLockSentinel | null = null;
    let live = true;
    void navigator.wakeLock.request('screen').then((lock) => { if (live) held = lock; else void lock.release(); }, () => { /* refused: the shares go on */ });
    return () => { live = false; void held?.release().catch(() => {}); };
  }, [going]);

  const shown = shares.filter((job) => job.state !== 'done' && !followed.has(job.id)).slice(0, 3);
  return (
    <>
      {cheering.map((job) => <DoneCard key={job.id} job={job} />)}
      {shown.map((job) => <ShareCard key={job.id} job={job} onChange={read} />)}
      <Toast toast={toast.current} />
    </>
  );
}

function ShareCard({ job, onChange }: { job: Listed; onChange: () => void }) {
  const t = useT();
  const said = useSaid();
  /* a film's problem as its publish page says it (its render out of memory, a clip named as its render…) */
  const filmSaid = useFilmSaid();
  const speed = useShareSpeed(job.state === 'failed' ? null : job);
  const [going, setGoing] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const failed = job.state === 'failed';
  const stoppable = shareStoppable(job);
  const place = sharePlaces()[job.id];
  const title = job.title || t('publishProgress.untitled');
  const back = place ? () => openPlugins({ line: place.line, sub: place.sub ?? null }) : undefined;
  // Files in a pack can change on disk. Reopen the exact draft so the contributor sees what
  // will be uploaded and confirms the license again. Never replay a pack with no known source.
  const review = place?.line.startsWith('pack-publish:') ? back
    : !place && job.kind === 'pack' ? () => openPlugins({ line: 'publish', sub: 'packs' }) : undefined;
  const again = () => {
    setGoing(true);
    void shareApi.again(job.id).then(({ job: next }) => { if (place) keepSharePlace(next, place); tellShares(); }, () => {}).finally(() => { setGoing(false); onChange(); });
  };
  const putAway = () => { void shareApi.putAway(job.id).catch(() => {}).finally(onChange); };
  const cancel = () => { void shareApi.cancel(job.id).then(() => shareDropped(job.id), () => {}).finally(() => { setAsking(false); tellShares(); onChange(); }); };
  const share = failed ? null : stepShare(job);
  const state = failed ? (job.kind === 'film' ? filmSaid(job.code, job.error ?? '', job.item, job.detail) : said(job.code, job.error ?? '')) : `${shortState(t, job)}${speed.left !== null && job.state === 'uploading' ? ` · ${leftIn(t, speed.left)}` : ''}`;
  const head = (
    <>
      <span className={styles.mark} data-failed={failed || undefined}>{failed ? <AlertCircle size={14} aria-hidden /> : <Upload size={14} aria-hidden />}</span>
      <span className={styles.text}>
        <strong>{t(failed ? 'publishProgress.cardFailed' : 'publishProgress.cardRunning')} · {title}</strong>
        <small>{state}</small>
      </span>
    </>
  );
  return (
    <section className={styles.card} data-publishing-card={job.state} aria-label={`${t(failed ? 'publishProgress.cardFailed' : 'publishProgress.cardRunning')} · ${title}`}>
      <div className={styles.row}>
        {back ? <button type="button" className={styles.head} onClick={back} title={t('publishProgress.back')} data-publishing-back="">{head}</button>
          : <div className={styles.head}>{head}</div>}
        {failed ? <button type="button" className={styles.close} onClick={putAway} aria-label={t('publishProgress.putAway')} title={t('publishProgress.putAway')}><X size={13} aria-hidden /></button>
          : stoppable && !asking ? <button type="button" className={styles.close} onClick={() => setAsking(true)} aria-label={t('publishProgress.cancel')} title={t('publishProgress.cancel')} data-publishing-cancel=""><X size={13} aria-hidden /></button> : null}
      </div>
      {failed ? (
        <button type="button" className={styles.again} onClick={review ?? again} disabled={going} data-publishing-again="">
          <RotateCcw size={13} aria-hidden />{t(review ? (back ? 'publishProgress.back' : 'publish.toWorks') : 'publishProgress.again')}
        </button>
      ) : <Bar share={share} />}
      {asking && stoppable ? <AskCancel onCancel={cancel} onKeep={() => setAsking(false)} /> : null}
    </section>
  );
}

/**
 * A share done, said for a moment where its card was: uploaded (a post listed at once: published) over its title, a
 * tick that pops with a few bits of confetti, its bar full; then the card fades.
 */
function DoneCard({ job }: { job: Listed }) {
  const t = useT();
  const title = job.title || t('publishProgress.untitled');
  const words = t(job.submission?.state === 'approved' ? 'publishProgress.cardPublished' : 'publishProgress.cardDone');
  return (
    <section className={styles.card} data-publishing-card="done" role="status" aria-label={`${words} · ${title}`}>
      <div className={styles.row}>
        <div className={styles.head}>
          <span className={styles.mark} data-done="">
            <Check size={14} strokeWidth={2.6} aria-hidden />
            {CONFETTI.map((bit, i) => (
              <i key={i} className={styles.bit} aria-hidden style={{ '--a': `${bit.a}deg`, '--d': `${bit.d}px`, '--c': bit.c, '--w': `${120 + (i % 3) * 40}ms` } as React.CSSProperties} />
            ))}
          </span>
          <span className={styles.text}>
            <strong>{words}</strong>
            <small>{title}</small>
          </span>
        </div>
      </div>
      <Bar share={1} />
    </section>
  );
}

/** Cancelling a share from its card, asked once more: cancel this share, or go on. */
function AskCancel({ onCancel, onKeep }: { onCancel: () => void; onKeep: () => void }) {
  const t = useT();
  return (
    <div className={styles.ask} role="group" aria-label={t('publishProgress.cancelAsk')} data-publishing-ask="">
      <small>{t('publishProgress.cancelAsk')}</small>
      <span>
        <button type="button" className={styles.stop} onClick={onCancel} data-publishing-cancel-yes="">{t('publishProgress.cancelYes')}</button>
        <button type="button" className={styles.keep} onClick={onKeep}>{t('publishProgress.cancelNo')}</button>
      </span>
    </div>
  );
}

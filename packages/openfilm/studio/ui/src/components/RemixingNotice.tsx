/**
 * A remix's download minimized from its dialog (lib/remix-downloads), in the desktop sidebar above the account as a
 * share on its way is (PublishingNotice, whose card it is drawn as; River, 2026-12-16: "放在和发布那样放在左侧栏下面，
 * 避免一直抢占屏幕无法操作"): what is got, how far and how long is left, a bar; a press shows its dialog again, its ×
 * cancels it, asked once more. Ready, a press opens the project it made (the Community closed, as the dialog does), its
 * × puts the card away (the project stays in the library). Failed, it says why, with Try again.
 *
 * Studio is asked how it goes every second while it runs and the window is in front; every window's sidebar shows it.
 */
import * as React from 'react';
import { AlertCircle, Check, Download, RotateCcw, X } from 'lucide-react';
import { useT } from '@/i18n';
import { openProject } from '@/lib/navigate';
import { closePlugins } from '@/lib/plugins-window';
import { createSpeedMeter, fetchErrorKey, fetchPhaseKey, formatSeconds, secondsLeft, SourceError, sourcesApi, type FetchJob } from '@/lib/project-sources';
import { dropRemix, keepRemix, replaceRemix, useKeptRemixes, type KeptRemix } from '@/lib/remix-downloads';
import { Bar } from './library/PublishProgress';
import { GitHubDialog } from './ProjectSources';
import styles from './PublishingNotice.module.css';

const EVERY_MS = 1000;
/* Studio not answering this many times in a row (it quit): the card is put away */
const MISSES = 10;

export function RemixingNotice() {
  const kept = useKeptRemixes();
  return <>{kept.map((remix) => <RemixCard key={remix.id} remix={remix} />)}</>;
}

function RemixCard({ remix }: { remix: KeptRemix }) {
  const t = useT();
  const [job, setJob] = React.useState<FetchJob | null>(null);
  const [speed, setSpeed] = React.useState<number | null>(null);
  /* its dialog shown again (it follows the job then) */
  const [shown, setShown] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const [going, setGoing] = React.useState(false);
  const meter = React.useRef(createSpeedMeter());
  const latest = React.useRef(remix);
  latest.current = remix;

  React.useEffect(() => {
    if (remix.project || shown) return undefined;
    let live = true;
    let timer: number | undefined;
    let misses = 0;
    const tick = async () => {
      if (!live) return;
      if (!document.hidden) {
        try {
          const next = await sourcesApi.fetchJob(remix.id);
          if (!live) return;
          misses = 0;
          setJob(next);
          if (next.phase === 'download') setSpeed(meter.current(next.bytes, Date.now()));
          if (next.state === 'done' && next.project) { keepRemix({ ...latest.current, project: next.project.id }); return; }
          /* cancelled (from another window): nothing to say */
          if (next.state === 'failed') { if (next.code === 'cancelled') dropRemix(remix.id); return; }
        } catch (e) {
          if (!live) return;
          /* Studio no longer knows it (it restarted, or it ended long ago) */
          if ((e instanceof SourceError && e.status === 404) || ++misses >= MISSES) { dropRemix(remix.id); return; }
        }
      }
      timer = window.setTimeout(() => void tick(), EVERY_MS);
    };
    void tick();
    const front = () => { if (!document.hidden) { window.clearTimeout(timer); void tick(); } };
    document.addEventListener('visibilitychange', front);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener('visibilitychange', front); };
  }, [remix.id, remix.project, shown]);

  const title = remix.title || remix.url;
  const putAway = () => dropRemix(remix.id);

  if (remix.project) {
    const project = remix.project;
    const open = () => { dropRemix(remix.id); closePlugins(); openProject(project); };
    const words = t('projects.fetch.card.ready');
    return (
      <section className={styles.card} data-remix-card="ready" aria-label={`${words} · ${title}`}>
        <div className={styles.row}>
          <button type="button" className={styles.head} onClick={open} data-remix-open="">
            <span className={styles.mark} data-done=""><Check size={14} strokeWidth={2.6} aria-hidden /></span>
            <span className={styles.text}>
              <strong>{words} · {title}</strong>
              <small>{t('projects.fetch.card.openHint')}</small>
            </span>
          </button>
          <button type="button" className={styles.close} onClick={putAway} aria-label={t('projects.fetch.card.putAway')} title={t('projects.fetch.card.putAway')}><X size={13} aria-hidden /></button>
        </div>
      </section>
    );
  }

  if (job?.state === 'failed' && !shown) {
    const key = fetchErrorKey(job.code);
    const again = () => {
      if (job.code === 'remix-video') { setShown(true); return; }
      setGoing(true);
      void sourcesApi.startFetch(remix.url, job.videoOnly)
        .then((next) => replaceRemix(remix.id, { id: next.id, title: remix.title, url: remix.url }), () => {})
        .finally(() => setGoing(false));
    };
    const words = t('projects.fetch.card.failed');
    return (
      <section className={styles.card} data-remix-card="failed" aria-label={`${words} · ${title}`}>
        <div className={styles.row}>
          <div className={styles.head}>
            <span className={styles.mark} data-failed=""><AlertCircle size={14} aria-hidden /></span>
            <span className={styles.text}>
              <strong>{words} · {title}</strong>
              <small title={job.error}>{key ? t(key).replace('{file}', () => job.error ?? '') : job.error}</small>
            </span>
          </div>
          <button type="button" className={styles.close} onClick={putAway} aria-label={t('projects.fetch.card.putAway')} title={t('projects.fetch.card.putAway')}><X size={13} aria-hidden /></button>
        </div>
        <button type="button" className={styles.again} onClick={again} disabled={going} data-remix-again=""><RotateCcw size={13} aria-hidden />{t(job.code === 'remix-video' ? 'projects.fetch.card.show' : 'projects.fetch.retry')}</button>
      </section>
    );
  }

  const phase = job?.phase ?? 'lookup';
  const percent = phase === 'copy' ? 100 : phase === 'lookup' ? null : job?.percent ?? null;
  const left = phase === 'download' && job ? secondsLeft(job.bytes, job.total, speed) : null;
  const state = phase === 'download' && percent != null
    ? `${percent}%${left != null ? ` · ${t('projects.fetch.left').replace('{time}', formatSeconds(left))}` : ''}`
    : t(fetchPhaseKey(phase));
  const words = t('projects.fetch.card.running');
  const cancel = () => {
    setAsking(false);
    void sourcesApi.cancelFetch(remix.id).catch(() => {}).finally(() => dropRemix(remix.id));
  };
  return (
    <>
      <section className={styles.card} data-remix-card="running" aria-label={`${words} · ${title}`}>
        <div className={styles.row}>
          <button type="button" className={styles.head} onClick={() => setShown(true)} title={t('projects.fetch.card.show')} data-remix-show="">
            <span className={styles.mark}><Download size={14} aria-hidden /></span>
            <span className={styles.text}>
              <strong>{words} · {title}</strong>
              <small>{state}</small>
            </span>
          </button>
          {asking ? null : (
            <button type="button" className={styles.close} onClick={() => setAsking(true)} aria-label={t('projects.fetch.card.cancel')} title={t('projects.fetch.card.cancel')} data-remix-cancel="">
              <X size={13} aria-hidden />
            </button>
          )}
        </div>
        <Bar share={percent == null ? null : percent / 100} />
        {asking ? (
          <div className={styles.ask} role="group" aria-label={t('projects.fetch.card.cancelAsk')}>
            <small>{t('projects.fetch.card.cancelAsk')}</small>
            <span>
              <button type="button" className={styles.stop} onClick={cancel} data-remix-cancel-yes="">{t('projects.fetch.card.cancelYes')}</button>
              <button type="button" className={styles.keep} onClick={() => setAsking(false)}>{t('projects.fetch.card.cancelNo')}</button>
            </span>
          </div>
        ) : null}
      </section>
      {shown ? (
        <GitHubDialog url={remix.url} start title={remix.title}
          resume={job ?? { id: remix.id, url: remix.url, label: '', state: 'running', phase: 'lookup', percent: null, bytes: 0, total: null }}
          onDone={(made) => { dropRemix(remix.id); closePlugins(); openProject(made); }}
          /* tried again in the dialog: a new job, followed from here now */
          onMinimize={(next) => { if (next.id !== remix.id) replaceRemix(remix.id, { id: next.id, title: remix.title, url: remix.url }); else setShown(false); }}
          onClose={() => dropRemix(remix.id)} />
      ) : null}
    </>
  );
}

/**
 * The room OpenFilm takes, in the desktop sidebar above the account (as the update's card is, UpdateNotice), and only
 * when there is something for the person to do. The cache cleans itself: it is kept under its budget and leaves each
 * disk with projects on it some room, the least lately used first, never what is in use (studio/server/storage.mjs
 * keepWithin). The card is for when that is not enough: a disk short of room while half a gigabyte or more of cache
 * could still go (in use, or cleaning by itself turned off); or, cleaning by itself turned off, a cache past its budget
 * (River, 2026-12-10, forwarding a person whose disk the cache filled: "how about a hint in the left sidebar to clean
 * the cache when it is large").
 *
 * Clear gives back every project's cache and OpenFilm's own, as Settings › Storage clears them, and says how much came
 * back; the work, the media, the versions and the conversations are not touched. Details opens Settings › Storage.
 * Later puts it away for three days, unless a disk comes short of room meanwhile. Studio is asked as the window opens,
 * every ten minutes after and when the window comes back to the front.
 */
import * as React from 'react';
import { Check, HardDrive, Loader2, X } from 'lucide-react';
import { api, type StorageHint } from '@/api';
import { useT } from '@/i18n';
import { openSettings } from '@/studio';
import { size } from './settings/StorageGroup';
import styles from './StorageNotice.module.css';

const EVERY_MS = 10 * 60_000;
const LATER_KEY = 'openfilm.storage.later';
const LATER_MS = 3 * 864e5;
/** How long what a clear gave back is said. */
const SAID_MS = 6000;
/** Less than this to give back, a disk short of room is not the cache's to fix. */
const WORTH = 5e8;

type Reason = 'low' | 'large';
type Clearing = { kind: 'clearing' } | { kind: 'done'; freed: number } | { kind: 'failed' };

/** Why the card shows, or null: a disk short of room comes first. */
export function storageReason(hint: StorageHint | null): Reason | null {
  if (!hint) return null;
  if (hint.low && hint.low.clearable >= WORTH) return 'low';
  return !hint.auto && hint.clearable >= hint.budget ? 'large' : null;
}

function laterSaid(): { at: number; reason: Reason } | null {
  try {
    const kept = JSON.parse(localStorage.getItem(LATER_KEY) ?? 'null');
    return kept && typeof kept.at === 'number' && (kept.reason === 'low' || kept.reason === 'large') ? kept : null;
  } catch { return null; }
}

export function StorageNotice() {
  const t = useT();
  const [hint, setHint] = React.useState<StorageHint | null>(null);
  const [later, setLater] = React.useState(laterSaid);
  const [clearing, setClearing] = React.useState<Clearing | null>(null);
  React.useEffect(() => {
    let live = true;
    const read = () => { if (!document.hidden) void api.storageHint().then((next) => { if (live) setHint(next); }, () => {}); };
    read();
    const timer = window.setInterval(read, EVERY_MS);
    document.addEventListener('visibilitychange', read);
    return () => { live = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, []);
  React.useEffect(() => {
    if (!clearing || clearing.kind === 'clearing') return undefined;
    const timer = window.setTimeout(() => setClearing(null), SAID_MS);
    return () => window.clearTimeout(timer);
  }, [clearing]);

  const reason = storageReason(hint);
  /* put away for a while; a disk short of room shows it again whatever was put away before */
  const away = later !== null && Date.now() - later.at < LATER_MS && (later.reason === reason || reason === 'large');
  const clear = () => {
    setClearing({ kind: 'clearing' });
    void api.clearForHint().then(({ freed, hint: next }) => { setHint(next); setClearing({ kind: 'done', freed }); }, () => setClearing({ kind: 'failed' }));
  };
  const putAway = () => {
    if (!reason) return;
    const said = { at: Date.now(), reason };
    setLater(said);
    try { localStorage.setItem(LATER_KEY, JSON.stringify(said)); } catch { /* a private window: for now only */ }
  };

  if (clearing && clearing.kind !== 'clearing') {
    const freed = clearing.kind === 'done' ? clearing.freed : 0;
    const title = clearing.kind === 'failed' ? t('storageNotice.failed') : freed >= 1e6 ? t('storageNotice.clearedTitle').replace('{size}', size(freed)) : t('storageNotice.nothing');
    return (
      <section className={styles.card} data-storage-notice="done" aria-label={t('storageNotice.label')} role="status">
        <div className={styles.head}>
          <span className={styles.mark} data-done={clearing.kind === 'done' ? '' : undefined}><Check size={14} aria-hidden /></span>
          <div className={styles.text}>
            <strong>{title}</strong>
            {clearing.kind === 'done' && freed >= 1e6 ? <small>{t('storageNotice.clearedNote')}</small> : null}
          </div>
        </div>
      </section>
    );
  }
  if (!reason || (away && !clearing)) return null;
  const busy = clearing?.kind === 'clearing';
  const low = reason === 'low' && hint?.low ? hint.low : null;
  const title = low ? t('storageNotice.lowTitle') : t('storageNotice.largeTitle').replace('{size}', size(hint?.clearable ?? 0));
  const note = low ? t('storageNotice.lowNote').replace('{free}', size(low.free)).replace('{size}', size(low.clearable)) : t('storageNotice.largeNote');
  return (
    <section className={styles.card} data-storage-notice={reason} aria-label={t('storageNotice.label')}>
      <div className={styles.head}>
        <span className={styles.mark} data-low={low ? '' : undefined}>
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <HardDrive size={14} aria-hidden />}
        </span>
        <div className={styles.text}>
          <strong>{title}</strong>
          <small>{busy ? t('storageNotice.clearing') : note}</small>
        </div>
        {!busy && <button type="button" className={styles.later} aria-label={t('storageNotice.later')} title={t('storageNotice.later')} onClick={putAway}>
          <X size={13} aria-hidden />
        </button>}
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.clear} data-storage-clear disabled={busy} onClick={clear}>{t('storageNotice.clear')}</button>
        <button type="button" className={styles.details} disabled={busy} onClick={() => openSettings('storage')}>{t('storageNotice.details')}</button>
      </div>
    </section>
  );
}

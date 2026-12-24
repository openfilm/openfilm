import * as React from 'react';
import { ArrowRight, ChevronRight, CircleCheck, ExternalLink, Loader2, RefreshCw, SkipForward, Square } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { socialWords } from '@/i18n/social';
import { analyticsWords } from '@/i18n/social-analytics';
import { flowWords } from '@/i18n/social-flow';
import { studioHost, type CreatorResult } from '@/lib/host';
import { Channel } from './Channel';
import { appendSamples, checkSample, eligible, requestFor, samePlan, type Mode } from './flow';
import { creatorRoute, type Draft, type Target } from './model';
import { type Observation } from './metrics';
import { useOwner, type useRecords } from './store';
import styles from './Social.module.css';
import ui from './Flow.module.css';

export type RecordsStore = ReturnType<typeof useRecords>['store'];
type Entry = { account: Target['account']; status: 'next' | 'waiting' | 'skipped' | 'needs' | 'same' | 'prepared' | 'read'; sample?: Observation };
type Task = { stopped: boolean; skip: boolean; active?: ReturnType<typeof requestFor> };
type Props = {
  accepts?: (target: Target) => boolean;
  draft: Draft; mode: Mode; store: RecordsStore; disabled: boolean; onLock: (busy: boolean) => void;
};

export function Sequence({ draft, mode, store, disabled, onLock, accepts }: Props) {
  const owner = useOwner();
  const language = useLanguage();
  const f = flowWords(language);
  const s = socialWords(language);
  const w = analyticsWords[language];
  const posting = mode === 'prepare';
  const [entries, setEntries] = React.useState<Entry[]>([]);
  const [working, setWorking] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [partial, setPartial] = React.useState(false);
  const [persisted, setPersisted] = React.useState(false);
  const job = React.useRef<Task | null>(null);
  const snapshot = React.useRef({ draft: 0, reports: 0 });
  const api = studioHost!.social!;
  const separate = draft.targets.some(t => t.selected && t.account.platform === 'youtube' &&
    (posting ? t.status === 'draft' : t.status === 'submitted' || t.status === 'live'));
  const pending = draft.targets.filter(t => eligible(t, draft, mode) && (!accepts || accepts(t)));
  const send = (task: Task, op: 'focus' | 'stop') => {
    const req = task.active;
    if (req) void api.bilibili({ op, ...creatorRoute(req.platform ?? 'bilibili'), owner: req.owner,
      accountId: req.accountId, requestId: req.requestId }).catch(() => {});
  };
  const halt = (skip = false) => {
    const task = job.current;
    if (!task) return;
    if (skip) task.skip = true;
    else task.stopped = true;
    send(task, 'stop');
  };
  React.useEffect(() => () => {
    halt();
    job.current = null;
    onLock(false);
  }, [draft.id, owner, onLock]);

  const start = async () => {
    if (disabled || job.current || !pending.length) return;
    const initial = store.read();
    if (!initial.records || initial.error || initial.saving) return;
    const task: Task = { stopped: false, skip: false };
    job.current = task;
    setError(false);
    setPartial(false);
    setPersisted(false);
    onLock(true);
    setWorking(true);
    setEntries(pending.map(t => ({ account: t.account, status: 'next' })));
    snapshot.current = { draft: draft.revision, reports: initial.records.revision };
    const update = (id: string, status: Entry['status'], sample?: Observation) =>
      setEntries(rows => rows.map(row => row.account.id === id ? { ...row, status, sample } : row));
    try {
      for (const t of pending) {
        if (task.stopped || job.current !== task) break;
        const state = store.read();
        const current = state.records?.drafts.find(d => d.id === draft.id);
        const id = t.account.id;
        if (state.error || state.saving || !current || current.revision !== snapshot.current.draft ||
            state.records?.revision !== snapshot.current.reports || !samePlan(draft, current, id) || !eligible(t, draft, mode)) {
          setError(true); break;
        }
        task.skip = false;
        const request = task.active = requestFor(t, current, owner, mode);
        update(id, 'waiting');
        let reply: CreatorResult;
        try { reply = await api.bilibili(request); }
        catch { reply = { status: 'unavailable' }; }
        task.active = undefined;
        // The native handoff stores its reservation even if upload is interrupted.
        // Re-read before advancing. Never reuse a revision across two uploads.
        if (posting) await store.refreshNative();
        if (job.current !== task) return;
        if (!posting && (task.stopped || task.skip)) {
          update(id, 'skipped');
          continue;
        }
        if (posting) {
          const after = store.read().records?.drafts.find(d => d.id === draft.id);
          const saved = after?.targets.find(row => row.account.id === id);
          const ours = saved?.status === 'checking' && saved.handoff?.id === request.requestId;
          if (!after || (ours ? ![1, 2].includes(after.revision - current.revision) : after.revision !== current.revision)) {
            setError(true); update(id, 'needs'); break;
          }
          snapshot.current.draft = after.revision;
          update(id, ours && saved.handoff?.status === 'prepared' ? 'prepared' :
            !ours && (task.skip || task.stopped) ? 'skipped' : 'needs');
        } else {
          const sample = checkSample(t, initial.records.reports, reply, Date.now());
          if (sample?.status === 'ready') update(id, 'read', sample.record);
          else update(id, task.skip || task.stopped ? 'skipped' : sample?.status === 'duplicate' ? 'same' : 'needs');
        }
        if (reply.status === 'changed') { setError(true); break; }
        if (reply.status === 'cancelled' && !task.skip) break;
      }
    } catch {
      if (job.current === task) setError(true);
    } finally {
      if (job.current === task) {
        job.current = null;
        setWorking(false);
        setEntries(rows => rows.map(r => r.status === 'next' || r.status === 'waiting' ? { ...r, status: 'skipped' } : r));
        onLock(false);
      }
    }
  };
  const save = async () => {
    const state = store.read();
    const current = state.records?.drafts.find(d => d.id === draft.id);
    if (working || state.error || state.saving || !current || snapshot.current.draft !== current.revision ||
        !state.records || state.records.revision !== snapshot.current.reports) { setError(true); return; }
    const samples = new Map<string, Observation>();
    for (const r of entries) if (r.sample) samples.set(r.account.id, { ...r.sample, recordedAt: Date.now() });
    const updates = appendSamples(current, state.records.reports, samples);
    setWorking(true);
    onLock(true);
    try {
      if (updates.draft && !await store.save(updates.draft)) { setError(true); return; }
      if (updates.reports && (store.read().records?.revision !== snapshot.current.reports ||
          !await store.reports(updates.reports))) {
        setPartial(!!updates.draft);
        setError(true);
        return;
      }
      setPersisted(true);
    } catch { setError(true); }
    finally { setWorking(false); onLock(false); }
  };

  if (!api.bilibili || (!entries.length && pending.length < 2)) return null;
  const index = entries.findIndex(entry => entry.status === 'waiting');
  const active = entries[index];
  const count = entries.filter(entry => entry.sample).length;
  return <section className={ui.sequence} data-social-sequence={mode}>
    <div className={styles.row}>
      <div className={ui.queueTitle}>
        <strong>{active ? [s(active.account.platform), active.account.label, (index + 1) + ' / ' + entries.length].filter(Boolean).join(' · ') :
          entries.length ? persisted ? s('saved') : f('done') : posting ? f('queue') : f('refresh')}</strong>
        <p>{active ? f('waiting') : partial ? f('split') : error ? s('siteChanged') : posting ? f('batchHint') : f('readNote')}
          {!active && separate && !error && ' ' + f(posting ? 'outside' : 'reportFile')}</p>
      </div>
      {!entries.length ? <button type="button" data-social-sequence-start="" disabled={disabled} className={styles.primary} onClick={start}>
        {posting ? <ArrowRight size={15} /> : <RefreshCw size={14} />}{posting ? f('batch') : f('batchRead')} · {pending.length}
      </button> : working ? <>
        {active && <><button className={styles.button} onClick={() => job.current && send(job.current, 'focus')}><ExternalLink size={13} />{w.focus}</button>
        <button data-social-sequence-skip="" className={styles.button} onClick={() => halt(true)}><SkipForward size={13}/>{f('skip')}</button>
        <button data-social-sequence-stop="" className={styles.button} onClick={() => halt()}><Square size={11} />{f('stop')}</button></>}
      </> : <>
        <button data-social-sequence-close="" className={styles.button} onClick={() => { setEntries([]); setError(false); setPartial(false); setPersisted(false); }}>{f('retry')}</button>
        {!!count && !persisted && !error && <button data-social-sequence-save="" className={styles.primary} disabled={disabled}
          onClick={save}>{f('saveAll')} · {count}<ChevronRight size={13} /></button>}
      </>}
    </div>
    {entries.length > 0 && <div className={ui.queueRows} aria-live="polite">
      {entries.map(({ account: a, status, sample }) => <div key={a.id} data-social-sequence-item={a.id} data-result={status}>
        <Channel platform={a.platform} size={15} />
        <b>{[s(a.platform), a.label].filter(Boolean).join(' · ')}</b>
        {sample ? <span>{sample.asOf.replace('T', ' ')} UTC+8 · {Object.entries(sample.values).map(([key, value]) =>
          w[key as keyof Observation['values']] + ' ' + value?.toLocaleString(language)).join(' · ')}</span> :
          <span>{status === 'waiting' && <Loader2 size={13} className="animate-spin" />}
          {status === 'prepared' ? s('prepared') : status === 'read' ? w.ready : f(status)}</span>}
        {(sample && persisted || status === 'prepared') && <CircleCheck size={14} />}
      </div>)}
    </div>}
  </section>;
}

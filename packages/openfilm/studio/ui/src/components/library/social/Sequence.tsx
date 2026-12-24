import * as React from 'react';
import { ArrowRight, ChevronRight, CircleCheck, ExternalLink, Loader2, RefreshCw, SkipForward, Square } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { socialWords } from '@/i18n/social';
import { analyticsWords } from '@/i18n/social-analytics';
import { batchWords } from '@/i18n/social-batch';
import { flowWords } from '@/i18n/social-flow';
import { studioHost, type CreatorResult } from '@/lib/host';
import { Channel } from './Channel';
import { appendSamples, approvalFor, checkSample, eligible, preparationResult, queuedTargets, requestFor, samePlan,
  type BatchIssue, type Mode } from './flow';
import { creatorRoute, type Draft, type Target } from './model';
import { type Observation } from './metrics';
import { useOwner, type useRecords } from './store';
import styles from './Social.module.css';
import ui from './Flow.module.css';

export type RecordsStore = ReturnType<typeof useRecords>['store'];
type Entry = {
  account: Target['account'];
  status: 'next' | 'waiting' | 'skipped' | 'needs' | 'same' | 'prepared' | 'manual' | 'read';
  issue?: BatchIssue;
  sample?: Observation;
};
type Task = { stopped: boolean; skip: boolean; active?: ReturnType<typeof requestFor>; batchId?: string };
type Props = {
  onDetails?: (id: string) => void;
  accepts?: (target: Target) => boolean;
  draft: Draft; mode: Mode; store: RecordsStore; disabled: boolean; onLock: (busy: boolean) => void;
};

export function Sequence({ draft, mode, store, disabled, onLock, accepts, onDetails }: Props) {
  const owner = useOwner();
  const language = useLanguage();
  const f = flowWords(language);
  const s = socialWords(language);
  const b = batchWords(language);
  const w = analyticsWords[language];
  const posting = mode === 'prepare';
  const [entries, setEntries] = React.useState<Entry[]>([]);
  const [confirming, setConfirming] = React.useState(false);
  const [closed, setClosed] = React.useState('');
  const [working, setWorking] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [partial, setPartial] = React.useState(false);
  const [persisted, setPersisted] = React.useState(false);
  const job = React.useRef<Task | null>(null);
  const snapshot = React.useRef({ draft: 0, reports: 0 });
  const api = studioHost!.social!;
  const pending = queuedTargets(draft, mode, accepts);
  const separate = posting ? pending.some(t => t.account.platform === 'youtube') :
    draft.targets.some(t => t.selected && t.account.platform === 'youtube' && (t.status === 'submitted' || t.status === 'live'));
  const end = (task: Task) => {
    if (!task.batchId) return;
    void api.bilibili({ op: 'endBatch', owner, batchId: task.batchId }).catch(() => {});
    task.batchId = undefined;
  };
  const send = (task: Task, op: 'focus' | 'stop') => {
    const req = task.active;
    if (!req) return;
    const who = { ...creatorRoute(req.platform ?? 'bilibili'), owner: req.owner, accountId: req.accountId };
    void api.bilibili(op === 'stop' ? { ...who, op, requestId: req.requestId } : { ...who, op }).catch(() => {});
  };
  const halt = (skip = false) => {
    const task = job.current;
    if (!task) return;
    if (skip) task.skip = true;
    else task.stopped = true;
    send(task, 'stop');
    if (!skip) end(task);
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
    setClosed('');
    setPartial(false);
    setPersisted(false);
    onLock(true);
    setWorking(true);
    setConfirming(posting);
    snapshot.current = { draft: draft.revision, reports: initial.records.revision };
    const update = (id: string, status: Entry['status'], sample?: Observation, issue?: BatchIssue) =>
      setEntries(rows => rows.map(row => row.account.id === id ? { ...row, status, sample, issue } : row));
    try {
      if (posting) {
        const consent = await api.bilibili(approvalFor(pending, draft, owner));
        // Even when the confirmation returns after leaving Studio, revoke its grant in finally.
        if (consent.status === 'approved') task.batchId = consent.batchId;
        if (job.current !== task || task.stopped || consent.status === 'cancelled') return;
        if (!task.batchId) { setError(true); return; }
        setConfirming(false);
      }
      setEntries(pending.map(t => ({ account: t.account, status: 'next' })));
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
        const request = task.active = requestFor(t, current, owner, mode, task.batchId);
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
          const refreshed = store.read();
          const after = refreshed.records?.drafts.find(d => d.id === draft.id);
          const result = preparationResult(current, after, request, reply, task.skip || task.stopped);
          update(id, result.status, undefined, result.issue);
          if (refreshed.error || !after || result.stop) { setError(true); break; }
          snapshot.current.draft = after.revision;
        } else {
          const sample = checkSample(t, initial.records.reports, reply, Date.now());
          if (sample?.status === 'ready') update(id, 'read', sample.record);
          else update(id, task.skip || task.stopped ? 'skipped' : sample?.status === 'duplicate' ? 'same' : 'needs');
        }
        if (reply.status === 'changed') { setError(true); break; }
        if (!posting && reply.status === 'cancelled' && !task.skip) break;
      }
    } catch {
      if (job.current === task) setError(true);
    } finally {
      end(task);
      if (job.current === task) {
        job.current = null;
        setConfirming(false);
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

  const enough = posting ? pending.length > 0 && (!separate || draft.targets.filter(t => t.selected).length > 1) : pending.length >= 2;
  if (!api.bilibili || (!entries.length && !working && !enough)) return null;
  const index = entries.findIndex(entry => entry.status === 'waiting');
  const active = entries[index];
  const count = entries.filter(entry => entry.sample).length;
  const summary = (['prepared', 'needs', 'manual', 'skipped'] as const).map(status => {
    const n = entries.filter(r => r.status === status).length;
    return n ? (status === 'skipped' ? f(status) : b(status)) + ' ' + n : '';
  }).filter(Boolean).join(' · ');
  const details = async (a: Target['account'], editor: boolean, issue?: BatchIssue) => {
    setClosed('');
    // Reopening a session after a challenge never reuses the batch approval.
    const route = { ...creatorRoute(a.platform), owner, accountId: a.id };
    if (a.platform !== 'youtube' && !editor && (issue === 'unverified' || issue === 'busy')) {
      const result = await api.bilibili({ ...route, op: issue === 'unverified' ? 'login' : 'focus' }).catch(() => null);
      if (result?.status !== 'opened') setClosed(a.id);
      return;
    }
    onDetails?.(a.id);
    if (editor) {
      const result = await api.bilibili({ op: 'review', ...route, draftId: draft.id }).catch(() => null);
      if (result?.status !== 'opened') setClosed(a.id);
    }
  };
  const instructions = confirming ? b('confirming') :
    active ? posting ? b('processing') : f('waiting') :
    partial ? f('split') : error ? posting && !entries.length ? b('interrupted') : s('siteChanged') :
    posting ? entries.length ? b('finish') : b('consent') : f('readNote');

  return <section className={ui.sequence} data-social-sequence={mode} aria-busy={confirming}>
    <div className={styles.row}>
      <div className={ui.queueTitle}>
        <strong>{active ? [s(active.account.platform), active.account.label, (index + 1) + ' / ' + entries.length].filter(Boolean).join(' · ') :
          entries.length ? posting ? summary || f('done') : persisted ? s('saved') : f('done') : posting ? b('prepare') : f('refresh')}</strong>
        <p role={error ? 'alert' : undefined} className={error ? styles.warning : undefined}>{instructions}
          {!active && !error && !confirming && separate && (!posting || !entries.length) && ' ' + (posting ? b('external') : f('reportFile'))}</p>
      </div>
      {confirming ? <Loader2 size={16} className="animate-spin" data-social-sequence-confirming="" /> : !entries.length ?
        <button type="button" data-social-sequence-start="" disabled={disabled || working} className={styles.primary} onClick={start}>
          {posting ? <ArrowRight size={15} /> : <RefreshCw size={14} />}{posting ? b('start') : f('batchRead')} · {pending.length}
        </button> : working ? <>
        {active && <>
          {active.account.platform !== 'youtube' && <button className={styles.button} onClick={() => job.current && send(job.current, 'focus')}><ExternalLink size={13} />{w.focus}</button>}
          <button data-social-sequence-skip="" className={styles.button} onClick={() => halt(true)}><SkipForward size={13}/>{f('skip')}</button>
          <button data-social-sequence-stop="" className={styles.button} onClick={() => halt()}><Square size={11} />{f('stop')}</button>
        </>}
      </> : <>
        <button data-social-sequence-close="" className={styles.button} onClick={() => { setEntries([]); setError(false); setPartial(false); setPersisted(false); }}>{f('retry')}</button>
        {!!count && !persisted && !error && <button data-social-sequence-save="" className={styles.primary} disabled={disabled}
          onClick={save}>{f('saveAll')} · {count}<ChevronRight size={13} /></button>}
      </>}
    </div>
    {entries.length > 0 && <div className={ui.queueRows} aria-live="polite">
      {entries.map(({ account: a, status, sample, issue }) => {
        const target = draft.targets.find(t => t.account.id === a.id);
        const editor = target?.status === 'checking' && !!target.assisted && a.platform !== 'youtube';
        const recorded = target && ['scheduled', 'submitted', 'live'].includes(target.status);
        const label = status === 'waiting' && posting ? b(a.platform === 'youtube' ? 'opening' : 'progress') :
          status === 'prepared' || status === 'manual' ? b(status) : issue ? b(issue) : status === 'read' ? w.ready : f(status);
        return <div key={a.id} data-social-sequence-item={a.id} data-result={status}>
          <Channel platform={a.platform} size={15} />
          <b>{[s(a.platform), a.label].filter(Boolean).join(' · ')}</b>
          {sample ? <span>{sample.asOf.replace('T', ' ')} UTC+8 · {Object.entries(sample.values).map(([key, value]) =>
            w[key as keyof Observation['values']] + ' ' + value?.toLocaleString(language)).join(' · ')}</span> :
            <span>{status === 'waiting' && <Loader2 size={13} className="animate-spin" />}
              {posting && recorded ? s(target.status) : label}</span>}
          {(sample && persisted || status === 'prepared') && <CircleCheck size={14} />}
          {posting && !working && target && !recorded && <button type="button" className={ui.queueLink} disabled={disabled}
            data-social-sequence-review={a.id} onClick={() => void details(a, editor, issue)}>
            {editor ? b('review') : a.platform === 'youtube' ? b('materials') :
              issue === 'unverified' ? s('internal') : issue === 'busy' ? w.focus : b('details')}<ChevronRight size={13} />
          </button>}
          {closed === a.id && <p role="alert" className={styles.warning}>{s(issue === 'unverified' ? 'failedOpen' : 'siteClosed')}</p>}
        </div>;
      })}
    </div>}
  </section>;
}

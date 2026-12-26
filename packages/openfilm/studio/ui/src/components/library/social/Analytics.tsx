import * as React from 'react';
import { ArrowUpRight, ChartColumn, ChevronLeft, ChevronRight, FileSpreadsheet, History, Plus, Scissors } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { analyticsWords } from '@/i18n/social-analytics';
import { studioHost, type CreatorRequest, type CreatorResult } from '@/lib/host';
import { flowWords } from '@/i18n/social-flow';
import { placementName, videoText } from './VideoVersions';
import { versionWords } from '@/i18n/social-versions';
import { videoFor } from './versions';
import { Choose } from './Choose';
import { Channel } from './Channel';
import ui from './Flow.module.css';
import { useOwner } from './store';
import { creatorLabels, socialWords } from '@/i18n/social';
import { copyFor, creatorRoute, postLink, platformLabel, supportsCreator, type Draft, type Platform, type Target } from './model';
import { linkedPostId, linkedReport, savedPostsFor, type PlatformReport, checkReadings, latestReadings, metricsFor, readMetrics, reportTime, studioReading, type Metric, type Observation, type ReadingProblem, type Scope } from './metrics';
import { guessColumn, identityColumn, maxFileBytes, previewReport, readReport, type Column, type Report } from './report';
import styles from './Analytics.module.css';

interface Props {
  draft: Draft;
  reports: PlatformReport[];
  onReports: (reports: PlatformReport[]) => void;
  onLink: (accountId: string, link: string) => void;
  saving: boolean;
  onObservations: (accountId: string, observations: Observation[]) => void;
  onPick: (id: string) => void;
  onOpen: (platform: Platform) => void;
  onEditing: (busy: boolean) => void;
  onTimeline?: () => void;
}

const displayTime = (at: string) => at.replace('T', ' ');

function reportWords(lang: keyof typeof analyticsWords, platform: Platform) {
  const words = analyticsWords[lang];
  if (platform === 'youtube') return { ...words, format: words.youtubeFormat };
  return platform === 'xiaohongshu' ? { ...words, views: words.redNote.views } : words;
}

export function Analytics({ draft, reports, onReports, saving, onLink, onObservations, onPick, onOpen, onTimeline, onEditing }: Props) {
  const lang = useLanguage();
  const w = analyticsWords[lang];
  const f = flowWords(lang);
  const editing = React.useRef(new Set<string>());
  const markEditing = React.useCallback((id: string, busy: boolean) => {
    if (busy) editing.current.add(id);
    else editing.current.delete(id);
    onEditing(!!editing.current.size);
  }, [onEditing]);
  const targets = draft.targets.filter(t => t.selected && (t.status === 'submitted' || t.status === 'live' || t.link.trim()));
  return (
    <div className={styles.stack} data-social-analytics="">
      <div className={styles.head}>
        <strong>{f('detail')}</strong>
        {onTimeline && <button type="button" onClick={onTimeline}><Scissors size={14} aria-hidden />{w.timeline}</button>}
      </div>
      {!targets.length && <p className={styles.empty}>{w.none}</p>}
      {targets.map(target => {
        const { platform, id, label } = target.account;
        const shared = linkedReport(reports, target);
        const name = [placementName(target, versionWords(lang)) || platformLabel(platform, lang), label].filter(Boolean).join(' · ');
        const snapshot = copyFor(draft, target);
        const title = snapshot.title || videoFor(draft, target).name;
        return (
          <section className={styles.card} key={draft.id + ':' + id} tabIndex={-1} aria-label={name} data-social-readings={id}>
            <header className={styles.head}>
              <div><h3 className={ui.platformTitle}><Channel platform={platform} />{name}</h3><p>{title}</p></div>
              <button type="button" onClick={() => onOpen(platform)}>{f('stats')}<ArrowUpRight size={14} aria-hidden /></button>
            </header>
            <div className={ui.snapshot} data-social-video-history={id}>
              {snapshot.cover && <img src={snapshot.cover} alt={versionWords(lang)('cover')} />}
              <span>{videoText(videoFor(draft, target))}</span>
            </div>
            <Readings markEditing={markEditing} onPick={onPick} key={target.link} target={target} draft={draft} saving={saving} onLink={onLink} reports={reports}
              shared={shared} appendShared={rows => onReports(reports.map(r =>
                r === shared ? { ...r, observations: [...r.observations, ...rows] } : r))}
              onChange={rows => onObservations(id, rows)} />
          </section>
        );
      })}
    </div>
  );
}

type ReadingHistory = Pick<Target, 'account' | 'observations'>;

export function ReadingSummary({ account, observations }: ReadingHistory) {
  const lang = useLanguage();
  const w = reportWords(lang, account.platform);
  const point = latestReadings(observations);
  const format = new Intl.NumberFormat(lang, { maximumFractionDigits: 4 });
  const metrics = metricsFor(account.platform);
  if (!point) return null;
  return (
    <div>
      <p className={styles.scope}>
        {point.sources.includes('studio') ? w.observed : w.asOf} {displayTime(point.latest.asOf)}{point.latest.period !== 'daily' && ' (UTC+8)'} · {w[point.latest.period]} · {w[point.latest.traffic]} · {point.sources.map(s => w[s]).join(' + ')}
        {point.previous && <span>{w.compare} {displayTime(point.previous)}</span>}
      </p>
      <dl className={styles.numbers}>
        {metrics.map(key => {
          const value = point.values[key];
          const before = point.before?.[key];
          if (value === undefined && before === undefined) return null;
          const delta = before !== undefined && value !== undefined ? value - before : undefined;
          return (
            <div key={key}>
              <dt>{w[key]}</dt>
              <dd>{value === undefined ? '—' : format.format(value)}</dd>
              {delta !== undefined && <dd className={styles.delta} data-positive={delta > 0}>
                {delta === 0 ? w.unchanged : <>{delta > 0 ? '+' : ''}{format.format(delta)}{key === 'completion' ? ' ' + w.points : ''}</>}
              </dd>}
            </div>
          );
        })}
      </dl>
    </div>
  );
}

interface RecordProps {
  target: Target;
  onChange: (rows: Observation[]) => void;
}

function Readings({ target, markEditing, onPick, onChange, draft, saving, onLink, reports, shared, appendShared }: RecordProps &
  Pick<Props, 'draft' | 'saving' | 'onLink' | 'reports' | 'onPick'> & { markEditing: (id: string, busy: boolean) => void; shared?: PlatformReport; appendShared: RecordProps['onChange'] }) {
  const lang = useLanguage();
  const w = analyticsWords[lang];
  const f = flowWords(lang);
  const { observations, account } = target;
  const [mode, setMode] = React.useState<'manual' | 'csv' | 'studio' | 'link'>();
  React.useLayoutEffect(() => {
    if (!mode) return;
    markEditing(account.id, true);
    return () => markEditing(account.id, false);
  }, [account.id, mode, markEditing]);
  const [input, setInput] = React.useState('');
  const { platform } = account;
  const choices = mode === 'link' && !observations.length ? savedPostsFor(reports, account) : [];
  const link = postLink(platform, input);
  const enteredId = linkedPostId(platform, link);
  const s = socialWords(lang);
  const canRead = studioHost?.social?.bilibili && supportsCreator(account.platform) &&
    (target.status === 'submitted' || target.status === 'live');
  const linked = canRead && linkedPostId(account.platform, target.link);
  const canLink = canRead && !linked && target.status === 'submitted' && !(target.link && observations.length);
  const apply = (rows: Observation[]) => {
    if (shared) appendShared(rows);
    else onChange([...observations, ...rows]);
    setMode(undefined);
  };
  return (
    <>
      {shared ? <div data-social-linked-report={linked || undefined}>
        <p>{w.savedPosts} · {linked}</p>
        <ReadingSummary account={account} observations={shared.observations} />
      </div> : observations.length ? <ReadingSummary account={account} observations={observations} /> :
        !mode && <p>{w.empty}</p>}
      {mode === 'link' ? (
        <form className={styles.editor} onSubmit={event => {
          event.preventDefault();
          if (canLink && enteredId && !saving) onLink(account.id, link);
        }}>
          {!!choices.length && <label>{w.savedPosts}
            <Choose label={w.savedPosts} data-social-bind-saved="" value={choices.some(item => item.id === enteredId) ? enteredId ?? '' : ''} onPick={setInput}
              choices={[{ value: '', label: '—' }, ...choices.map(({ id, report }) => ({ value: id, label: [report.title, id].filter(Boolean).join(' · ') }))]} />
          </label>}
          <label>{s(supportsCreator(platform) ? creatorLabels[platform].link : 'link')}
            <input autoFocus={!choices.length} data-social-bv={platform === 'bilibili' ? '' : undefined}
              data-social-douyin-id={platform === 'douyin' ? '' : undefined} data-social-xiaohongshu-id={platform === 'xiaohongshu' ? '' : undefined}
              value={input} aria-invalid={!!input && !enteredId}
              onChange={e => setInput(e.target.value)} />
          </label>
          <div className={styles.actions}>
            <button type="submit" disabled={saving || !enteredId} className={styles.primary}>{s('save')}</button>
            <button type="button" onClick={() => setMode(undefined)}>{w.cancel}</button>
          </div>
        </form>
      ) : mode === 'studio' ? (
        <StudioReader draft={draft} target={shared ? { ...target, observations: shared.observations } : target}
          saving={saving} onChange={apply} onCancel={() => setMode(undefined)} />
      ) : mode ? (
        <Editor target={shared ? { ...target, observations: shared.observations } : target} mode={mode} onChange={apply} onCancel={() => setMode(undefined)} />
      ) : (
        <div className={styles.actions}>
          {platform === 'youtube' && linked && <p>{f('reportFile')}</p>}
          {linked && platform !== 'youtube' && <button type="button" disabled={saving} className={styles.primary} onClick={() => setMode('studio')} data-social-read-studio="">
            <ChartColumn size={14} aria-hidden />{w.readStudio}
          </button>}
          {canLink && !target.link && !observations.length &&
            <button type="button" className={styles.primary} disabled={saving} onClick={() => onPick(account.id)}
              data-social-pick-report={account.id}>{f(platform === 'youtube' ? 'importPost' : 'choose')}</button>}
          {canLink && <button type="button" data-social-bind-platform={account.platform} data-social-bind-bv={platform === 'bilibili' ? '' : undefined}
            data-social-bind-douyin={platform === 'douyin' ? '' : undefined} data-social-bind-xiaohongshu={platform === 'xiaohongshu' ? '' : undefined}
            onClick={() => setMode('link')}>{platform === 'xiaohongshu' ? w.redNote.bind : platform === 'douyin' ? w.bindDouyin : platform === 'bilibili' ? w.bind : f('link')}</button>}
          <button type="button" className={linked || canLink ? undefined : styles.primary} onClick={() => setMode('manual')} data-social-add-reading="">
            <Plus size={14} aria-hidden />{w.add}
          </button>
          <button type="button" onClick={() => setMode('csv')} data-social-import-report="">
            <FileSpreadsheet size={14} aria-hidden />{w.upload}
          </button>
          {canRead && !linked && !canLink && <p>{w.needLink}</p>}
        </div>
      )}
      {shared ? <HistoryList target={shared} /> : !!observations.length && <HistoryList target={target} onChange={onChange} />}
    </>
  );
}

type ReadRequest = CreatorRequest & { op: 'list' | 'lookup' | 'report' };

/** One toolbar confirmation per request. Dropping the request cancels the native task. */
export function useStudioRead(request?: ReadRequest) {
  const api = studioHost!.social!;
  const [result, setResult] = React.useState<{ request: ReadRequest; reply: CreatorResult }>();
  const reply = request && request === result?.request ? result.reply : undefined;
  const show = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    if (!request) { setResult(undefined); return; }
    if (reply) return;
    const { owner, accountId, requestId } = request;
    const route = creatorRoute(request.platform ?? 'bilibili');
    let closed = false, pending = false;
    const complete = (response: CreatorResult) => {
      if (!closed) setResult({ request, reply: response });
    };
    const failed = () => complete({ status: 'unavailable' });
    const timer = setTimeout(async () => {
      pending = true;
      try { complete(await api.bilibili(request)); }
      catch { failed(); }
      finally { pending = false; }
    }, 0);
    show.current = () => void api.bilibili({ op: 'focus', ...route, owner, accountId })
      .then(response => { if (pending && response.status !== 'opened') complete(response); })
      .catch(() => { if (pending) failed(); });
    return () => {
      closed = true;
      show.current = () => {};
      clearTimeout(timer);
      if (pending) void api.bilibili({ op: 'stop', ...route, owner, accountId, requestId }).catch(() => {});
    };
  }, [api, request, reply]);
  return { reply, focus: () => show.current() };
}

interface ReaderProps {
  target: ReadingHistory & Pick<Target, 'link'>;
  draft?: Draft;
  saving: boolean;
  onChange: RecordProps['onChange'];
  onCancel: () => void;
}

export function StudioReader({ draft, target, saving, onChange, onCancel }: ReaderProps) {
  const owner = useOwner();
  const { platform } = target.account;
  const id = linkedPostId(platform, target.link);
  const [request] = React.useState<ReadRequest & { op: 'lookup' | 'report' }>(() => {
    const common = { owner, accountId: target.account.id, requestId: crypto.randomUUID() };
    if (draft) return { op: 'report' as const, ...creatorRoute(platform), ...common, draftId: draft.id, revision: draft.revision };
    return supportsCreator(platform) && platform !== 'bilibili'
      ? { op: 'lookup' as const, platform, ...common, postId: id ?? '' }
      : { op: 'lookup' as const, ...common, bvid: id ?? '' };
  });
  const changed = !id || owner !== request.owner || target.account.id !== request.accountId ||
    platform !== (request.platform ?? 'bilibili') || (request.op === 'lookup'
      ? (request.platform ? request.postId : request.bvid) !== id
      : draft?.id !== request.draftId || draft.revision !== request.revision);
  const { reply, focus } = useStudioRead(changed ? undefined : request);
  const checked = !changed && reply?.status === 'read' ? studioReading(target.link, reply, target.observations, Date.now(), platform) : null;
  return <ReadingPreview platform={platform} id={id} standalone={!draft} changed={changed} reply={reply} checked={checked}
    saving={saving} focus={focus} onChange={onChange} onCancel={onCancel} />;
}

interface PreviewProps extends Pick<ReaderProps, 'onChange' | 'onCancel' | 'saving'> {
  platform: Platform;
  id?: string;
  standalone: boolean;
  changed: boolean;
  reply?: CreatorResult;
  checked: ReturnType<typeof studioReading> | null;
  focus: () => void;
}

export function ReadingPreview({ platform, id, standalone, changed, reply, checked, saving, focus, onChange, onCancel }: PreviewProps) {
  const lang = useLanguage();
  const w = reportWords(lang, platform);
  const record = checked?.status === 'ready' ? checked.record : null;
  const status = changed ? 'changed' : checked?.status ?? reply?.status;
  const problem = standalone && (status === 'unavailable' || status === 'unverified') ? w.lookupRetry :
    status === 'cancelled' || status === 'closed' ? w.cancelled :
    status === 'busy' || status === 'unverified' || status === 'changed' ? w[status] :
    checked ? w[checked.status] : w.unavailable;
  return (
    <div className={styles.editor}>
      <div className={styles.head}>
        <h4>{w.readStudio}{id && ' · ' + id}</h4>
        <button type="button" onClick={onCancel}>{w.cancel}</button>
      </div>
      {record ? (
        <div className={styles.stack} data-social-preview-platform={platform} data-social-preview-id={id} data-social-bili-preview={platform === 'bilibili' ? '' : undefined}
          data-social-douyin-preview={platform === 'douyin' ? '' : undefined} data-social-xiaohongshu-preview={platform === 'xiaohongshu' ? '' : undefined}>
          <p>{w.preview} · {w.observed} {displayTime(record.asOf)} (UTC+8) · {w.lifetime} · {w.unknown}</p>
          <dl className={styles.numbers}>
            {metricsFor(platform).map(key => record.values[key] !== undefined &&
              <div key={key}><dt>{w[key]}</dt><dd>{record.values[key]!.toLocaleString(lang)}</dd></div>)}
          </dl>
          <p>{w.verify}</p>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={saving}
              data-social-save-platform={platform} data-social-bili-save={platform === 'bilibili' ? '' : undefined} data-social-douyin-save={platform === 'douyin' ? '' : undefined}
              data-social-xiaohongshu-save={platform === 'xiaohongshu' ? '' : undefined}
              onClick={() => onChange([{ ...record, recordedAt: Date.now() }])}>{w.save}</button>
          </div>
        </div>
      ) : changed || reply ? <p role="status">{problem}</p> : (
        <div className={styles.actions}>
          <p role="status">{w.readHint}</p>
          <button type="button" onClick={focus}>{w.focus}</button>
        </div>
      )}
    </div>
  );
}

export function HistoryList({ target, onChange }: { target: ReadingHistory; onChange?: RecordProps['onChange'] }) {
  const lang = useLanguage();
  const w = reportWords(lang, target.account.platform);
  const [open, setOpen] = React.useState(false);
  const [remove, setRemove] = React.useState<{ row: Observation; batch?: string }>();
  const [page, setPage] = React.useState(0);
  const rows = target.observations;
  const metrics = metricsFor(target.account.platform);
  const start = Math.min(page, Math.floor((rows.length - 1) / 8)) * 8;
  const visible = open ? [...rows].sort((a, b) => b.asOf.localeCompare(a.asOf) || b.recordedAt - a.recordedAt).slice(start, start + 8) : [];
  return (
    <details className={styles.history} onToggle={e => { setOpen(e.currentTarget.open); setRemove(undefined); }}>
      <summary><History size={14} aria-hidden />{w.history} · {rows.length}</summary>
      {visible.map((row, index) => (
        <div className={styles.entry} key={start + index}>
          <p>{row.source === 'studio' && w.observed + ' '}{displayTime(row.asOf)}{row.period !== 'daily' && ' (UTC+8)'} · {w[row.period]} · {w[row.traffic]}</p>
          <div className={styles.values}>
            {metrics.map(key => row.values[key] !== undefined &&
              <span key={key}>{w[key]} <b>{row.values[key]!.toLocaleString(lang, { maximumFractionDigits: 8 })}</b></span>)}
          </div>
          <div className={styles.head}>
            <p>{w[row.source]} · {w.recorded} {displayTime(reportTime(row.recordedAt))} (UTC+8)</p>
            {onChange && (remove?.row === row ? (
              <div className={styles.actions}>
                <span>{w.confirmDelete}</span>
                <button type="button" onClick={() => setRemove(undefined)}>{w.cancel}</button>
                <button type="button" className={styles.warn} onClick={() => {
                  onChange(rows.filter(item => remove.batch ? item.batch !== remove.batch : item !== row));
                  setRemove(undefined);
                }}>{remove.batch ? w.undo + ' (' + rows.filter(item => item.batch === remove.batch).length + ')' : w.remove}</button>
              </div>
            ) : (
              <div className={styles.actions}>
                <button type="button" onClick={() => setRemove({ row })}>{w.remove}</button>
                {row.batch && <button type="button" onClick={() => setRemove({ row, batch: row.batch })}>{w.undo}</button>}
              </div>
            ))}
          </div>
        </div>
      ))}
      {open && <Pages start={start} total={rows.length} onPage={n => { setPage(n); setRemove(undefined); }} />}
    </details>
  );
}

function Pages({ start, total, onPage }: { start: number; total: number; onPage: (n: number) => void }) {
  const w = analyticsWords[useLanguage()];
  if (total <= 8) return null;
  return (
    <div className={styles.actions}>
      <button type="button" disabled={!start} aria-label={w.previous} onClick={() => onPage(start / 8 - 1)}><ChevronLeft size={14} /></button>
      {start + 1}–{Math.min(start + 8, total)} / {total}
      <button type="button" disabled={start + 8 >= total} aria-label={w.next} onClick={() => onPage(start / 8 + 1)}><ChevronRight size={14} /></button>
    </div>
  );
}

type EditorRecord = Pick<RecordProps, 'onChange'> & { target: ReadingHistory & Pick<Target, 'link'> };

interface EditorProps extends EditorRecord {
  mode: 'manual' | 'csv';
  onCancel: () => void;
}

export function Editor({ target, mode, onChange, onCancel }: EditorProps) {
  const w = reportWords(useLanguage(), target.account.platform);
  const videoReport = target.account.platform === 'youtube' && mode === 'csv';
  const [scope, setScope] = React.useState<Scope>({ period: videoReport ? 'daily' : 'lifetime', traffic: 'unknown' });
  const [asOf, setAsOf] = React.useState(() => reportTime(Date.now()));
  const [fields, setFields] = React.useState<Partial<Record<Metric, string>>>({});
  const [error, setError] = React.useState<ReadingProblem>();
  const daily = scope.period === 'daily';
  const metrics = metricsFor(target.account.platform);
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const now = Date.now();
    const reading = readMetrics({ asOf: daily ? asOf.slice(0, 10) : asOf, ...fields }, metrics, scope.period, now);
    const [result] = checkReadings([reading], target.observations, scope);
    if (result.status !== 'ready') setError(result.status);
    else onChange([{ ...result.record, ...scope, source: 'manual', recordedAt: now }]);
  };
  return (
    <div className={styles.editor} onChange={() => setError(undefined)}>
      <div className={styles.head}>
        <h4>{mode === 'csv' ? w.upload : w.add}{!daily && ' · UTC+8'}</h4>
        <button type="button" onClick={onCancel}>{w.cancel}</button>
      </div>
      <div className={styles.fields}>
        <label>{w.period}
          <Choose label={w.period} data-social-period="" value={scope.period} onPick={v => setScope({ ...scope, period: v as Scope['period'] })}
            choices={(['lifetime', 'daily'] as const).map(period => ({ value: period, label: w[period] }))} />
        </label>
        <label>{w.traffic}
          <Choose label={w.traffic} data-social-traffic="" value={scope.traffic} onPick={v => setScope({ ...scope, traffic: v as Scope['traffic'] })}
            choices={(['unknown', 'organic', 'all'] as const).map(traffic => ({ value: traffic, label: w[traffic] }))} />
        </label>
      </div>
      {mode === 'csv' ? <ImportReport target={target} scope={scope} onChange={onChange} /> : (
        <form onSubmit={save} className={styles.stack}>
          <label>{w.asOf}
            <input type={daily ? 'date' : 'datetime-local'} required value={daily ? asOf.slice(0, 10) : asOf}
              onChange={e => setAsOf(e.target.value && daily ? e.target.value + 'T' + (asOf.slice(11) || '00:00') : e.target.value)} />
          </label>
          <p>{w.fields}</p>
          <div className={styles.fields}>
            {metrics.map(key => <label key={key}>{w[key]}
              <input inputMode={key === 'completion' || key === 'watch' ? 'decimal' : 'numeric'} value={fields[key] ?? ''}
                data-social-metric={key} onChange={e => setFields({ ...fields, [key]: e.target.value })} />
            </label>)}
          </div>
          {error && <p role="alert" className={styles.warn}>{w[error]}</p>}
          <div className={styles.actions}><button type="submit" className={styles.primary}>{w.save}</button></div>
        </form>
      )}
    </div>
  );
}

function ImportReport({ target, scope, onChange }: EditorRecord & { scope: Scope }) {
  const lang = useLanguage();
  const w = reportWords(lang, target.account.platform);
  const { platform } = target.account;
  const file = React.useRef<HTMLInputElement>(null);
  const [report, setReport] = React.useState<Report | null>();
  const [mapping, setMapping] = React.useState<Column[]>([]);
  const [page, setPage] = React.useState(0);
  const start = page * 8;
  const columns: Column[] = ['', 'asOf', ...metricsFor(platform), 'link', 'postId', 'account', 'title'];
  const pick = async (selected: File | undefined) => {
    setReport(undefined);
    if (!selected) return;
    let parsed: Report | null = null;
    try {
      if (selected.size <= maxFileBytes) parsed = readReport(await selected.text());
    } catch { /* Show the file error in the form. */ }
    if (file.current?.files?.[0] !== selected) return;
    setPage(0);
    setMapping(parsed?.headers.map(header => guessColumn(header, platform)) || []);
    setReport(parsed);
  };
  const preview = React.useMemo(() => report && previewReport(report, mapping, { platform, link: target.link, account: target.account },
    scope, target.observations, Date.now()), [report, mapping, platform, target.link, target.account, scope, target.observations]);
  const ready = preview?.rows.flatMap(row => row.status === 'ready' ? [row.record] : []) ?? [];
  const duplicates = preview?.rows.filter(row => row.status === 'duplicate').length ?? 0;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready.length) return;
    const batch = crypto.randomUUID(), recordedAt = Date.now();
    onChange(ready.map(row => ({ ...row, ...scope, source: 'csv', batch, recordedAt })));
  };
  return (
    <div className={styles.stack}>
      <p>{w.format}</p>
      <label>{w.file}
        <input type="file" accept=".csv,.tsv,text/csv" ref={file} onChange={e => void pick(e.target.files?.[0])} />
      </label>
      {report === null && <p role="alert" className={styles.warn}>{w.invalidFile}</p>}
      {report && preview && (
        <>
          <div className={styles.head}>
            <h4>{w.preview} · {w.mapping}</h4>
            <Pages total={report.rows.length} start={start} onPage={setPage} />
          </div>
          <div className={styles.scroll}>
            <table>
              <thead><tr>
                <th>{w.row}</th><th>{w.preview}</th>
                {report.headers.map((header, index) => (
                  <th key={index}>
                    <label>{header || '#' + (index + 1)}
                      <Choose label={header || '#' + (index + 1)} data-social-column={index} value={mapping[index]!} disabled={identityColumn(guessColumn(header, platform))}
                        onPick={v => setMapping(mapping.map((value, i) => i === index ? v as Column : value))}
                        choices={columns.map(key => ({ value: key, label: key ? w[key] : w.ignore }))} />
                    </label>
                  </th>
                ))}
              </tr></thead>
              <tbody>
                {report.rows.slice(start, start + 8).map((row, i) => {
                  const status = preview.rows[start + i]?.status;
                  return (
                    <tr key={i}>
                      <td>{start + i + 1}</td><td data-status={status}>{status ? w[status] : '—'}</td>
                      {row.map((cell, index) => <td key={index}>{cell}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {preview.error ? <p role="alert" className={styles.warn}>{w[preview.error]}</p> :
            <p role="status">{w.ready} {ready.length} · {w.duplicate} {duplicates} · {w.ignored} {report.rows.length - ready.length - duplicates}</p>}
          {!!ready.length &&
            <form className={styles.stack} onSubmit={submit} key={JSON.stringify([scope, mapping, ready.length])}>
              <label className={styles.confirm}><input type="checkbox" required />
                {w.confirm} · {platformLabel(platform, lang)} {target.account.label}
              </label>
              <div className={styles.actions}>
                <button type="submit" className={styles.primary}>{w.upload} ({ready.length})</button>
              </div>
            </form>}
        </>
      )}
    </div>
  );
}
